-- v28: a group can have more than one lead.
-- groups.co_lead_ids lists extra leads; they see the group exactly like the main lead
-- (Team page, Dashboard "Your team", reports, onboardings, Lead chats team).

alter table public.groups add column if not exists co_lead_ids uuid[] not null default '{}';

-- Groups I lead (main lead or extra lead)
create or replace function public.my_led_group_ids() returns setof int
language sql stable security definer set search_path = '' as $$
  select g.id from public.groups g
   where g.lead_member_id = auth.uid() or auth.uid() = any(g.co_lead_ids)
$$;

create or replace function public.my_team_member_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select m.id from public.members m
  where m.group_id in (select public.my_led_group_ids())
     or m.id = auth.uid()
$$;

create or replace function public.my_team_employee_ids() returns setof int
language sql stable security definer set search_path = '' as $$
  select m.employee_id from public.members m
  where m.employee_id is not null
    and (m.group_id in (select public.my_led_group_ids()) or m.id = auth.uid())
$$;

create or replace function public.lc_team_arr() returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(m.id), '{}') from public.members m
   where m.id = auth.uid() or m.group_id in (select public.my_led_group_ids())
$$;

revoke all on function public.my_led_group_ids() from public, anon;
grant execute on function public.my_led_group_ids() to authenticated;
