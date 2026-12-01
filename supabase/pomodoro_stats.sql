-- MinaFlow — Pomodoro daily stats table
-- Run once in Supabase > SQL Editor if you want server-side daily aggregation.
-- The app works fully without this (stats are computed client-side from study_sessions).
-- This view makes analytics queries fast.

create or replace view pomodoro_daily_stats as
select
  user_id,
  date_trunc('day', started_at)::date       as day,
  count(*) filter (where kind = 'focus')    as focus_sessions,
  sum(seconds) filter (where kind = 'focus') / 60 as focus_minutes,
  count(*) filter (where kind = 'short_break') as short_breaks,
  count(*) filter (where kind = 'long_break')  as long_breaks
from study_sessions
group by user_id, day;

-- Index to make per-user, date-range queries fast
create index if not exists study_sessions_user_started
  on study_sessions (user_id, started_at desc);

-- Optional: set subject target_minutes via RPC so you can update it from the app later
create or replace function set_subject_target(p_id uuid, p_minutes int)
returns void language sql security definer as $$
  update study_subjects
  set target_minutes = p_minutes
  where id = p_id and user_id = auth.uid();
$$;
