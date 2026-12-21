-- Hive v19:
-- 1) MENA Tree: everyone also sees their own box and everything under it
--    (a group lead whose box is outside the department's start box now sees his own team).
-- 2) "Edit own tree card" switch (edit_own_box): change the name, title and Reddy ID
--    on your own MENA Tree card from My account. Every change is in Tree history.

begin;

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
$$;

create or replace function public.update_my_tree_box(p_name text, p_title text, p_reddy text)
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not public.has_perm('edit_own_box') then raise exception 'You do not have the "Edit own tree card" switch'; end if;
  if length(trim(coalesce(p_name, ''))) not between 1 and 60 then raise exception 'Name must be 1–60 characters'; end if;
  if length(coalesce(p_title, '')) > 120 then raise exception 'Title is too long'; end if;
  if coalesce(p_reddy, '') !~ '^[0-9]{0,15}$' then raise exception 'Reddy ID must be digits only'; end if;
  update public.tree_nodes
     set name = trim(p_name), title = trim(coalesce(p_title, '')), reddy_id = nullif(trim(coalesce(p_reddy, '')), '')
   where kind = 'person' and employee_id is not null and employee_id = public.my_employee_id();
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.update_my_tree_box(text, text, text) from public, anon;
grant execute on function public.update_my_tree_box(text, text, text) to authenticated;

commit;
notify pgrst, 'reload schema';
