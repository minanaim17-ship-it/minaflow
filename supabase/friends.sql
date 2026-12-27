-- MinaFlow — Friends & Friendly Competition Leaderboard
-- Run this entire script once in Supabase > SQL Editor.
--
-- Models:
--   profiles    : public-facing aggregated identity + points/streak + unique friend code
--   friendships : pending / accepted friend relationships
--   daily_stats : aggregated per-day task/habit/Pomodoro numbers (no titles or habit names)
--
-- Privacy:
--   profiles and daily_stats are readable only by the owner and accepted friends.
--   Exact friend-code / email lookup and pending-request display go through
--   SECURITY DEFINER functions that return only minimal profile fields.

-- ── Tables ───────────────────────────────────────────────────────────────────
create table if not exists public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Explorer',
  avatar_url text,
  currency_emoji text not null default '⭐',
  friend_code text not null unique,
  email text,
  points int not null default 0,
  current_streak int not null default 0,
  updated_at timestamptz not null default now()
);

create table if not exists public.friendships (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references auth.users(id) on delete cascade,
  addressee_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted')),
  created_at timestamptz not null default now(),
  check (requester_id <> addressee_id)
);

create unique index if not exists friendships_unique_pair
  on public.friendships (
    least(requester_id, addressee_id),
    greatest(requester_id, addressee_id)
  );
create index if not exists friendships_requester_idx on public.friendships (requester_id);
create index if not exists friendships_addressee_idx on public.friendships (addressee_id);

create table if not exists public.daily_stats (
  user_id uuid not null references auth.users(id) on delete cascade,
  date date not null,
  tasks_done int not null default 0,
  tasks_total int not null default 0,
  habits_done int not null default 0,
  habits_total int not null default 0,
  pomodoro_sessions int not null default 0,
  pomodoro_minutes int not null default 0,
  points_earned int not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, date)
);
create index if not exists daily_stats_date_idx on public.daily_stats (date);

