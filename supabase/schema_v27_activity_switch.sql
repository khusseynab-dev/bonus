-- Hive v27: "See agent activity" is a switch for everyone, admins and heads included.
-- Run after v26. Safe to run again.
--
-- * Who sees Agent activity results = whoever has the "See agent activity" switch (accountants still see their own team).
-- * Nothing is hidden now: the switch is turned on for every active admin and head.
-- * An admin without the switch still manages the Settings (statuses, teams, accountants) but sees no results.

begin;

update public.members set perms = array_append(perms, 'see_agent_activity')
 where status = 'active' and role in ('admin', 'head') and not ('see_agent_activity' = any(perms));

create or replace function public.aa_viewer() returns boolean
language sql stable security definer set search_path = '' as $$
  select 'see_agent_activity' = any(public.my_perms())
$$;

create or replace function public.aa_check(p_player text) returns date
language plpgsql stable security definer set search_path = '' as $$
declare fd date; team int; today date := public.aa_today();
begin
  select o.fd_date, ct.team_id into fd, team from public.onboardings o left join public.aa_country_team ct on ct.country_id = o.country_id
   where o.player_id = p_player order by o.fd_date limit 1;
  if fd is null then raise exception 'This agent is not in Hive'; end if;
  if fd < date '2026-05-01' then raise exception 'Agent activity starts with May 2026 agents'; end if;
  if public.is_admin() and public.aa_viewer() then return fd; end if;
  if public.aa_my_team() is null or team is distinct from public.aa_my_team() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if date_trunc('month', fd) < date_trunc('month', today) - interval '1 month' then
    raise exception 'This month is closed. Only this month and last month can be filled.'; end if;
  return fd;
end $$;

revoke all on function public.aa_viewer() from public, anon;
grant execute on function public.aa_viewer() to authenticated;
revoke all on function public.aa_check(text) from public, anon;
grant execute on function public.aa_check(text) to authenticated;

commit;
notify pgrst, 'reload schema';
