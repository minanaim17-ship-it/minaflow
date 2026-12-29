-- MinaFlow — Coins, Points & Rewards Policy migration
-- Run this in Supabase > SQL Editor (safe to re-run).
--
-- 1. Gifts: stores the progressive sender fee and deducts amount + fee.
-- 2. Tasks/Subtasks: persists estimated duration and Start/Finish timestamps.
--    The app keeps a localStorage fallback if these columns are not migrated yet.

-- ── Gifts: sender fee ────────────────────────────────────────────────────────
alter table public.gifts add column if not exists fee int not null default 0;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'gifts_fee_nonnegative'
  ) then
    alter table public.gifts
      add constraint gifts_fee_nonnegative check (fee >= 0);
  end if;
end $$;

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
  v_fee_rate numeric;
  v_fee int;
  v_total int;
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

  v_fee_rate := case
    when p_amount <= 15 then 0.30
    when p_amount <= 30 then 0.35
    else 0.40
  end;
  v_fee := ceil(p_amount::numeric * v_fee_rate)::int;
  v_total := p_amount + v_fee;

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

  if v_sender_points < v_total then
    raise exception 'Not enough coins. Gift % plus fee % requires % coins.',
      p_amount, v_fee, v_total using errcode = 'P0001';
  end if;

  v_new_sender_points := v_sender_points - v_total;
  v_new_receiver_points := v_receiver_points + p_amount;

  insert into public.gifts (sender_id, receiver_id, amount, fee, currency_emoji, message)
  values (v_sender, p_receiver_id, p_amount, v_fee, v_sender_emoji, v_message)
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
    'amount', p_amount,
    'fee', v_fee,
    'total_deducted', v_total
  );
end;
$$;

revoke all on function public.send_gift(uuid, int, text) from public;
grant execute on function public.send_gift(uuid, int, text) to authenticated;

-- ── Task / subtask timing & estimated duration ──────────────────────────────
alter table public.tasks add column if not exists timer_started_at timestamptz;

alter table public.subtasks add column if not exists estimated_minutes int;
alter table public.subtasks add column if not exists timer_started_at timestamptz;
alter table public.subtasks add column if not exists actual_minutes int;

do $$
begin
  if exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'subtasks'
  ) then
    if not exists (
      select 1 from pg_constraint where conname = 'subtasks_estimated_minutes_positive'
    ) then
      alter table public.subtasks
        add constraint subtasks_estimated_minutes_positive
        check (estimated_minutes is null or estimated_minutes > 0);
    end if;
    if not exists (
      select 1 from pg_constraint where conname = 'subtasks_actual_minutes_nonnegative'
    ) then
      alter table public.subtasks
        add constraint subtasks_actual_minutes_nonnegative
        check (actual_minutes is null or actual_minutes >= 0);
    end if;
  end if;
end $$;
