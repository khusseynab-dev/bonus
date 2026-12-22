-- Removes Lead chats completely (undo of schema_v21_lead_chats.sql). Hive goes back to how it was before.
-- Before running: Supabase → Storage → lc-media → select all files → Delete, then delete the lc-media bucket
-- (Supabase does not allow deleting stored files with SQL).
-- Also delete the lead-bot function in Edge Functions, and the bot in Telegram (@BotFather → /deletebot) if you want.

begin;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname in ('hive-lc-unanswered', 'hive-lc-nudges');
  end if;
end $$;

drop policy if exists "lc media read" on storage.objects;
drop policy if exists "lc media upload" on storage.objects;

drop table if exists public.lc_alerts, public.lc_messages, public.lc_events, public.lc_leads, public.lc_workday, public.lc_settings, public.lc_people cascade;

do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname like 'lc\_%' loop
    execute 'drop function if exists ' || f.sig || ' cascade';
  end loop;
end $$;

-- hive_ping back to the v18 version
create or replace function public.hive_ping() returns void
language sql security definer set search_path = '' as $$
  insert into public.member_presence (member_id, last_seen)
  select m.id, now() from public.members m where m.id = auth.uid() and m.status = 'active'
  on conflict (member_id) do update set last_seen = excluded.last_seen
$$;

commit;
notify pgrst, 'reload schema';
