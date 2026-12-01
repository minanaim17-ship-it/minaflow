-- Run once in Supabase > SQL Editor if the project was created before study tables existed.
-- The app still works on the phone without this; this syncs subjects and sessions across devices.

create table if not exists study_subjects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (length(trim(name))>0),
  color text default '#8B5CF6',
  target_minutes int not null default 60,
  archived boolean default false,
  created_at timestamptz default now());

create table if not exists study_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  subject_id uuid references study_subjects(id) on delete set null,
  subject_name text,
  kind text not null default 'focus' check (kind in ('focus','short_break','long_break')),
  seconds int not null check (seconds > 0),
  started_at timestamptz not null default now());

alter table study_subjects enable row level security;
alter table study_sessions enable row level security;

do $$ begin
  create policy "own rows" on study_subjects for all using (user_id = auth.uid()) with check (user_id = auth.uid());
exception when duplicate_object then null; end $$;

do $$ begin
  create policy "own rows" on study_sessions for all using (user_id = auth.uid()) with check (user_id = auth.uid());
exception when duplicate_object then null; end $$;

create index if not exists study_subjects_user_idx on study_subjects (user_id);
create index if not exists study_sessions_user_idx on study_sessions (user_id);
create index if not exists study_sessions_started_idx on study_sessions (user_id, started_at desc);
