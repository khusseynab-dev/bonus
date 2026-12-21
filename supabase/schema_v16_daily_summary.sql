-- Hive v16: automatic daily FD summary in the bell, every day at 11 PM (Moscow time, the Hive day).
-- Sent to admins and to everyone with the "Daily FD summary" switch (daily_summary).
-- Content: today's onboardings and FD USD, per group, and the month so far.

begin;

-- Messages made by Hive itself have no author person
alter table public.announcements alter column author drop not null;

create or replace function public.hive_ann_author()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then                 -- made by Hive itself (daily summary)
    new.author := null;
    new.author_name := 'Hive';
    new.created_at := now();
    return new;
  end if;
  new.author := auth.uid();
  new.created_at := now();
  select case when m.hidden then 'Hive' else coalesce(e.name_en, m.full_name, m.email) end into new.author_name
    from public.members m left join public.employees e on e.id = m.employee_id where m.id = new.author;
  return new;
end $$;

create or replace function public.hive_daily_fd_summary() returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  d   date := public.hive_today();
  m0  date := date_trunc('month', public.hive_today())::date;
  n int; usd numeric; mn int; musd numeric;
  body text := ''; r record; aid bigint;
begin
  if not exists (select 1 from public.members where status = 'active' and (role = 'admin' or 'daily_summary' = any(perms))) then
    return null;
  end if;

  create temp table if not exists _fd (fd_date date, amt numeric, grp text) on commit drop;
  delete from _fd;
  insert into _fd
  select o.fd_date, coalesce(o.fd_usd, 0),
         coalesce(g.name, nullif(trim(o.team_raw), ''), 'No group')
    from public.onboardings o
    left join public.members mm on mm.id = o.member_id
    left join lateral (select x.group_id from public.members x
                        where o.employee_id is not null and x.employee_id = o.employee_id limit 1) me on true
    left join public.groups g on g.id = coalesce(mm.group_id, me.group_id)
   where o.fd_date between m0 and d
     and not coalesce(mm.hidden, false);

  select count(*) filter (where fd_date = d), coalesce(sum(amt) filter (where fd_date = d), 0),
         count(*), coalesce(sum(amt), 0)
    into n, usd, mn, musd from _fd;

  body := 'Today: ' || n || ' onboarding' || case when n = 1 then '' else 's' end
          || ' · $' || to_char(usd, 'FM999,999,990') || E'\n\n';
  if n = 0 then
    body := body || E'No onboardings today.\n';
  else
    body := body || E'By group:\n';
    for r in select grp, count(*) c, sum(amt) s from _fd where fd_date = d group by grp order by count(*) desc, grp loop
      body := body || r.grp || ': ' || r.c || ' · $' || to_char(r.s, 'FM999,999,990') || E'\n';
    end loop;
  end if;
  body := body || E'\nMonth so far (' || trim(to_char(d, 'Month')) || '): ' || mn || ' onboarding'
          || case when mn = 1 then '' else 's' end || ' · $' || to_char(musd, 'FM999,999,990');

  insert into public.announcements (title, body, audience, important)
  values ('Daily FDs · ' || to_char(d, 'Dy DD/MM/YYYY') || ': ' || n || ' onboarding' || case when n = 1 then '' else 's' end,
          body, 'people', false)
  returning id into aid;

  insert into public.announcement_targets (announcement_id, member_id)
  select aid, m.id from public.members m
   where m.status = 'active' and (m.role = 'admin' or 'daily_summary' = any(m.perms));
  return aid;
end $$;
revoke execute on function public.hive_daily_fd_summary() from public, anon, authenticated;

-- Heads get the switch now (it can be turned on/off for anyone in Members)
update public.members set perms = array_append(perms, 'daily_summary')
 where role = 'head' and not ('daily_summary' = any(perms));

-- Every day at 20:00 UTC = 23:00 Moscow
create extension if not exists pg_cron;
select cron.unschedule(jobid) from cron.job where jobname = 'hive-daily-fd-summary';
select cron.schedule('hive-daily-fd-summary', '0 20 * * *', 'select public.hive_daily_fd_summary()');

commit;
notify pgrst, 'reload schema';
