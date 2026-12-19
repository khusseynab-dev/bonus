-- Hive schema v10: managers see the agents linked to their employee record
-- (imported agents and agents of people who sign up later). Safe to run more than once.

drop policy if exists "agents read" on public.agents;
create policy "agents read" on public.agents for select to authenticated
  using (member_id = auth.uid()
         or (employee_id is not null and employee_id = public.my_employee_id())
         or public.has_perm('see_agents'));

drop policy if exists "agents update" on public.agents;
create policy "agents update" on public.agents for update to authenticated
  using (member_id = auth.uid() or (employee_id is not null and employee_id = public.my_employee_id()) or public.has_perm('edit_reports'))
  with check (member_id = auth.uid() or (employee_id is not null and employee_id = public.my_employee_id()) or public.has_perm('edit_reports'));

notify pgrst, 'reload schema';
