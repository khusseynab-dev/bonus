-- =====================================================================
-- The Hive · update 3: who sees which part of the MENA Tree
-- Run ONCE in Supabase: SQL Editor -> New query -> paste all -> Run.
-- Safe to run again. Changes no data except the security rule.
--
-- Employees and group leads see only their department's branch
-- (for Sales: from Amir S down). Team leads, reporters, heads, admin,
-- tree editors and employee data editors still see the whole tree.
-- The starting box is chosen in Settings -> Departments.
-- =====================================================================

alter table public.departments
  add column if not exists tree_root_id uuid references public.tree_nodes(id) on delete set null;

-- Tree boxes in my department's branch (the start box and everything under it)
create or replace function public.my_tree_node_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  with recursive t as (
    select n.id from public.tree_nodes n
      join public.departments d on d.tree_root_id = n.id
      join public.members m on m.department_id = d.id
     where m.id = auth.uid() and m.status = 'active'
    union
    select c.id from public.tree_nodes c join t on c.parent_id = t.id
  )
  select id from t
$$;

drop policy if exists "tree read" on public.tree_nodes;
create policy "tree read" on public.tree_nodes for select to authenticated
  using (public.in_tree_department()
         and (public.sees_all() or public.is_hr() or public.can_edit_tree()
              or id in (select public.my_tree_node_ids())));
