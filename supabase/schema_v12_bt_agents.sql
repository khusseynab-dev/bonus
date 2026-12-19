-- Hive schema v12: BT agents (added in the Daily report by people with the "Add BT agents" switch).
-- Saved in the Agents tab as their own type; they are NOT onboardings and are not counted in totals.
-- Safe to run more than once. Contains no names of people.

alter table public.agents add column if not exists kind text not null default 'agent';
alter table public.agents add column if not exists lead_employee_id int references public.employees(id) on delete set null;  -- "Source": who gave the lead
alter table public.agents add column if not exists document_number text;
alter table public.agents add column if not exists method text;
alter table public.agents add column if not exists wallet text;
do $$ begin
  alter table public.agents add constraint agents_kind_check check (kind in ('agent', 'bt'));
exception when duplicate_object then null; end $$;
create index if not exists agents_kind_idx on public.agents (kind, agent_date);

-- Who sees an agent:
--   "See agent details" (and admins): all
--   the person who added it: own, last 2 months
--   BT agents only: also the group lead of the person who added it, last 2 months
create or replace function public.is_my_team_recent_bt(p_kind text, p_member uuid, p_date date)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_kind = 'bt' and p_member is not null and public.is_group_lead()
     and p_member in (select public.my_team_member_ids())
     and coalesce(p_date, public.hive_today()) >= (public.hive_today() - interval '2 months')::date
$$;
grant execute on function public.is_my_team_recent_bt(text, uuid, date) to authenticated;

drop policy if exists "agents read" on public.agents;
create policy "agents read" on public.agents for select to authenticated
  using (public.has_perm('see_agents') or public.is_my_recent_agent(member_id, employee_id, agent_date)
         or public.is_my_team_recent_bt(kind, member_id, agent_date));

-- Adding a BT agent needs the "Add BT agents" switch
drop policy if exists "agents insert" on public.agents;
create policy "agents insert" on public.agents for insert to authenticated
  with check (((member_id = auth.uid() and public.is_active_member()) or public.has_perm('edit_reports'))
              and (kind <> 'bt' or public.has_perm('bt_agents')));

-- Each person's favourite "Source" employees
create table if not exists public.bt_favorites (
  member_id   uuid not null references public.members(id) on delete cascade default auth.uid(),
  employee_id int  not null references public.employees(id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (member_id, employee_id)
);
alter table public.bt_favorites enable row level security;
revoke all on public.bt_favorites from anon;
grant select, insert, delete on public.bt_favorites to authenticated;
grant all on public.bt_favorites to service_role;
drop policy if exists "own favourites" on public.bt_favorites;
create policy "own favourites" on public.bt_favorites for all to authenticated
  using (member_id = auth.uid()) with check (member_id = auth.uid());

notify pgrst, 'reload schema';
