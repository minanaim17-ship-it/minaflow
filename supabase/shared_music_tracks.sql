-- MinaFlow — Shared + Solo YouTube playlist tracks
-- Run this entire script once in Supabase > SQL Editor (safe to re-run).
--
-- Adds:
--   shared_music_tracks : shared playlist rows for Shared Focus Sessions
--                         (is_shared = true) and private per-user rows for
--                         regular Pomodoro (is_shared = false).
--
-- Safety:
--   * No audio files are stored. Only YouTube video IDs and titles are saved.
--   * Shared rows are readable and insertable by any authenticated user;
--     only the creator (added_by = auth.uid()) can delete their own rows.
--   * Personal rows are readable, insertable, and deletable only by their owner.
--   * Realtime is enabled so shared playlist changes appear for both partners.

create table if not exists public.shared_music_tracks (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  youtube_id text not null,
  added_by uuid references auth.users(id) on delete set null,
  added_by_name text,
  is_shared boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists shared_music_tracks_shared_order_idx
  on public.shared_music_tracks (is_shared, sort_order asc, created_at asc);

create index if not exists shared_music_tracks_personal_order_idx
  on public.shared_music_tracks (added_by, is_shared, sort_order asc, created_at asc);

alter table public.shared_music_tracks replica identity full;

alter table public.shared_music_tracks enable row level security;

revoke all on public.shared_music_tracks from anon;
grant select, insert, delete on public.shared_music_tracks to authenticated;

drop policy if exists "shared_music_tracks_select" on public.shared_music_tracks;
create policy "shared_music_tracks_select"
  on public.shared_music_tracks for select
  to authenticated
  using (
    is_shared = true
    or (is_shared = false and added_by = auth.uid())
  );

drop policy if exists "shared_music_tracks_insert_shared" on public.shared_music_tracks;
create policy "shared_music_tracks_insert_shared"
  on public.shared_music_tracks for insert
  to authenticated
  with check (
    is_shared = true
    and added_by = auth.uid()
  );

drop policy if exists "shared_music_tracks_insert_personal" on public.shared_music_tracks;
create policy "shared_music_tracks_insert_personal"
  on public.shared_music_tracks for insert
  to authenticated
  with check (
    is_shared = false
    and added_by = auth.uid()
  );

drop policy if exists "shared_music_tracks_delete_shared_owner" on public.shared_music_tracks;
create policy "shared_music_tracks_delete_shared_owner"
  on public.shared_music_tracks for delete
  to authenticated
  using (
    is_shared = true
    and added_by = auth.uid()
  );

drop policy if exists "shared_music_tracks_delete_personal_owner" on public.shared_music_tracks;
create policy "shared_music_tracks_delete_personal_owner"
  on public.shared_music_tracks for delete
  to authenticated
  using (
    is_shared = false
    and added_by = auth.uid()
  );

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'shared_music_tracks'
  ) then
    alter publication supabase_realtime add table public.shared_music_tracks;
  end if;
end $$;
