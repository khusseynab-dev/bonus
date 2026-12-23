-- Hive v26: Agent activity shows the sales manager of agents imported from the old sheets
-- (the name as written in the sheet, when that manager is not linked to a Hive employee).
-- Run after v25. Safe to run again.

begin;

create or replace function public.aa_month(p_month date, p_team int default null)
returns table (player_id text, agent text, country_id int, team_id int, manager text, group_name text, fd_date date, status text, vals jsonb)
language plpgsql stable security definer set search_path = '' as $$
declare v boolean := public.aa_viewer(); t int := public.aa_my_team(); m date := date_trunc('month', p_month)::date;
begin
  if not v and t is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  if m < date '2026-05-01' then return; end if;   -- history starts in May 2026
  return query
  select distinct on (o.player_id) o.player_id, a.full_name, o.country_id, ct.team_id,
    coalesce(e.name_en, nullif(mm.full_name, ''), nullif(me.full_name, ''), nullif(trim(o.sm_raw), '')),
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

revoke all on function public.aa_month(date, int) from public, anon;
grant execute on function public.aa_month(date, int) to authenticated;

commit;
notify pgrst, 'reload schema';
