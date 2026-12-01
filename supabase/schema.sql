-- MinaFlow schema. Run once in Supabase > SQL Editor.
create table projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null, description text, color text default '#8B5CF6',
  start_date date, deadline date,
  status text not null default 'active' check (status in ('active','paused','completed')),
  created_at timestamptz default now());
create table tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  project_id uuid references projects(id) on delete set null,
  title text not null check (length(trim(title))>0), description text, notes text, category text,
  due_date date,
  priority text not null default 'medium' check (priority in ('low','medium','high','urgent')),
  status text not null default 'todo' check (status in ('todo','in_progress','completed')),
  estimated_minutes int, actual_minutes int, recurrence text,
  completed_at timestamptz, created_at timestamptz default now());
create table subtasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  task_id uuid not null references tasks(id) on delete cascade,
  title text not null, done boolean default false);
-- Time blocks/events are separate from tasks: task_id is optional and never auto-created.
create table time_blocks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  task_id uuid references tasks(id) on delete set null,
  title text not null, day date not null,
  start_time time not null, end_time time not null,
  actual_minutes int, check (end_time > start_time));
create table habits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null, frequency text not null default 'daily' check (frequency in ('daily','weekly')),
  archived boolean default false, created_at timestamptz default now());
create table habit_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  habit_id uuid not null references habits(id) on delete cascade,
  day date not null, unique (habit_id, day));
create table focus_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  task_id uuid references tasks(id) on delete set null,
  kind text not null default 'focus' check (kind in ('focus','short_break','long_break')),
  seconds int not null, started_at timestamptz default now());
create table study_subjects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (length(trim(name))>0),
  color text default '#8B5CF6',
  target_minutes int not null default 60,
  archived boolean default false,
  created_at timestamptz default now());
create table study_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  subject_id uuid references study_subjects(id) on delete set null,
  subject_name text,
  kind text not null default 'focus' check (kind in ('focus','short_break','long_break')),
  seconds int not null check (seconds > 0),
  started_at timestamptz not null default now());
create table daily_reviews (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  day date not null, accomplished text, failed text, distractions text,
  went_well text, improve text, tomorrow_priorities text, unique (user_id, day));

do $$ declare t text; begin
  foreach t in array array['projects','tasks','subtasks','time_blocks','habits','habit_logs','focus_sessions','study_subjects','study_sessions','daily_reviews'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy "own rows" on %I for all using (user_id = auth.uid()) with check (user_id = auth.uid())', t);
    execute format('create index on %I (user_id)', t);
  end loop; end $$;
