-- v29: MENA Tree also shows the box directly above your own box
-- (someone whose box is outside the department's start box now sees who they report to).

create or replace function public.my_tree_node_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  with recursive t as (
    select n.id from public.tree_nodes n
      join public.departments d on d.tree_root_id = n.id
      join public.members m on m.department_id = d.id
     where m.id = auth.uid() and m.status = 'active'
    union
    select n.id from public.tree_nodes n
      join public.members m on m.employee_id = n.employee_id
     where m.id = auth.uid() and m.status = 'active' and n.employee_id is not null
    union
    select c.id from public.tree_nodes c join t on c.parent_id = t.id
  )
  select id from t
  union
  select n.parent_id from public.tree_nodes n
    join public.members m on m.employee_id = n.employee_id
   where m.id = auth.uid() and m.status = 'active' and n.employee_id is not null and n.parent_id is not null
$$;
