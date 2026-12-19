-- Hive schema v10: who sees which agents.
--   * "See agent details" switch (and admins): every agent, any date.
--   * Everyone else (managers, group leads): only their own agents (linked to their account
--     or their employee record) whose onboarding date is within the last 2 months.
-- Safe to run more than once.

-- the date the window is counted from: the onboarding date (or the day the details were added)
alter table public.agents add column if not exists agent_date date;
update public.agents a set agent_date = coalesce(o.fd_date, a.created_at::date)
  from public.onboardings o where o.id = a.onboarding_id and a.agent_date is null;
update public.agents set agent_date = created_at::date where agent_date is null;
create index if not exists agents_date_idx on public.agents (agent_date);

create or replace function public.hive_agents_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.player_id := trim(new.player_id);
  if auth.uid() is not null and not (public.is_admin() or public.has_perm('edit_reports')) then
    new.member_id := auth.uid();
    new.employee_id := public.my_employee_id();
  end if;
  if tg_op = 'UPDATE' then
    new.created_by := old.created_by; new.created_at := old.created_at;
    if not (public.is_admin() or public.has_perm('edit_reports')) then new.agent_date := old.agent_date; end if;
  end if;
  if new.agent_date is null or (tg_op = 'UPDATE' and new.onboarding_id is distinct from old.onboarding_id) then
    new.agent_date := coalesce((select o.fd_date from public.onboardings o where o.id = new.onboarding_id), new.agent_date, now()::date);
  end if;
  new.updated_at := now();
  return new;
end $$;

-- "own agent, onboarded in the last 2 months"
create or replace function public.is_my_recent_agent(p_member uuid, p_employee int, p_date date)
returns boolean language sql stable security definer set search_path = '' as $$
  select (p_member = auth.uid() or (p_employee is not null and p_employee = public.my_employee_id()))
     and coalesce(p_date, public.hive_today()) >= (public.hive_today() - interval '2 months')::date
$$;
grant execute on function public.is_my_recent_agent(uuid, int, date) to authenticated;

drop policy if exists "agents read" on public.agents;
create policy "agents read" on public.agents for select to authenticated
  using (public.has_perm('see_agents') or public.is_my_recent_agent(member_id, employee_id, agent_date));

drop policy if exists "agents update" on public.agents;
create policy "agents update" on public.agents for update to authenticated
  using (public.has_perm('edit_reports') or public.is_my_recent_agent(member_id, employee_id, agent_date))
  with check (public.has_perm('edit_reports') or public.is_my_recent_agent(member_id, employee_id, agent_date));

notify pgrst, 'reload schema';
