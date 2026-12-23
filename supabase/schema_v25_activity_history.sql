-- Hive v25: Agent activity history and statuses.
-- Run after v24. Safe to run again.
--
-- * Agent activity now also lists the agents imported into Hive from the old sheets, from May 2026 on (History).
-- * Statuses are a list the admin can change (Agent activity -> Settings). The list starts with the statuses
--   of the accounting sheet. A status that is in use is hidden when removed, so old results keep it.
-- * Lets the server (service role) write results, for importing the accounting sheet.

begin;

create table if not exists public.aa_statuses (
  key text primary key check (key ~ '^[a-z0-9_]{1,40}$'),
  label text not null check (length(label) between 1 and 60),
  color text not null default '#9a9a9a' check (color ~ '^#[0-9a-fA-F]{6}$'),
  sort int not null default 0,
  active boolean not null default true
);
alter table public.aa_statuses enable row level security;
revoke all on public.aa_statuses from anon, authenticated;

insert into public.aa_statuses (key, label, color, sort) values
  ('activated', 'Activated', '#c9a7ff', 1),
  ('active', 'Active', '#7bd88f', 2),
  ('working', 'Working (at least the last 5 days)', '#4fc3a1', 3),
  ('not_activated', 'Not activated', '#d0d0d0', 4),
  ('not_active', 'Not active', '#b0b0b0', 5),
  ('no_video', 'Not verified video', '#ffb86b', 6),
  ('not_on_reddy', 'Not showing on Reddy', '#7fb3ff', 7),
  ('a_on_reddy', 'A. on Reddy', '#9fc5ff', 8),
  ('working_not_on_reddy', 'Working and not shown in Reddy', '#8fd3c0', 8),
  ('stopped', 'Stopped', '#ff7b7b', 9),
  ('stopped_not_showing', 'Stopped and not showing', '#ff9a9a', 10),
  ('block_admin', 'Block by admin', '#e05555', 11),
  ('blocked_security', 'Blocked by security', '#c04040', 12)
on conflict (key) do nothing;

alter table public.aa_status drop constraint if exists aa_status_status_check;
alter table public.aa_status drop constraint if exists aa_status_status_fkey;
alter table public.aa_status add constraint aa_status_status_fkey foreign key (status) references public.aa_statuses(key) on update cascade;

create or replace function public.aa_me() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('viewer', public.aa_viewer(), 'admin', public.is_admin(),
    'team_id', public.aa_my_team(), 'team', (select name from public.aa_teams where id = public.aa_my_team()),
    'today', public.aa_today(),
    'statuses', coalesce((select jsonb_agg(jsonb_build_object('key', key, 'label', label, 'color', color, 'active', active) order by sort, label) from public.aa_statuses), '[]'::jsonb),
    'teams', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name) order by sort, name) from public.aa_teams), '[]'::jsonb),
    'countries', case when public.aa_viewer() then
        coalesce((select jsonb_agg(country_id) from public.aa_country_team), '[]'::jsonb)
      else coalesce((select jsonb_agg(country_id) from public.aa_country_team where team_id = public.aa_my_team()), '[]'::jsonb) end)
$$;

create or replace function public.aa_month(p_month date, p_team int default null)
returns table (player_id text, agent text, country_id int, team_id int, manager text, group_name text, fd_date date, status text, vals jsonb)
language plpgsql stable security definer set search_path = '' as $$
declare v boolean := public.aa_viewer(); t int := public.aa_my_team(); m date := date_trunc('month', p_month)::date;
begin
  if not v and t is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  if m < date '2026-05-01' then return; end if;   -- history starts in May 2026
  return query
  select distinct on (o.player_id) o.player_id, a.full_name, o.country_id, ct.team_id,
    coalesce(e.name_en, nullif(mm.full_name, ''), nullif(me.full_name, '')),
    g.name, o.fd_date, s.status,
    coalesce((select jsonb_object_agg(x.period_start::text, x.deposit) from public.aa_values x where x.player_id = o.player_id), '{}'::jsonb)
  from public.onboardings o
  left join public.aa_country_team ct on ct.country_id = o.country_id
  left join public.agents a on a.player_id = o.player_id
  left join public.employees e on e.id = o.employee_id
  left join public.members mm on mm.employee_id = o.employee_id
  left join public.members me on me.id = o.member_id
  left join public.groups g on g.id = coalesce(mm.group_id, me.group_id)
  left join public.aa_status s on s.player_id = o.player_id
  where o.fd_date >= m and o.fd_date < (m + interval '1 month')::date
    and (o.member_id is null or not public.is_hidden_member(o.member_id))
    and case when v then (p_team is null or ct.team_id = p_team or (p_team = 0 and ct.team_id is null))
             else ct.team_id = t end
  order by o.player_id, o.fd_date;
