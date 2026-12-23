-- Hive v24: Agent activity (filled by Accounting, seen only by the admin, heads and people with "See agent activity").
-- Run after v23. Safe to run again.
--
-- * New access level "accounting": sees only the Agent activity page, only the agents of their own team.
-- * Accounting teams (Egypt, North Africa, Middle East). Each country belongs to one team (Settings in the page);
--   countries of the "Others" region have no team until the admin chooses one.
-- * Each month lists the agents whose first deposit (onboarding) was in that month.
-- * Fixed periods: 1-5, 6-10, 11-15, 16-20, 21-25, 26-end. A period can be filled the day after it ends.
-- * Accountants fill this month and last month; older months are read only (the admin can still correct them).
-- * All reads and writes go through the functions below; the tables have no direct access.

begin;

-- ---------- access level ----------
alter table public.members drop constraint if exists members_role_check;
alter table public.members add constraint members_role_check
  check (role in ('employee','group_lead','team_lead','reporter','head','admin','accounting'));

-- accountants never write sales data
drop policy if exists "no accounting reports" on public.daily_reports;
create policy "no accounting reports" on public.daily_reports as restrictive for insert to authenticated
  with check (public.my_role() is distinct from 'accounting');
drop policy if exists "no accounting onboardings" on public.onboardings;
create policy "no accounting onboardings" on public.onboardings as restrictive for insert to authenticated
  with check (public.my_role() is distinct from 'accounting');

-- ---------- tables ----------
create table if not exists public.aa_teams (
  id serial primary key,
  name text not null unique,
  sort int not null default 0
);
create table if not exists public.aa_country_team (
  country_id int primary key references public.countries(id) on delete cascade,
  team_id int not null references public.aa_teams(id) on delete cascade
);
create table if not exists public.aa_accountants (
  member_id uuid primary key references public.members(id) on delete cascade,
  team_id int references public.aa_teams(id) on delete set null
);
create table if not exists public.aa_values (
  player_id text not null,
  period_start date not null,
  deposit numeric(12,2) not null check (deposit >= 0 and deposit <= 10000000),
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (player_id, period_start)
);
create table if not exists public.aa_status (
  player_id text primary key,
  status text not null check (status in ('activated','active','stopped','no_video','not_on_reddy')),
  updated_by uuid,
  updated_at timestamptz not null default now()
);

alter table public.aa_teams enable row level security;
alter table public.aa_country_team enable row level security;
alter table public.aa_accountants enable row level security;
alter table public.aa_values enable row level security;
alter table public.aa_status enable row level security;
revoke all on public.aa_teams, public.aa_country_team, public.aa_accountants, public.aa_values, public.aa_status from anon, authenticated;

insert into public.aa_teams (name, sort) values ('Egypt', 1), ('North Africa', 2), ('Middle East', 3) on conflict (name) do nothing;
-- countries follow their Hive region by default ("Others" stay without a team)
insert into public.aa_country_team (country_id, team_id)
select c.id, t.id from public.countries c join public.regions r on r.id = c.region_id
  join public.aa_teams t on t.name = case r.name when 'Egypt' then 'Egypt' when 'North Africa' then 'North Africa'
                                                 when 'Middle East & Gulf' then 'Middle East' end
on conflict (country_id) do nothing;

-- ---------- helpers ----------
create or replace function public.aa_viewer() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_admin() or coalesce(public.my_role() = 'head', false) or public.has_perm('see_agent_activity')
$$;

create or replace function public.aa_my_team() returns int
language sql stable security definer set search_path = '' as $$
  select a.team_id from public.aa_accountants a where a.member_id = auth.uid() and public.my_role() = 'accounting'
$$;

create or replace function public.aa_today() returns date
language sql stable set search_path = '' as $$ select (now() at time zone 'Europe/Moscow')::date $$;

-- the period a day belongs to: starts on 1, 6, 11, 16, 21, 26
create or replace function public.aa_period_start(d date) returns date
language sql immutable set search_path = '' as $$
  select date_trunc('month', d)::date + (least((extract(day from d)::int - 1) / 5, 5) * 5)
$$;
create or replace function public.aa_period_end(p date) returns date
language sql immutable set search_path = '' as $$
  select case when extract(day from p) = 26 then (date_trunc('month', p) + interval '1 month - 1 day')::date else p + 4 end
$$;

-- who am I in Agent activity
create or replace function public.aa_me() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('viewer', public.aa_viewer(), 'admin', public.is_admin(),
    'team_id', public.aa_my_team(), 'team', (select name from public.aa_teams where id = public.aa_my_team()),
    'today', public.aa_today(),
    'teams', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name) order by sort, name) from public.aa_teams), '[]'::jsonb),
    'countries', case when public.aa_viewer() then
        coalesce((select jsonb_agg(country_id) from public.aa_country_team), '[]'::jsonb)
      else coalesce((select jsonb_agg(country_id) from public.aa_country_team where team_id = public.aa_my_team()), '[]'::jsonb) end)
$$;

