-- MinaFlow — Friend Profiles, Gifts, Reactions & Companion Pet
-- Run this entire script once in Supabase > SQL Editor (safe to re-run).
--
-- Adds:
--   profiles            : cover_url, pet_type, pet_name, companion_visible,
--                         live focus presence, received gift/reaction counters
--   gifts               : point gifts between accepted friends, preserving the
--                         sender's currency emoji at send time
--   friend_interactions : emoji reactions and short support comments
--   send_gift(...)      : atomic balance transfer RPC
--
-- Privacy:
--   No task or habit titles are stored here. Focus presence only publishes a
--   generic label ("Focus Session"). Rows are readable only by their owner and
--   accepted friends.

-- ── Profile columns ──────────────────────────────────────────────────────────
alter table public.profiles add column if not exists cover_url text;
alter table public.profiles add column if not exists pet_type text not null default 'puppy';
alter table public.profiles add column if not exists pet_name text not null default 'Buddy';
alter table public.profiles add column if not exists pet_image_url text;
alter table public.profiles add column if not exists companion_visible boolean not null default true;
alter table public.profiles add column if not exists can_use_exclusive_dog boolean not null default false;
alter table public.profiles add column if not exists is_focusing boolean not null default false;
alter table public.profiles add column if not exists focus_started_at timestamptz;
alter table public.profiles add column if not exists focus_ends_at timestamptz;
alter table public.profiles add column if not exists focus_label text;
alter table public.profiles add column if not exists gifts_received_count int not null default 0;
alter table public.profiles add column if not exists reactions_received_count int not null default 0;
alter table public.profiles add column if not exists social_notif_enabled boolean not null default true;
alter table public.profiles add column if not exists social_notif_sound_url text;

-- ── Gifts between friends ────────────────────────────────────────────────────
create table if not exists public.gifts (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references auth.users(id) on delete cascade,
  receiver_id uuid not null references auth.users(id) on delete cascade,
  amount int not null check (amount > 0 and amount <= 1000000),
  currency_emoji text not null default '⭐',
  message text check (message is null or char_length(message) <= 200),
  created_at timestamptz not null default now(),
  check (sender_id <> receiver_id)
);

create index if not exists gifts_sender_idx on public.gifts (sender_id, created_at desc);
create index if not exists gifts_receiver_idx on public.gifts (receiver_id, created_at desc);

