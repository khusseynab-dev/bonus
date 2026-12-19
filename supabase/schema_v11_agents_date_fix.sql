-- Hive schema v11: let admin data fixes set an agent's date (the v10 guard also blocked them).
-- Safe to run more than once.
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
    if auth.uid() is not null and not (public.is_admin() or public.has_perm('edit_reports')) then new.agent_date := old.agent_date; end if;
  end if;
  if new.agent_date is null or (tg_op = 'UPDATE' and new.onboarding_id is distinct from old.onboarding_id) then
    new.agent_date := coalesce((select o.fd_date from public.onboardings o where o.id = new.onboarding_id), new.agent_date, now()::date);
  end if;
  new.updated_at := now();
  return new;
end $$;