-- ── Friend code generation ───────────────────────────────────────────────────
-- Prefix comes from the user's display name (email local-part if the name is
-- empty, then "user"), sanitized to lowercase a-z/0-9, plus 4 unique digits.
-- Example: "Mina Naim" -> "minanaim-4821".
create or replace function public.generate_friend_code(p_display_name text, p_email text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  prefix text;
  candidate text;
  attempts int := 0;
begin
  prefix := regexp_replace(lower(coalesce(trim(p_display_name), '')), '[^a-z0-9]+', '', 'g');

  if prefix = '' then
    prefix := regexp_replace(
      lower(split_part(coalesce(trim(p_email), ''), '@', 1)),
      '[^a-z0-9]+',
      '',
      'g'
    );
  end if;

  if prefix = '' then
    prefix := 'user';
  end if;

  prefix := left(prefix, 20);

  loop
    attempts := attempts + 1;
    if attempts <= 50 then
      candidate := prefix || '-' || lpad((floor(random() * 10000))::int::text, 4, '0');
    else
      -- Extremely unlikely fallback if every 4-digit suffix for this prefix is taken.
      candidate := prefix || '-' || lpad((floor(random() * 100000000))::int::text, 8, '0');
    end if;
    exit when not exists (select 1 from public.profiles p where p.friend_code = candidate);
  end loop;

  return candidate;
end;
$$;

revoke all on function public.generate_friend_code(text, text) from public;

-- ── Profile preparation: friend code, email, updated_at ──────────────────────
create or replace function public.prepare_profile()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Always keep the email available as a fallback for the friend code prefix.
  if new.email is null or length(trim(new.email)) = 0 then
    select u.email into new.email from auth.users u where u.id = new.user_id;
  end if;

  -- Generate only when missing. Regular updates omit friend_code so NEW keeps
  -- OLD; explicit updates (like the legacy-code migration below) are preserved.
  if new.friend_code is null or length(trim(new.friend_code)) = 0 then
    new.friend_code := public.generate_friend_code(new.display_name, new.email);
  else
    new.friend_code := trim(new.friend_code);
  end if;

  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists profiles_prepare on public.profiles;
create trigger profiles_prepare
  before insert or update on public.profiles
  for each row execute function public.prepare_profile();

-- ── Auto-create a profile for every new auth user ────────────────────────────
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  display text;
begin
  display := coalesce(
    nullif(trim(meta->>'full_name'), ''),
    nullif(trim(meta->>'name'), ''),
    nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
    'Explorer'
  );

  insert into public.profiles (
    user_id, display_name, email, avatar_url, currency_emoji, points, current_streak
  )
  values (
    new.id,
    display,
    new.email,
    nullif(meta->>'avatar_url', ''),
    coalesce(nullif(meta->>'currency_emoji', ''), '⭐'),
    case when (meta->>'points') ~ '^[0-9]+$' then (meta->>'points')::int else 0 end,
    case when (meta->>'daily_streak') ~ '^[0-9]+$' then (meta->>'daily_streak')::int else 0 end
  )
  on conflict (user_id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Backfill profiles for users who signed up before this migration.
insert into public.profiles (
  user_id, display_name, email, avatar_url, currency_emoji, points, current_streak
)
select
  u.id,
  coalesce(
    nullif(trim(u.raw_user_meta_data->>'full_name'), ''),
    nullif(trim(u.raw_user_meta_data->>'name'), ''),
    nullif(split_part(coalesce(u.email, ''), '@', 1), ''),
    'Explorer'
  ),
  u.email,
  nullif(u.raw_user_meta_data->>'avatar_url', ''),
  coalesce(nullif(u.raw_user_meta_data->>'currency_emoji', ''), '⭐'),
  case when (u.raw_user_meta_data->>'points') ~ '^[0-9]+$' then (u.raw_user_meta_data->>'points')::int else 0 end,
  case when (u.raw_user_meta_data->>'daily_streak') ~ '^[0-9]+$' then (u.raw_user_meta_data->>'daily_streak')::int else 0 end
from auth.users u
on conflict (user_id) do nothing;

-- ── Friendship helper (SECURITY DEFINER avoids recursive RLS) ────────────────
create or replace function public.are_friends(a uuid, b uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.friendships f
    where f.status = 'accepted'
      and (
        (f.requester_id = a and f.addressee_id = b)
        or (f.requester_id = b and f.addressee_id = a)
      )
  );
$$;

-- ── Exact lookup for sending a friend request (code or email only) ───────────
create or replace function public.lookup_friend(p_query text)
returns table (
  user_id uuid,
  display_name text,
  avatar_url text,
  friend_code text,
  currency_emoji text,
  current_streak int
)
language sql
stable
security definer
set search_path = public
as $$
  select
    p.user_id,
    p.display_name,
    p.avatar_url,
    p.friend_code,
    p.currency_emoji,
    p.current_streak
  from public.profiles p
  where p.user_id <> auth.uid()
    and p_query is not null
    and length(trim(p_query)) > 0
    and (
      upper(p.friend_code) = upper(trim(p_query))
      or lower(coalesce(p.email, '')) = lower(trim(p_query))
    )
  limit 1;
$$;

-- ── Pending incoming/outgoing requests with minimal profile info ─────────────
create or replace function public.get_pending_friendships()
returns table (
  friendship_id uuid,
  direction text,
  other_user_id uuid,
  display_name text,
  avatar_url text,
  friend_code text,
  currency_emoji text,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select
    f.id as friendship_id,
    case when f.addressee_id = auth.uid() then 'incoming' else 'outgoing' end as direction,
    p.user_id as other_user_id,
    p.display_name,
    p.avatar_url,
    p.friend_code,
    p.currency_emoji,
    f.created_at
  from public.friendships f
  join public.profiles p
    on p.user_id = case
      when f.addressee_id = auth.uid() then f.requester_id
      else f.addressee_id
    end
  where f.status = 'pending'
    and (f.addressee_id = auth.uid() or f.requester_id = auth.uid())
  order by f.created_at desc;
$$;

revoke all on function public.are_friends(uuid, uuid) from public;
revoke all on function public.lookup_friend(text) from public;
revoke all on function public.get_pending_friendships() from public;
grant execute on function public.are_friends(uuid, uuid) to authenticated;
grant execute on function public.lookup_friend(text) to authenticated;
grant execute on function public.get_pending_friendships() to authenticated;

-- ── Row Level Security ───────────────────────────────────────────────────────
alter table public.profiles enable row level security;
alter table public.friendships enable row level security;
alter table public.daily_stats enable row level security;

-- profiles: self + accepted friends only
drop policy if exists "profiles_select_self_or_friends" on public.profiles;
create policy "profiles_select_self_or_friends"
  on public.profiles for select
  to authenticated
  using (user_id = auth.uid() or public.are_friends(auth.uid(), user_id));

drop policy if exists "profiles_insert_self" on public.profiles;
create policy "profiles_insert_self"
  on public.profiles for insert
  to authenticated
  with check (user_id = auth.uid());

drop policy if exists "profiles_update_self" on public.profiles;
create policy "profiles_update_self"
  on public.profiles for update
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- friendships: only participants can see; requester sends; addressee accepts
drop policy if exists "friendships_select_own" on public.friendships;
create policy "friendships_select_own"
  on public.friendships for select
  to authenticated
  using (requester_id = auth.uid() or addressee_id = auth.uid());

drop policy if exists "friendships_insert_requester" on public.friendships;
create policy "friendships_insert_requester"
  on public.friendships for insert
  to authenticated
  with check (
    requester_id = auth.uid()
    and requester_id <> addressee_id
    and status = 'pending'
  );

drop policy if exists "friendships_update_addressee" on public.friendships;
create policy "friendships_update_addressee"
  on public.friendships for update
  to authenticated
  using (addressee_id = auth.uid())
  with check (
    addressee_id = auth.uid()
    and requester_id <> addressee_id
    and status in ('pending', 'accepted')
  );

drop policy if exists "friendships_delete_participant" on public.friendships;
create policy "friendships_delete_participant"
  on public.friendships for delete
  to authenticated
  using (requester_id = auth.uid() or addressee_id = auth.uid());

-- daily_stats: self + accepted friends only; owner can write own row
drop policy if exists "daily_stats_select_self_or_friends" on public.daily_stats;
create policy "daily_stats_select_self_or_friends"
  on public.daily_stats for select
  to authenticated
  using (user_id = auth.uid() or public.are_friends(auth.uid(), user_id));

drop policy if exists "daily_stats_insert_self" on public.daily_stats;
create policy "daily_stats_insert_self"
  on public.daily_stats for insert
  to authenticated
  with check (user_id = auth.uid());

drop policy if exists "daily_stats_update_self" on public.daily_stats;
create policy "daily_stats_update_self"
  on public.daily_stats for update
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "daily_stats_delete_self" on public.daily_stats;
create policy "daily_stats_delete_self"
  on public.daily_stats for delete
  to authenticated
  using (user_id = auth.uid());

-- ── Grants (RLS still applies) ───────────────────────────────────────────────
revoke all on public.profiles from anon, authenticated;
revoke all on public.friendships from anon, authenticated;
revoke all on public.daily_stats from anon, authenticated;

grant select, insert, update on public.profiles to authenticated;
grant select, insert, update, delete on public.friendships to authenticated;
grant select, insert, update, delete on public.daily_stats to authenticated;

-- ── Migration: replace legacy hardcoded "MINA-xxxx" codes ────────────────────
-- For databases that ran the previous version of this script: regenerate any
-- old hardcoded "MINA-" code from the user's own display name / email, unless
-- their display name is literally "Mina". Safe to run more than once.
update public.profiles p
set friend_code = public.generate_friend_code(p.display_name, p.email)
where lower(p.friend_code) like 'mina-%'
  and lower(trim(coalesce(p.display_name, ''))) <> 'mina';
