-- MinaFlow — Request Coins & Shared Friendly/Wager Challenge hub
-- Run this entire script once in Supabase > SQL Editor (safe to re-run).
-- Requires private_pair_actions.sql and rewards_policy.sql to be applied first.
--
-- Adds:
--   coin_requests     : private-pair coin requests + atomic one-tap Send Coins
--   shared_challenges : synchronized friendly / wager focus sessions
--   RPCs              : create/respond/cancel coin requests,
--                       create/respond/cancel/complete/forfeit challenges
--
-- Safety:
--   * Every RPC is SECURITY DEFINER and re-checks that both accounts are the
--     approved private pair and accepted friends.
--   * Wager stakes are deducted from both players atomically when the session
--     starts. Completion refunds each stake; an explicit early forfeit pays the
--     whole pot to the other player. Terminal rows are locked and never paid out
--     twice. Closing a tab never triggers a forfeit.
--   * Tables are read-only to participants (RLS) and written only via RPCs.

-- ── Helpers ──────────────────────────────────────────────────────────────────
create or replace function public.is_approved_pair(p_first uuid, p_second uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from auth.users a
    join auth.users b on b.id = p_second
    where a.id = p_first
      and p_first is not null
      and p_second is not null
      and a.id <> b.id
      and lower(trim(coalesce(a.email, ''))) in (
        'naimmina464@gmail.com',
        'claraaa17aa@gmail.com'
      )
      and lower(trim(coalesce(b.email, ''))) in (
        'naimmina464@gmail.com',
        'claraaa17aa@gmail.com'
      )
  );
$$;

create or replace function public.pair_social_set_points_meta(p_user uuid, p_points int)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  begin
    update auth.users
    set raw_user_meta_data =
      coalesce(raw_user_meta_data, '{}'::jsonb)
      || jsonb_build_object('points', greatest(0, coalesce(p_points, 0)))
    where id = p_user;
  exception when others then
    null;
  end;
end;
$$;

revoke all on function public.is_approved_pair(uuid, uuid) from public;
revoke all on function public.pair_social_set_points_meta(uuid, int) from public;
grant execute on function public.is_approved_pair(uuid, uuid) to authenticated;

-- ── Coin requests ────────────────────────────────────────────────────────────
create table if not exists public.coin_requests (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references auth.users(id) on delete cascade,
  receiver_id uuid not null references auth.users(id) on delete cascade,
  amount int not null check (amount > 0 and amount <= 1000000),
  note text check (note is null or char_length(note) <= 140),
  status text not null default 'pending'
    check (status in ('pending', 'sent', 'declined', 'cancelled')),
  sent_gift_id uuid references public.gifts(id) on delete set null,
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  check (sender_id <> receiver_id)
);

create index if not exists coin_requests_receiver_idx
  on public.coin_requests (receiver_id, status, created_at desc);
create index if not exists coin_requests_sender_idx
  on public.coin_requests (sender_id, created_at desc);

alter table public.coin_requests replica identity full;

alter table public.coin_requests enable row level security;

drop policy if exists "coin_requests_select_participants" on public.coin_requests;
create policy "coin_requests_select_participants"
  on public.coin_requests for select
  to authenticated
  using (
    (sender_id = auth.uid() or receiver_id = auth.uid())
    and public.is_approved_pair(sender_id, receiver_id)
  );

