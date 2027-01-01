-- MinaFlow — Pomodoro/subtask pause support & private-pair friend actions
-- Run this entire script once in Supabase > SQL Editor (safe to re-run).
--
-- Adds:
--   tasks.timer_paused_at, subtasks.timer_paused_at
--   friend_interactions types: scream | coffee | celebrate (RPC-only)
--   is_private_pair(p_other uuid)
--   send_friend_action(p_target_user_id uuid, p_action text)
--
-- Private-pair actions are restricted to the approved two-account pair on both
-- the client and the database, and direct inserts remain limited to
-- reactions/comments so the cooldown and pair checks cannot be bypassed.

-- ── Subtask / main task pause timestamps ─────────────────────────────────────
alter table public.tasks add column if not exists timer_paused_at timestamptz;
alter table public.subtasks add column if not exists timer_paused_at timestamptz;

-- ── Expand friend_interactions constraints ───────────────────────────────────
do $$
declare
  c record;
begin
  for c in
    select conname
    from pg_constraint
    where conrelid = 'public.friend_interactions'::regclass
      and contype = 'c'
  loop
    execute format('alter table public.friend_interactions drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.friend_interactions
  add constraint friend_interactions_distinct_check
  check (sender_id <> target_user_id);

alter table public.friend_interactions
  add constraint friend_interactions_type_check
  check (type in ('reaction', 'comment', 'scream', 'coffee', 'celebrate'));

alter table public.friend_interactions
  add constraint friend_interactions_payload_check
  check (
    (type = 'reaction' and emoji in ('❤️', '🔥', '👏', '💪', '⚡', '😭') and comment is null)
    or
    (type = 'comment' and emoji is null and comment is not null
      and char_length(comment) between 1 and 140)
    or
    (type in ('scream', 'coffee', 'celebrate') and emoji is null and comment is null)
  );

create index if not exists friend_interactions_private_action_idx
  on public.friend_interactions (sender_id, target_user_id, type, created_at desc);

-- ── Row Level Security policy refresh ────────────────────────────────────────
-- Private actions are visible only to their sender and target.
drop policy if exists "friend_interactions_select_related" on public.friend_interactions;
create policy "friend_interactions_select_related"
  on public.friend_interactions for select
  to authenticated
  using (
    (type in ('reaction', 'comment') and (
      sender_id = auth.uid()
      or target_user_id = auth.uid()
      or public.are_friends(auth.uid(), target_user_id)
    ))
    or
    (type in ('scream', 'coffee', 'celebrate') and (
      sender_id = auth.uid()
      or target_user_id = auth.uid()
    ))
  );

-- Direct inserts stay limited to reactions/comments. Private actions must go
-- through send_friend_action(...) so pairing and cooldown checks run.
drop policy if exists "friend_interactions_insert_friend" on public.friend_interactions;
create policy "friend_interactions_insert_friend"
  on public.friend_interactions for insert
  to authenticated
  with check (
    sender_id = auth.uid()
    and sender_id <> target_user_id
    and type in ('reaction', 'comment')
    and public.are_friends(auth.uid(), target_user_id)
  );

-- ── Pair membership helper ───────────────────────────────────────────────────
create or replace function public.is_private_pair(p_other uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from auth.users me
    join auth.users other_user on other_user.id = p_other
    where me.id = auth.uid()
      and p_other is not null
      and me.id <> other_user.id
      and lower(trim(coalesce(me.email, ''))) in (
        'naimmina464@gmail.com',
        'claraaa17aa@gmail.com'
      )
      and lower(trim(coalesce(other_user.email, ''))) in (
        'naimmina464@gmail.com',
        'claraaa17aa@gmail.com'
      )
  );
$$;

revoke all on function public.is_private_pair(uuid) from public;
grant execute on function public.is_private_pair(uuid) to authenticated;

-- ── Send a private-pair action with server-side gating & scream cooldown ────
create or replace function public.send_friend_action(
  p_target_user_id uuid,
  p_action text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sender uuid := auth.uid();
  v_sender_email text;
  v_target_email text;
  v_action text := lower(trim(coalesce(p_action, '')));
  v_action_id uuid;
  v_created_at timestamptz;
  v_last_scream timestamptz;
  v_remaining numeric;
begin
  if v_sender is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;

  if p_target_user_id is null then
    raise exception 'Choose a friend.' using errcode = '22023';
  end if;

  if v_sender = p_target_user_id then
    raise exception 'You cannot send this to yourself.' using errcode = '22023';
  end if;

  if v_action not in ('scream', 'coffee', 'celebrate') then
    raise exception 'Invalid action.' using errcode = '22023';
  end if;

  if not public.are_friends(v_sender, p_target_user_id) then
    raise exception 'You can only use this with accepted friends.' using errcode = '22023';
  end if;

  select lower(trim(coalesce(email, ''))) into v_sender_email
  from auth.users
  where id = v_sender;

  select lower(trim(coalesce(email, ''))) into v_target_email
  from auth.users
  where id = p_target_user_id;

  if not (
    coalesce(v_sender_email, '') in ('naimmina464@gmail.com', 'claraaa17aa@gmail.com')
    and coalesce(v_target_email, '') in ('naimmina464@gmail.com', 'claraaa17aa@gmail.com')
  ) then
    raise exception 'This action is only available for approved accounts.' using errcode = '42501';
  end if;

  if v_action = 'scream' then
    perform pg_advisory_xact_lock(
      hashtextextended('friend_action:scream:' || v_sender::text || ':' || p_target_user_id::text, 0)
    );

    select created_at into v_last_scream
    from public.friend_interactions
    where sender_id = v_sender
      and target_user_id = p_target_user_id
      and type = 'scream'
    order by created_at desc
    limit 1;

    if v_last_scream is not null then
      v_remaining := extract(epoch from (v_last_scream + interval '1 hour' - now()));
      if v_remaining > 0 then
        return jsonb_build_object(
          'ok', false,
          'reason', 'cooldown',
          'remaining_seconds', ceil(v_remaining)::int
        );
      end if;
    end if;
  end if;

  insert into public.friend_interactions (sender_id, target_user_id, type, emoji, comment)
  values (v_sender, p_target_user_id, v_action, null, null)
  returning id, created_at into v_action_id, v_created_at;

  return jsonb_build_object(
    'ok', true,
    'id', v_action_id,
    'created_at', v_created_at
  );
end;
$$;

revoke all on function public.send_friend_action(uuid, text) from public;
grant execute on function public.send_friend_action(uuid, text) to authenticated;

-- ── Realtime publication ─────────────────────────────────────────────────────
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'friend_interactions'
    ) then
      alter publication supabase_realtime add table public.friend_interactions;
    end if;
  end if;
end $$;
