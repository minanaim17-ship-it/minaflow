-- MinaFlow — allow the duo Cry reaction emoji in friend_interactions
-- Run this once in Supabase > SQL Editor (safe to re-run).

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