create or replace function public.create_coin_request(
  p_receiver_id uuid,
  p_amount int,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sender uuid := auth.uid();
  v_note text := nullif(left(trim(coalesce(p_note, '')), 140), '');
  v_row public.coin_requests%rowtype;
begin
  if v_sender is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;
  if p_receiver_id is null then
    raise exception 'Choose a friend.' using errcode = '22023';
  end if;
  if v_sender = p_receiver_id then
    raise exception 'You cannot request coins from yourself.' using errcode = '22023';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount > 1000000 then
    raise exception 'Enter a coin amount between 1 and 1000000.' using errcode = '22023';
  end if;
  if not public.are_friends(v_sender, p_receiver_id) then
    raise exception 'You can only request coins from accepted friends.' using errcode = '42501';
  end if;
  if not public.is_approved_pair(v_sender, p_receiver_id) then
    raise exception 'Coin requests are only available for approved accounts.' using errcode = '42501';
  end if;

  -- Keep only one pending request per direction so a double tap cannot spam.
  update public.coin_requests
  set status = 'cancelled', responded_at = now()
  where sender_id = v_sender
    and receiver_id = p_receiver_id
    and status = 'pending';

  insert into public.coin_requests (sender_id, receiver_id, amount, note)
  values (v_sender, p_receiver_id, p_amount, v_note)
  returning * into v_row;

  return jsonb_build_object(
    'ok', true,
    'id', v_row.id,
    'created_at', v_row.created_at,
    'request', to_jsonb(v_row)
  );
end;
$$;

create or replace function public.respond_coin_request(
  p_request_id uuid,
  p_accept boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_row public.coin_requests%rowtype;
  v_gift jsonb;
  v_gift_id uuid;
begin
  if v_actor is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;
  if p_request_id is null then
    raise exception 'Choose a coin request.' using errcode = '22023';
  end if;

  select * into v_row
  from public.coin_requests
  where id = p_request_id
  for update;

  if not found then
    raise exception 'Coin request not found.' using errcode = 'P0002';
  end if;
  if v_row.receiver_id <> v_actor then
    raise exception 'Only the requested friend can respond.' using errcode = '42501';
  end if;
  if not public.is_approved_pair(v_row.sender_id, v_row.receiver_id) then
    raise exception 'Coin requests are only available for approved accounts.' using errcode = '42501';
  end if;
  if not public.are_friends(v_row.sender_id, v_row.receiver_id) then
    raise exception 'You can only send coins to accepted friends.' using errcode = '42501';
  end if;

  if v_row.status <> 'pending' then
    return jsonb_build_object(
      'ok', false,
      'already_handled', true,
      'status', v_row.status,
      'request', to_jsonb(v_row)
    );
  end if;

  if coalesce(p_accept, false) then
    -- Reuse the existing progressive-fee gift transfer and balance update.
    -- This runs inside the same transaction, so an insufficient balance rolls
    -- the request back to pending and no coins move.
    v_gift := public.send_gift(v_row.sender_id, v_row.amount, v_row.note);
    v_gift_id := nullif(v_gift->>'gift_id', '')::uuid;

    update public.coin_requests
    set status = 'sent',
        sent_gift_id = v_gift_id,
        responded_at = now()
    where id = v_row.id
    returning * into v_row;

    return jsonb_build_object(
      'ok', true,
      'status', 'sent',
      'request', to_jsonb(v_row),
      'gift', v_gift,
      'sender_points', v_gift->'sender_points',
      'receiver_points', v_gift->'receiver_points',
      'fee', v_gift->'fee',
      'amount', v_gift->'amount'
    );
  end if;

  update public.coin_requests
  set status = 'declined', responded_at = now()
  where id = v_row.id
  returning * into v_row;

  return jsonb_build_object(
    'ok', true,
    'status', 'declined',
    'request', to_jsonb(v_row)
  );
end;
$$;

create or replace function public.cancel_coin_request(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_row public.coin_requests%rowtype;
begin
  if v_actor is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;
  select * into v_row
  from public.coin_requests
  where id = p_request_id
  for update;
  if not found then
    raise exception 'Coin request not found.' using errcode = 'P0002';
  end if;
  if v_row.sender_id <> v_actor then
    raise exception 'Only the requester can cancel this request.' using errcode = '42501';
  end if;
  if v_row.status = 'pending' then
    update public.coin_requests
    set status = 'cancelled', responded_at = now()
    where id = v_row.id
    returning * into v_row;
  end if;
  return jsonb_build_object('ok', true, 'request', to_jsonb(v_row));
end;
$$;

-- ── Shared challenges ────────────────────────────────────────────────────────
create table if not exists public.shared_challenges (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references auth.users(id) on delete cascade,
  opponent_id uuid not null references auth.users(id) on delete cascade,
  mode text not null check (mode in ('friendly', 'wager')),
  duration_minutes int not null check (duration_minutes between 1 and 240),
  stake int not null default 0 check (stake >= 0 and stake <= 1000000),
  title text check (title is null or char_length(title) <= 120),
  source_key text check (source_key is null or char_length(source_key) <= 60),
  status text not null default 'pending'
    check (status in ('pending', 'active', 'completed', 'forfeited', 'cancelled', 'declined')),
  started_at timestamptz,
  ends_at timestamptz,
  accepted_at timestamptz,
  creator_completed_at timestamptz,
  opponent_completed_at timestamptz,
  forfeited_by uuid references auth.users(id) on delete set null,
  winner_id uuid references auth.users(id) on delete set null,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (creator_id <> opponent_id),
  check ((mode = 'friendly' and stake = 0) or (mode = 'wager' and stake > 0))
);

create index if not exists shared_challenges_creator_idx
  on public.shared_challenges (creator_id, created_at desc);
create index if not exists shared_challenges_opponent_idx
  on public.shared_challenges (opponent_id, created_at desc);
create index if not exists shared_challenges_status_idx
  on public.shared_challenges (status, updated_at desc);

alter table public.shared_challenges replica identity full;

alter table public.shared_challenges enable row level security;

drop policy if exists "shared_challenges_select_participants" on public.shared_challenges;
create policy "shared_challenges_select_participants"
  on public.shared_challenges for select
  to authenticated
  using (
    (creator_id = auth.uid() or opponent_id = auth.uid())
    and public.is_approved_pair(creator_id, opponent_id)
  );

create or replace function public.create_shared_challenge(
  p_opponent_id uuid,
  p_mode text,
  p_duration_minutes int,
  p_stake int default 0,
  p_title text default null,
  p_source_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_creator uuid := auth.uid();
  v_mode text := lower(trim(coalesce(p_mode, '')));
  v_minutes int;
  v_stake int;
  v_title text := nullif(left(trim(coalesce(p_title, '')), 120), '');
  v_source text := nullif(left(trim(coalesce(p_source_key, '')), 60), '');
  v_creator_points int;
  v_row public.shared_challenges%rowtype;
begin
  if v_creator is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;
  if p_opponent_id is null then
    raise exception 'Choose a friend.' using errcode = '22023';
  end if;
  if v_creator = p_opponent_id then
    raise exception 'You cannot challenge yourself.' using errcode = '22023';
  end if;
  if v_mode not in ('friendly', 'wager') then
    raise exception 'Choose Friendly or Wager mode.' using errcode = '22023';
  end if;
  if p_duration_minutes is null or p_duration_minutes < 1 or p_duration_minutes > 240 then
    raise exception 'Choose a duration between 1 and 240 minutes.' using errcode = '22023';
  end if;
  v_minutes := p_duration_minutes;

  if v_mode = 'friendly' then
    v_stake := 0;
  else
    if p_stake is null or p_stake <= 0 or p_stake > 1000000 then
      raise exception 'Enter a stake between 1 and 1000000 coins.' using errcode = '22023';
    end if;
    v_stake := p_stake;
  end if;

  if not public.are_friends(v_creator, p_opponent_id) then
    raise exception 'You can only challenge accepted friends.' using errcode = '42501';
  end if;
  if not public.is_approved_pair(v_creator, p_opponent_id) then
    raise exception 'Shared challenges are only available for approved accounts.' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(
      'shared_challenge:'
      || least(v_creator::text, p_opponent_id::text)
      || ':'
      || greatest(v_creator::text, p_opponent_id::text),
      0
    )
  );

  if exists (
    select 1
    from public.shared_challenges c
    where c.status = 'active'
      and (
        (c.creator_id = v_creator and c.opponent_id = p_opponent_id)
        or (c.creator_id = p_opponent_id and c.opponent_id = v_creator)
      )
  ) then
    raise exception 'You already have an active shared focus session.' using errcode = 'P0001';
  end if;

  if v_mode = 'wager' then
    select points into v_creator_points
    from public.profiles
    where user_id = v_creator;
    if not found then
      raise exception 'Your profile is not ready yet.' using errcode = 'P0002';
    end if;
    if v_creator_points < v_stake then
      raise exception 'Not enough coins for a %-coin wager stake.', v_stake using errcode = 'P0001';
    end if;
  end if;

  -- Replace any old pending invite between this pair.
  update public.shared_challenges
  set status = 'cancelled',
      finished_at = coalesce(finished_at, now()),
      updated_at = now()
  where status = 'pending'
    and (
      (creator_id = v_creator and opponent_id = p_opponent_id)
      or (creator_id = p_opponent_id and opponent_id = v_creator)
    );

  insert into public.shared_challenges (
    creator_id, opponent_id, mode, duration_minutes, stake, title, source_key
  )
  values (
    v_creator, p_opponent_id, v_mode, v_minutes, v_stake, v_title, v_source
  )
  returning * into v_row;

  return jsonb_build_object(
    'ok', true,
    'challenge', to_jsonb(v_row),
    'server_now', now()
  );
end;
$$;

create or replace function public.respond_shared_challenge(
  p_challenge_id uuid,
  p_accept boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_now timestamptz := now();
  v_row public.shared_challenges%rowtype;
  v_creator_points int;
  v_opponent_points int;
begin
  if v_actor is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;
  if p_challenge_id is null then
    raise exception 'Choose a challenge invite.' using errcode = '22023';
  end if;

  select * into v_row
  from public.shared_challenges
  where id = p_challenge_id
  for update;

  if not found then
    raise exception 'Challenge not found.' using errcode = 'P0002';
  end if;
  if v_row.opponent_id <> v_actor then
    raise exception 'Only the invited friend can respond.' using errcode = '42501';
  end if;
  if not public.is_approved_pair(v_row.creator_id, v_row.opponent_id) then
    raise exception 'Shared challenges are only available for approved accounts.' using errcode = '42501';
  end if;
  if not public.are_friends(v_row.creator_id, v_row.opponent_id) then
    raise exception 'You can only challenge accepted friends.' using errcode = '42501';
  end if;

  if v_row.status <> 'pending' then
    return jsonb_build_object(
      'ok', false,
      'already_handled', true,
      'challenge', to_jsonb(v_row),
      'server_now', v_now
    );
  end if;

  if not coalesce(p_accept, false) then
    update public.shared_challenges
    set status = 'declined',
        finished_at = v_now,
        updated_at = v_now
    where id = v_row.id
    returning * into v_row;

    return jsonb_build_object(
      'ok', true,
      'challenge', to_jsonb(v_row),
      'server_now', v_now
    );
  end if;

  if v_row.mode = 'wager' then
    perform 1
    from public.profiles
    where user_id in (v_row.creator_id, v_row.opponent_id)
    order by user_id
    for update;

    select points into v_creator_points
    from public.profiles where user_id = v_row.creator_id;
    if not found then
      raise exception 'The challenger profile could not be found.' using errcode = 'P0002';
    end if;
    select points into v_opponent_points
    from public.profiles where user_id = v_row.opponent_id;
    if not found then
      raise exception 'Your profile is not ready yet.' using errcode = 'P0002';
    end if;

    if v_creator_points < v_row.stake or v_opponent_points < v_row.stake then
      raise exception 'Both players need at least % coins to start this wager.', v_row.stake
        using errcode = 'P0001';
    end if;

    v_creator_points := v_creator_points - v_row.stake;
    v_opponent_points := v_opponent_points - v_row.stake;

    update public.profiles
    set points = v_creator_points
    where user_id = v_row.creator_id;
    update public.profiles
    set points = v_opponent_points
    where user_id = v_row.opponent_id;

    perform public.pair_social_set_points_meta(v_row.creator_id, v_creator_points);
    perform public.pair_social_set_points_meta(v_row.opponent_id, v_opponent_points);
  end if;

  update public.shared_challenges
  set status = 'active',
      accepted_at = v_now,
      started_at = v_now,
      ends_at = v_now + make_interval(mins => v_row.duration_minutes),
      updated_at = v_now
  where id = v_row.id
  returning * into v_row;

  return jsonb_build_object(
    'ok', true,
    'challenge', to_jsonb(v_row),
    'my_points', case when v_actor = v_row.creator_id then v_creator_points else v_opponent_points end,
    'server_now', v_now
  );
end;
$$;

create or replace function public.cancel_shared_challenge(p_challenge_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_now timestamptz := now();
  v_row public.shared_challenges%rowtype;
begin
  if v_actor is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;
  select * into v_row
  from public.shared_challenges
  where id = p_challenge_id
  for update;
  if not found then
    raise exception 'Challenge not found.' using errcode = 'P0002';
  end if;
  if v_row.creator_id <> v_actor then
    raise exception 'Only the challenger can cancel this invite.' using errcode = '42501';
  end if;
  if not public.is_approved_pair(v_row.creator_id, v_row.opponent_id) then
    raise exception 'Shared challenges are only available for approved accounts.' using errcode = '42501';
  end if;
  if v_row.status = 'pending' then
    update public.shared_challenges
    set status = 'cancelled',
        finished_at = v_now,
        updated_at = v_now
    where id = v_row.id
    returning * into v_row;
  end if;
  return jsonb_build_object('ok', true, 'challenge', to_jsonb(v_row), 'server_now', v_now);
end;
$$;

-- Internal settlement helper: refunds both wager stakes and marks completed.
-- Caller must already hold the challenge row lock and have verified active status.
create or replace function public.settle_shared_challenge_completed(p_challenge_id uuid)
returns public.shared_challenges
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_row public.shared_challenges%rowtype;
  v_creator_points int;
  v_opponent_points int;
begin
  select * into v_row
  from public.shared_challenges
  where id = p_challenge_id
  for update;

  v_row.creator_completed_at := coalesce(v_row.creator_completed_at, v_now);
  v_row.opponent_completed_at := coalesce(v_row.opponent_completed_at, v_now);

  if v_row.mode = 'wager' and v_row.stake > 0 then
    perform 1
    from public.profiles
    where user_id in (v_row.creator_id, v_row.opponent_id)
    order by user_id
    for update;

    select points into v_creator_points
    from public.profiles where user_id = v_row.creator_id;
    select points into v_opponent_points
    from public.profiles where user_id = v_row.opponent_id;

    v_creator_points := coalesce(v_creator_points, 0) + v_row.stake;
    v_opponent_points := coalesce(v_opponent_points, 0) + v_row.stake;

    update public.profiles
    set points = v_creator_points
    where user_id = v_row.creator_id;
    update public.profiles
    set points = v_opponent_points
    where user_id = v_row.opponent_id;

    perform public.pair_social_set_points_meta(v_row.creator_id, v_creator_points);
    perform public.pair_social_set_points_meta(v_row.opponent_id, v_opponent_points);
  end if;

  update public.shared_challenges
  set status = 'completed',
      creator_completed_at = v_row.creator_completed_at,
      opponent_completed_at = v_row.opponent_completed_at,
      winner_id = null,
      forfeited_by = null,
      finished_at = v_now,
      updated_at = v_now
  where id = v_row.id
  returning * into v_row;

  return v_row;
end;
$$;

create or replace function public.complete_shared_challenge(p_challenge_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_now timestamptz := now();
  v_row public.shared_challenges%rowtype;
begin
  if v_actor is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;
  select * into v_row
  from public.shared_challenges
  where id = p_challenge_id
  for update;
  if not found then
    raise exception 'Challenge not found.' using errcode = 'P0002';
  end if;
  if v_actor <> v_row.creator_id and v_actor <> v_row.opponent_id then
    raise exception 'You are not part of this challenge.' using errcode = '42501';
  end if;
  if not public.is_approved_pair(v_row.creator_id, v_row.opponent_id) then
    raise exception 'Shared challenges are only available for approved accounts.' using errcode = '42501';
  end if;

  if v_row.status in ('completed', 'forfeited', 'cancelled', 'declined') then
    return jsonb_build_object(
      'ok', true,
      'already_settled', true,
      'challenge', to_jsonb(v_row),
      'server_now', v_now
    );
  end if;
  if v_row.status <> 'active' then
    raise exception 'This challenge has not started yet.' using errcode = 'P0001';
  end if;

  if v_actor = v_row.creator_id then
    v_row.creator_completed_at := coalesce(v_row.creator_completed_at, v_now);
  else
    v_row.opponent_completed_at := coalesce(v_row.opponent_completed_at, v_now);
  end if;

  -- Settle only once the shared server timer has elapsed (disconnect-safe).
  -- This ensures early Stop/Forfeit is the only way to end before duration.
  if v_now >= v_row.ends_at then
    update public.shared_challenges
    set creator_completed_at = v_row.creator_completed_at,
        opponent_completed_at = v_row.opponent_completed_at,
        updated_at = v_now
    where id = v_row.id;

    v_row := public.settle_shared_challenge_completed(v_row.id);

    return jsonb_build_object(
      'ok', true,
      'challenge', to_jsonb(v_row),
      'server_now', v_now
    );
  end if;

  update public.shared_challenges
  set creator_completed_at = v_row.creator_completed_at,
      opponent_completed_at = v_row.opponent_completed_at,
      updated_at = v_now
  where id = v_row.id
  returning * into v_row;

  return jsonb_build_object(
    'ok', true,
    'challenge', to_jsonb(v_row),
    'server_now', v_now
  );
end;
$$;

create or replace function public.forfeit_shared_challenge(p_challenge_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_now timestamptz := now();
  v_row public.shared_challenges%rowtype;
  v_winner uuid;
  v_winner_points int;
begin
  if v_actor is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;
  select * into v_row
  from public.shared_challenges
  where id = p_challenge_id
  for update;
  if not found then
    raise exception 'Challenge not found.' using errcode = 'P0002';
  end if;
  if v_actor <> v_row.creator_id and v_actor <> v_row.opponent_id then
    raise exception 'You are not part of this challenge.' using errcode = '42501';
  end if;
  if not public.is_approved_pair(v_row.creator_id, v_row.opponent_id) then
    raise exception 'Shared challenges are only available for approved accounts.' using errcode = '42501';
  end if;

  if v_row.status in ('completed', 'forfeited', 'cancelled', 'declined') then
    return jsonb_build_object(
      'ok', true,
      'already_settled', true,
      'challenge', to_jsonb(v_row),
      'server_now', v_now
    );
  end if;
  if v_row.status <> 'active' then
    raise exception 'This challenge has not started yet.' using errcode = 'P0001';
  end if;

  -- If the shared timer already ended, settle as a normal completion instead
  -- of letting a late tap accidentally forfeit the stake.
  if v_now >= v_row.ends_at then
    v_row := public.settle_shared_challenge_completed(v_row.id);
    return jsonb_build_object(
      'ok', true,
      'challenge', to_jsonb(v_row),
      'server_now', v_now
    );
  end if;

  v_winner := case when v_actor = v_row.creator_id then v_row.opponent_id else v_row.creator_id end;

  if v_row.mode = 'wager' and v_row.stake > 0 then
    perform 1
    from public.profiles
    where user_id in (v_row.creator_id, v_row.opponent_id)
    order by user_id
    for update;

    select points into v_winner_points
    from public.profiles where user_id = v_winner;
    v_winner_points := coalesce(v_winner_points, 0) + (v_row.stake * 2);

    update public.profiles
    set points = v_winner_points
    where user_id = v_winner;

    perform public.pair_social_set_points_meta(v_winner, v_winner_points);
  end if;

  update public.shared_challenges
  set status = 'forfeited',
      forfeited_by = v_actor,
      winner_id = v_winner,
      finished_at = v_now,
      updated_at = v_now
  where id = v_row.id
  returning * into v_row;

  return jsonb_build_object(
    'ok', true,
    'challenge', to_jsonb(v_row),
    'server_now', v_now
  );
end;
$$;

-- Internal helpers are not callable directly.
revoke all on function public.settle_shared_challenge_completed(uuid) from public;

revoke all on function public.create_coin_request(uuid, int, text) from public;
revoke all on function public.respond_coin_request(uuid, boolean) from public;
revoke all on function public.cancel_coin_request(uuid) from public;
revoke all on function public.create_shared_challenge(uuid, text, int, int, text, text) from public;
revoke all on function public.respond_shared_challenge(uuid, boolean) from public;
revoke all on function public.cancel_shared_challenge(uuid) from public;
revoke all on function public.complete_shared_challenge(uuid) from public;
revoke all on function public.forfeit_shared_challenge(uuid) from public;

grant execute on function public.create_coin_request(uuid, int, text) to authenticated;
grant execute on function public.respond_coin_request(uuid, boolean) to authenticated;
grant execute on function public.cancel_coin_request(uuid) to authenticated;
grant execute on function public.create_shared_challenge(uuid, text, int, int, text, text) to authenticated;
grant execute on function public.respond_shared_challenge(uuid, boolean) to authenticated;
grant execute on function public.cancel_shared_challenge(uuid) to authenticated;
grant execute on function public.complete_shared_challenge(uuid) to authenticated;
grant execute on function public.forfeit_shared_challenge(uuid) to authenticated;

-- ── Realtime publication ─────────────────────────────────────────────────────
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'coin_requests'
  ) then
    alter publication supabase_realtime add table public.coin_requests;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'shared_challenges'
  ) then
    alter publication supabase_realtime add table public.shared_challenges;
  end if;
end $$;