end $$;

create or replace function public.aa_months() returns setof date
language sql stable security definer set search_path = '' as $$
  select distinct date_trunc('month', o.fd_date)::date from public.onboardings o
   left join public.aa_country_team ct on ct.country_id = o.country_id
   where o.fd_date >= date '2026-05-01'
     and (public.aa_viewer() or (public.aa_my_team() is not null and ct.team_id = public.aa_my_team()))
   order by 1 desc
$$;

create or replace function public.aa_check(p_player text) returns date
language plpgsql stable security definer set search_path = '' as $$
declare fd date; team int; today date := public.aa_today();
begin
  select o.fd_date, ct.team_id into fd, team from public.onboardings o left join public.aa_country_team ct on ct.country_id = o.country_id
   where o.player_id = p_player order by o.fd_date limit 1;
  if fd is null then raise exception 'This agent is not in Hive'; end if;
  if fd < date '2026-05-01' then raise exception 'Agent activity starts with May 2026 agents'; end if;
  if public.is_admin() then return fd; end if;
  if public.aa_my_team() is null or team is distinct from public.aa_my_team() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if date_trunc('month', fd) < date_trunc('month', today) - interval '1 month' then
    raise exception 'This month is closed. Only this month and last month can be filled.'; end if;
  return fd;
end $$;

create or replace function public.aa_set_status(p_player text, p_status text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.aa_check(p_player);
  if p_status is not null and p_status <> '' and not exists (select 1 from public.aa_statuses where key = p_status and active) then
    raise exception 'Unknown status'; end if;
  if p_status is null or p_status = '' then delete from public.aa_status where player_id = p_player; return; end if;
  insert into public.aa_status (player_id, status, updated_by) values (p_player, p_status, auth.uid())
  on conflict (player_id) do update set status = excluded.status, updated_by = excluded.updated_by, updated_at = now();
end $$;

-- ---------- admin: the list of statuses ----------
create or replace function public.aa_save_status(p_key text, p_label text, p_color text, p_sort int) returns text
language plpgsql security definer set search_path = '' as $$
declare k text := p_key;
begin
  if not public.is_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if coalesce(trim(p_label), '') = '' then raise exception 'Write the status name'; end if;
  if k is null or k = '' then
    k := left(trim(both '_' from regexp_replace(lower(p_label), '[^a-z0-9]+', '_', 'g')), 30);
    if k = '' then k := 'status'; end if;
    while exists (select 1 from public.aa_statuses where key = k) loop k := k || '_2'; end loop;
    insert into public.aa_statuses (key, label, color, sort) values (k, trim(p_label), coalesce(p_color, '#9a9a9a'),
      coalesce(p_sort, (select coalesce(max(sort), 0) + 1 from public.aa_statuses)));
  else
    update public.aa_statuses set label = trim(p_label), color = coalesce(p_color, color), sort = coalesce(p_sort, sort), active = true where key = k;
  end if;
  return k;
end $$;

-- removes the status; if agents have it, it is only hidden from the list (their results keep it)
create or replace function public.aa_remove_status(p_key text) returns text
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if exists (select 1 from public.aa_status where status = p_key) then
    update public.aa_statuses set active = false where key = p_key; return 'hidden';
  end if;
  delete from public.aa_statuses where key = p_key; return 'removed';
end $$;

do $$ declare f text; begin
  foreach f in array array['aa_me()','aa_month(date, int)','aa_months()','aa_check(text)','aa_set_status(text, text)',
    'aa_save_status(text, text, text, int)','aa_remove_status(text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- the server may write results (used once to import the accounting sheet)
grant select, insert, update on public.aa_values, public.aa_status to service_role;
grant select on public.aa_statuses to service_role;

commit;
notify pgrst, 'reload schema';