-- ── Reactions & support comments ─────────────────────────────────────────────
create table if not exists public.friend_interactions (
  id uuid primary key default gen_random_uuid(),
  target_user_id uuid not null references auth.users(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  type text not null check (type in ('reaction', 'comment')),
  emoji text,
  comment text,
  created_at timestamptz not null default now(),
  check (sender_id <> target_user_id),
  check (
    (type = 'reaction' and emoji in ('❤️', '🔥', '👏', '💪', '⚡', '😭') and comment is null)
    or
    (type = 'comment' and emoji is null and comment is not null
      and char_length(comment) between 1 and 140)
  )
);

create index if not exists friend_interactions_target_idx
  on public.friend_interactions (target_user_id, created_at desc);
create index if not exists friend_interactions_sender_idx
  on public.friend_interactions (sender_id);

-- ── Reaction counter trigger ─────────────────────────────────────────────────
create or replace function public.bump_reaction_count()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.type = 'reaction' then
    update public.profiles
    set reactions_received_count = reactions_received_count + 1
    where user_id = new.target_user_id;
  end if;
  return new;
end;
$$;

drop trigger if exists friend_interactions_bump_reaction on public.friend_interactions;
create trigger friend_interactions_bump_reaction
  after insert on public.friend_interactions
  for each row execute function public.bump_reaction_count();

-- ── Atomic gift transfer ─────────────────────────────────────────────────────
create or replace function public.send_gift(
  p_receiver_id uuid,
  p_amount int,
  p_message text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sender uuid := auth.uid();
  v_sender_points int;
  v_sender_emoji text;
  v_receiver_points int;
  v_gift_id uuid;
  v_message text;
  v_new_sender_points int;
  v_new_receiver_points int;
begin
  if v_sender is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;

  if p_receiver_id is null then
    raise exception 'Choose a friend to send a gift to.';
  end if;

  if v_sender = p_receiver_id then
    raise exception 'You cannot send a gift to yourself.' using errcode = '22023';
  end if;

  if p_amount is null or p_amount <= 0 or p_amount > 1000000 then
    raise exception 'Enter a gift amount between 1 and 1000000.' using errcode = '22023';
  end if;

  if not public.are_friends(v_sender, p_receiver_id) then
    raise exception 'You can only send gifts to accepted friends.' using errcode = '42501';
  end if;

  v_message := nullif(left(trim(coalesce(p_message, '')), 200), '');

  -- Lock both profile rows in deterministic order to avoid deadlocks on
  -- simultaneous cross-gifts.
  perform 1
  from public.profiles
  where user_id in (v_sender, p_receiver_id)
  order by user_id
  for update;

  select p.points, coalesce(nullif(trim(p.currency_emoji), ''), '⭐')
    into v_sender_points, v_sender_emoji
  from public.profiles p
  where p.user_id = v_sender;

  if not found then
    raise exception 'Your profile is not ready yet.' using errcode = 'P0002';
  end if;

  select p.points
    into v_receiver_points
  from public.profiles p
  where p.user_id = p_receiver_id;

  if not found then
    raise exception 'That friend profile could not be found.' using errcode = 'P0002';
  end if;

  if v_sender_points < p_amount then
    raise exception 'Not enough points available.' using errcode = 'P0001';
  end if;

  v_new_sender_points := v_sender_points - p_amount;
  v_new_receiver_points := v_receiver_points + p_amount;

  insert into public.gifts (sender_id, receiver_id, amount, currency_emoji, message)
  values (v_sender, p_receiver_id, p_amount, v_sender_emoji, v_message)
  returning id into v_gift_id;

  update public.profiles
  set points = v_new_sender_points
  where user_id = v_sender;

  update public.profiles
  set points = v_new_receiver_points,
      gifts_received_count = gifts_received_count + 1
  where user_id = p_receiver_id;

  -- Keep auth metadata points in sync so clients polling user_metadata see the
  -- new balance quickly. Best effort: never fail the transfer for this.
  begin
    update auth.users
    set raw_user_meta_data =
      coalesce(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('points', v_new_sender_points)
    where id = v_sender;

    update auth.users
    set raw_user_meta_data =
      coalesce(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('points', v_new_receiver_points)
    where id = p_receiver_id;
  exception when others then
    null;
  end;

  return jsonb_build_object(
    'gift_id', v_gift_id,
    'sender_points', v_new_sender_points,
    'receiver_points', v_new_receiver_points,
    'currency_emoji', v_sender_emoji,
    'amount', p_amount
  );
end;
$$;

revoke all on function public.send_gift(uuid, int, text) from public;
grant execute on function public.send_gift(uuid, int, text) to authenticated;

-- ── Row Level Security ───────────────────────────────────────────────────────
alter table public.gifts enable row level security;
alter table public.friend_interactions enable row level security;

-- gifts: sender, receiver, or an accepted friend of either participant
drop policy if exists "gifts_select_related" on public.gifts;
create policy "gifts_select_related"
  on public.gifts for select
  to authenticated
  using (
    sender_id = auth.uid()
    or receiver_id = auth.uid()
    or public.are_friends(auth.uid(), sender_id)
    or public.are_friends(auth.uid(), receiver_id)
  );

-- friend_interactions: sender, target, or accepted friend of target
drop policy if exists "friend_interactions_select_related" on public.friend_interactions;
create policy "friend_interactions_select_related"
  on public.friend_interactions for select
  to authenticated
  using (
    sender_id = auth.uid()
    or target_user_id = auth.uid()
    or public.are_friends(auth.uid(), target_user_id)
  );

-- Only accepted friends can send reactions/comments as themselves.
drop policy if exists "friend_interactions_insert_friend" on public.friend_interactions;
create policy "friend_interactions_insert_friend"
  on public.friend_interactions for insert
  to authenticated
  with check (
    sender_id = auth.uid()
    and sender_id <> target_user_id
    and public.are_friends(auth.uid(), target_user_id)
  );

-- ── Grants (RLS still applies) ───────────────────────────────────────────────
revoke all on public.gifts from anon, authenticated;
revoke all on public.friend_interactions from anon, authenticated;

grant select on public.gifts to authenticated;
grant select, insert on public.friend_interactions to authenticated;
