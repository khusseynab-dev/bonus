-- Hive v14: speed fix for "canceling statement due to statement timeout"
-- People without "See all Sales" (Sales managers, group leads) waited for the access check
-- to run several look-ups on EVERY onboarding row. Now each look-up runs once per request.
-- Same rules as before: nobody sees more or less than they did.

begin;

-- Lists computed once per request
create or replace function public.hidden_member_arr() returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(id), '{}') from public.members where hidden
$$;
create or replace function public.my_team_member_arr() returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(x), '{}') from public.my_team_member_ids() x
$$;
create or replace function public.my_team_employee_arr() returns int[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(x), '{}') from public.my_team_employee_ids() x
$$;
grant execute on function public.hidden_member_arr() to authenticated;
grant execute on function public.my_team_member_arr() to authenticated;
grant execute on function public.my_team_employee_arr() to authenticated;

-- Onboardings: own / own team / all (same rules, wrapped in "select" so they run once)
drop policy if exists "onboardings read" on public.onboardings;
create policy "onboardings read" on public.onboardings for select to authenticated
  using ((select public.sees_all())
         or member_id = (select auth.uid())
         or (employee_id is not null and employee_id = (select public.my_employee_id()))
         or ((select public.is_group_lead())
             and (member_id = any ((select public.my_team_member_arr())::uuid[])
                  or employee_id = any ((select public.my_team_employee_arr())::int[]))));

drop policy if exists "hidden onboardings" on public.onboardings;
create policy "hidden onboardings" on public.onboardings as restrictive for select to authenticated
  using (member_id is null or member_id = (select auth.uid())
         or not (member_id = any ((select public.hidden_member_arr())::uuid[])));

create index if not exists onboardings_member_idx on public.onboardings (member_id);
create index if not exists onboardings_date_id_idx on public.onboardings (fd_date desc, id desc);

-- Agents: same idea
drop policy if exists "agents read" on public.agents;
create policy "agents read" on public.agents for select to authenticated
  using ((select public.has_perm('see_agents'))
         or ((member_id = (select auth.uid())
              or (employee_id is not null and employee_id = (select public.my_employee_id())))
             and coalesce(agent_date, (select public.hive_today())) >= (select (public.hive_today() - interval '2 months')::date))
         or (kind = 'bt' and (select public.is_group_lead())
             and member_id = any ((select public.my_team_member_arr())::uuid[])
             and coalesce(agent_date, (select public.hive_today())) >= (select (public.hive_today() - interval '2 months')::date)));

drop policy if exists "hidden agents" on public.agents;
create policy "hidden agents" on public.agents as restrictive for select to authenticated
  using (member_id is null or member_id = (select auth.uid())
         or not (member_id = any ((select public.hidden_member_arr())::uuid[])));

commit;
notify pgrst, 'reload schema';
