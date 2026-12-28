-- MinaFlow — Real-time Social Notifications
-- Run this entire script once in Supabase > SQL Editor (safe to re-run).
--
-- Adds:
--   profiles.social_notif_enabled   : per-user social alerts mute switch
--   profiles.social_notif_sound_url : uploaded custom social alert sound URL
--   Realtime publication for public.gifts and public.friend_interactions
--
-- Custom social notification sounds reuse the existing "avatars" storage bucket
-- under "<user-id>/social-notif-*.mp3|wav|ogg|m4a", so the same storage policies apply.
-- Pomodoro alarm sounds/settings are completely separate and are not touched.

alter table public.profiles add column if not exists social_notif_enabled boolean not null default true;
alter table public.profiles add column if not exists social_notif_sound_url text;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'gifts'
    ) then
      alter publication supabase_realtime add table public.gifts;
    end if;

    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'friend_interactions'
    ) then
      alter publication supabase_realtime add table public.friend_interactions;
    end if;
  else
    create publication supabase_realtime for table public.gifts, public.friend_interactions;
  end if;
end
$$;