-- one month of agents. Viewers: all teams (p_team = a team, 0 = no team yet, null = all). Accountants: only their team.
create or replace function public.aa_month(p_month date, p_team int default null)
returns table (player_id text, agent text, country_id int, team_id int, manager text, group_name text, fd_date date, status text, vals jsonb)
language plpgsql stable security definer set search_path = '' as $$
declare v boolean := public.aa_viewer(); t int := public.aa_my_team(); m date := date_trunc('month', p_month)::date;
begin
  if not v and t is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  if m < date '2026-12-01' then return; end if;   -- Agent activity starts in December 2026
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
    and not o.is_historical
    and (o.member_id is null or not public.is_hidden_member(o.member_id))
    and case when v then (p_team is null or ct.team_id = p_team or (p_team = 0 and ct.team_id is null))
             else ct.team_id = t end
  order by o.player_id, o.fd_date;
end $$;

-- the months that have agents (for History), newest first
create or replace function public.aa_months() returns setof date
language sql stable security definer set search_path = '' as $$
  select distinct date_trunc('month', o.fd_date)::date from public.onboardings o
   left join public.aa_country_team ct on ct.country_id = o.country_id
   where not o.is_historical and o.fd_date >= date '2026-12-01'
     and (public.aa_viewer() or (public.aa_my_team() is not null and ct.team_id = public.aa_my_team()))
   order by 1 desc
$$;

-- may I write for this agent and this month?
create or replace function public.aa_check(p_player text) returns date
language plpgsql stable security definer set search_path = '' as $$
declare fd date; team int; today date := public.aa_today();
begin
  select o.fd_date, ct.team_id into fd, team from public.onboardings o left join public.aa_country_team ct on ct.country_id = o.country_id
   where o.player_id = p_player and not o.is_historical order by o.fd_date limit 1;
  if fd is null then raise exception 'This agent is not in Hive'; end if;
  if fd < date '2026-12-01' then raise exception 'Agent activity starts with December 2026 agents'; end if;
  if public.is_admin() then return fd; end if;
  if public.aa_my_team() is null or team is distinct from public.aa_my_team() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if date_trunc('month', fd) < date_trunc('month', today) - interval '1 month' then
    raise exception 'This month is closed. Only this month and last month can be filled.'; end if;
  return fd;
end $$;

create or replace function public.aa_set(p_player text, p_period date, p_deposit numeric) returns void
language plpgsql security definer set search_path = '' as $$
declare fd date := public.aa_check(p_player);
begin
  if p_period is distinct from public.aa_period_start(p_period) or date_trunc('month', p_period) <> date_trunc('month', fd) then
    raise exception 'Wrong period'; end if;
  if public.aa_period_end(p_period) >= public.aa_today() then raise exception 'This period has not ended yet'; end if;
  if public.aa_period_end(p_period) < fd then raise exception 'The agent came after this period'; end if;
  if p_deposit is null then delete from public.aa_values where player_id = p_player and period_start = p_period; return; end if;
  insert into public.aa_values (player_id, period_start, deposit, updated_by) values (p_player, p_period, round(p_deposit, 2), auth.uid())
  on conflict (player_id, period_start) do update set deposit = excluded.deposit, updated_by = excluded.updated_by, updated_at = now();
end $$;

create or replace function public.aa_set_status(p_player text, p_status text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.aa_check(p_player);
  if p_status is null or p_status = '' then delete from public.aa_status where player_id = p_player; return; end if;
  insert into public.aa_status (player_id, status, updated_by) values (p_player, p_status, auth.uid())
  on conflict (player_id) do update set status = excluded.status, updated_by = excluded.updated_by, updated_at = now();
end $$;

-- ---------- admin: teams of countries and accountants ----------
create or replace function public.aa_setup() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  return jsonb_build_object(
    'countries', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'region', r.name, 'team_id', ct.team_id) order by r.name, c.name)
                  from public.countries c left join public.regions r on r.id = c.region_id left join public.aa_country_team ct on ct.country_id = c.id
                  where c.active), '[]'::jsonb),
    'accountants', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'name', m.full_name, 'email', m.email, 'team_id', a.team_id) order by m.full_name)
                  from public.members m left join public.aa_accountants a on a.member_id = m.id
                  where m.role = 'accounting' and m.status = 'active'), '[]'::jsonb));
end $$;

create or replace function public.aa_set_country_team(p_country int, p_team int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_team is null then delete from public.aa_country_team where country_id = p_country;
  else insert into public.aa_country_team values (p_country, p_team) on conflict (country_id) do update set team_id = excluded.team_id; end if;
end $$;

create or replace function public.aa_set_accountant(p_member uuid, p_team int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if not exists (select 1 from public.members where id = p_member and role = 'accounting') then
    raise exception 'Give this person the Accounting access level in Members first'; end if;
  insert into public.aa_accountants values (p_member, p_team) on conflict (member_id) do update set team_id = excluded.team_id;
end $$;

-- ---------- grants ----------
do $$ declare f text; begin
  foreach f in array array['aa_viewer()','aa_my_team()','aa_today()','aa_period_start(date)','aa_period_end(date)','aa_me()',
    'aa_month(date, int)','aa_months()','aa_check(text)','aa_set(text, date, numeric)','aa_set_status(text, text)',
    'aa_setup()','aa_set_country_team(int, int)','aa_set_accountant(uuid, int)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

commit;
notify pgrst, 'reload schema';
