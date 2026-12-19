-- Hive schema v8: permission switches.
-- Safe to run more than once. Contains no names of people.
--
-- Switches (members.perms):
--   see_all         See all Sales (reports, onboardings, Team page, Leads report, Dashboard whole team)
--   see_hr          See HR data
--   edit_employees  Edit employee records (names, Reddy IDs, logins, HR data)
--   see_russian     See the Russian name
--   edit_tree       Edit the MENA Tree
--   tree_history    See tree history and undo
--   manage_members  Approve/reject new accounts, set group, department, job title, access level (never admin)
--   grant           Give access: turn switches on/off for others, only switches they have themselves
--   delete_records  Delete onboarding records
--   edit_reports    Edit other people's reports and past days
--   export          Export to Excel (screen-level: data they can see anyway)
--   settings        Edit Settings lists
-- Admins (and so the hidden admin) always have every switch.
-- Always admin-only: making admins, deactivating accounts, changing an admin's account, change history (audit).

-- ---------- Columns ----------
alter table public.members add column if not exists perms text[] not null default '{}';
alter table public.job_titles add column if not exists default_perms text[] not null default '{}';

-- ---------- Helpers ----------
create or replace function public.my_perms() returns text[]
language sql stable security definer set search_path = '' as $$
  select coalesce((select perms from public.members where id = auth.uid() and status = 'active'), '{}'::text[])
$$;

create or replace function public.has_perm(p text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_admin() or p = any(public.my_perms())
$$;
grant execute on function public.my_perms() to authenticated;
grant execute on function public.has_perm(text) to authenticated;

-- Existing helpers now read the switches (all policies that use them follow automatically)
create or replace function public.sees_all() returns boolean
language sql stable security definer set search_path = '' as $$ select public.has_perm('see_all') $$;

create or replace function public.is_hr() returns boolean
language sql stable security definer set search_path = '' as $$ select public.has_perm('see_hr') or public.has_perm('edit_employees') $$;

create or replace function public.can_edit_employees() returns boolean
language sql stable security definer set search_path = '' as $$ select public.has_perm('edit_employees') $$;

create or replace function public.can_edit_tree() returns boolean
language sql stable security definer set search_path = '' as $$ select public.has_perm('edit_tree') $$;

-- ---------- Default switches per job title ----------
update public.job_titles set default_perms = '{see_all,see_hr,see_russian,tree_history,export}' where name = 'Chief Operational Director' and default_perms = '{}';
update public.job_titles set default_perms = '{see_all,see_hr,edit_employees,see_russian,tree_history,manage_members,grant,export}' where name = 'Head of Department' and default_perms = '{}';
update public.job_titles set default_perms = '{see_all,see_hr,edit_employees,see_russian,edit_tree,tree_history,manage_members,grant,delete_records,edit_reports,export}' where name = 'Head of Sales' and default_perms = '{}';
update public.job_titles set default_perms = '{see_all,export}' where name = 'Team Lead' and default_perms = '{}';

-- ---------- Move today's access into switches (nobody loses access) ----------
-- Runs only for members who have no switches yet.
update public.members m set perms = (
  select coalesce(array_agg(distinct p order by p), '{}') from unnest(
      case when m.role in ('team_lead','reporter','head') then array['see_all','export'] else '{}'::text[] end
   || case when m.role = 'head' then array['see_hr','see_russian'] else '{}'::text[] end
   || case when m.can_edit_employees then array['edit_employees','see_hr'] else '{}'::text[] end
   || case when m.can_edit_tree then array['edit_tree','tree_history'] else '{}'::text[] end
   || coalesce((select t.default_perms from public.job_titles t where t.id = m.title_id), '{}'::text[])
  ) p)
where m.perms = '{}' and m.role <> 'admin';

-- ---------- Russian name: its own protected table ----------
create table if not exists public.employee_names_ru (
  employee_id int primary key references public.employees(id) on delete cascade,
  name_ru text,
  updated_at timestamptz not null default now()
);
alter table public.employee_names_ru enable row level security;
drop policy if exists "ru read" on public.employee_names_ru;
drop policy if exists "ru edit" on public.employee_names_ru;
create policy "ru read" on public.employee_names_ru for select to authenticated using (public.has_perm('see_russian'));
create policy "ru edit" on public.employee_names_ru for all to authenticated
  using (public.has_perm('see_russian') and public.has_perm('edit_employees'))
  with check (public.has_perm('see_russian') and public.has_perm('edit_employees'));
revoke all on public.employee_names_ru from anon;
grant select, insert, update, delete on public.employee_names_ru to authenticated;
grant all on public.employee_names_ru to service_role;
-- copy, then clear the old field (copy first, so nothing is lost)
insert into public.employee_names_ru (employee_id, name_ru)
  select employee_id, name_ru from public.employee_hr where coalesce(name_ru, '') <> ''
  on conflict (employee_id) do nothing;
update public.employee_hr h set name_ru = null
  where h.name_ru is not null and exists (select 1 from public.employee_names_ru r where r.employee_id = h.employee_id and r.name_ru = h.name_ru);

-- ---------- Members: who may see and change what ----------
drop policy if exists "leads see members" on public.members;
create policy "leads see members" on public.members for select to authenticated
  using (public.sees_all() or public.is_hr() or public.has_perm('manage_members') or public.has_perm('grant')
         or (public.is_group_lead() and id in (select public.my_team_member_ids())));
drop policy if exists "admin updates members" on public.members;
create policy "admin updates members" on public.members for update to authenticated
  using (public.is_admin() or public.can_edit_employees() or public.has_perm('manage_members') or public.has_perm('grant'))
  with check (public.is_admin() or public.can_edit_employees() or public.has_perm('manage_members') or public.has_perm('grant'));

drop policy if exists "member countries admin" on public.member_countries;
create policy "member countries admin" on public.member_countries for all to authenticated
  using (public.is_admin() or public.has_perm('manage_members')) with check (public.is_admin() or public.has_perm('manage_members'));

create or replace function public.hive_members_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare mine text[];
begin
  if auth.uid() is not null and not public.is_admin() then
    if old.role = 'admin' or new.role = 'admin' then
      raise exception 'Only an admin can change an admin account or make an admin';
    end if;
    -- name and employee link: employee data editors or member managers
    if (new.full_name, new.employee_id) is distinct from (old.full_name, old.employee_id)
       and not (public.can_edit_employees() or public.has_perm('manage_members')) then
      raise exception 'You cannot change the name or employee link';
    end if;
    -- group, department, job title, access level: member managers
    if (new.group_id, new.department_id, new.title_id, new.role) is distinct from (old.group_id, old.department_id, old.title_id, old.role)
       and not public.has_perm('manage_members') then
      raise exception 'You cannot change group, department, job title or access level';
    end if;
    -- status: member managers may only approve or reject new accounts
    if new.status is distinct from old.status
       and not (public.has_perm('manage_members') and old.status = 'pending' and new.status in ('active', 'rejected')) then
      raise exception 'Only an admin can deactivate or reactivate accounts';
    end if;
    -- switches: only with "grant", and only switches you have yourself
    if new.perms is distinct from old.perms then
      mine := public.my_perms();
      if not public.has_perm('grant') then
        raise exception 'You cannot give access';
      end if;
      if exists (select 1 from unnest(new.perms) p where not (p = any(old.perms)) and not (p = any(mine)))
         or exists (select 1 from unnest(old.perms) p where not (p = any(new.perms)) and not (p = any(mine))) then
        raise exception 'You can only give or remove access you have yourself';
      end if;
    end if;
    -- admin-only fields
    if (new.start_date, new.probation_end, new.can_edit_tree, new.can_edit_employees)
       is distinct from (old.start_date, old.probation_end, old.can_edit_tree, old.can_edit_employees) then
      raise exception 'Only an admin can change start date, probation or the old extra permissions';
    end if;
  end if;
  if new.group_id is distinct from old.group_id then
    update public.member_group_history set valid_to = now()
     where member_id = new.id and valid_to is null;
    if new.group_id is not null then
      insert into public.member_group_history (member_id, group_id, changed_by) values (new.id, new.group_id, auth.uid());
    end if;
  end if;
  if new.status = 'active' and old.status <> 'active' then
    new.approved_by := auth.uid(); new.approved_at := now();
  end if;
  insert into public.audit_log (actor, entity, entity_id, action, before, after)
  values (auth.uid(), 'member', new.id::text, 'update', to_jsonb(old), to_jsonb(new));
  return new;
end $$;

-- The v7 title rule is now part of the guard above
drop trigger if exists hive_title_guard on public.members;

-- ---------- Reports and onboardings ----------
create or replace function public.hive_same_day_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare today date := public.hive_today();
begin
  if auth.uid() is null or public.is_admin() or public.has_perm('edit_reports')
     or (tg_op = 'DELETE' and tg_table_name = 'onboardings' and public.has_perm('delete_records')) then
    return coalesce(new, old);
  end if;
  if tg_table_name = 'daily_reports' then
    if (tg_op <> 'DELETE' and new.report_date <> today) or (tg_op <> 'INSERT' and old.report_date <> today) then
      raise exception 'Reports can only be changed on the same day. Ask an admin.';
    end if;
  else
    if (tg_op <> 'DELETE' and new.fd_date <> today) or (tg_op <> 'INSERT' and old.fd_date <> today) then
      raise exception 'Onboardings can only be changed on the same day. Ask an admin.';
    end if;
    if (tg_op <> 'DELETE' and new.is_historical) or (tg_op <> 'INSERT' and old.is_historical) then
      raise exception 'Historical records can only be changed by an admin';
    end if;
  end if;
  return coalesce(new, old);
end $$;

drop policy if exists "reports write own" on public.daily_reports;
create policy "reports write own" on public.daily_reports for insert to authenticated
  with check ((member_id = auth.uid() and public.is_active_member()) or public.has_perm('edit_reports'));
drop policy if exists "reports update own" on public.daily_reports;
create policy "reports update own" on public.daily_reports for update to authenticated
  using (member_id = auth.uid() or public.has_perm('edit_reports')) with check (member_id = auth.uid() or public.has_perm('edit_reports'));

drop policy if exists "onboardings update own" on public.onboardings;
create policy "onboardings update own" on public.onboardings for update to authenticated
  using (member_id = auth.uid() or public.has_perm('edit_reports')) with check (member_id = auth.uid() or public.has_perm('edit_reports'));
drop policy if exists "onboardings delete own" on public.onboardings;
create policy "onboardings delete own" on public.onboardings for delete to authenticated
  using (member_id = auth.uid() or public.has_perm('delete_records') or public.has_perm('edit_reports'));

-- Onboardings added for someone else (Edit any report) keep that person; message says "Hive"
create or replace function public.hive_onboarding_checks()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.player_id := trim(new.player_id);
  if not new.is_historical and exists (
       select 1 from public.onboardings o where o.player_id = new.player_id and o.id <> coalesce(new.id, -1)) then
    raise exception 'Player ID % is already in Hive', new.player_id using errcode = 'unique_violation';
  end if;
  if tg_op = 'INSERT' and auth.uid() is not null then
    new.created_by := auth.uid();
    if not (public.is_admin() or public.has_perm('edit_reports')) then
      new.member_id := auth.uid();
      new.employee_id := public.my_employee_id();
      new.is_historical := false;
    elsif not public.is_admin() then
      new.is_historical := false;
    end if;
  end if;
  return new;
end $$;

-- ---------- Tree history ----------
drop policy if exists "tree history read" on public.tree_changes;
create policy "tree history read" on public.tree_changes for select to authenticated using (public.has_perm('tree_history'));

create or replace function public.undo_tree_change(change_id bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare c public.tree_changes;
begin
  if not public.has_perm('tree_history') then raise exception 'You cannot undo tree changes'; end if;
  select * into c from public.tree_changes where id = change_id and undone_at is null;
  if not found then raise exception 'Change not found or already undone'; end if;
  perform set_config('hive.undo', 'on', true);
  if c.action = 'insert' then
    delete from public.tree_nodes where id = c.node_id;
  elsif c.action = 'delete' then
    insert into public.tree_nodes select * from jsonb_populate_record(null::public.tree_nodes, c.before)
      on conflict (id) do nothing;
  else
    update public.tree_nodes t set
      parent_id = (c.before->>'parent_id')::uuid, kind = c.before->>'kind', name = c.before->>'name',
      title = c.before->>'title', team_label = c.before->>'team_label', reddy_id = c.before->>'reddy_id',
      employee_id = (c.before->>'employee_id')::int, sort = (c.before->>'sort')::int
    where t.id = c.node_id;
  end if;
  update public.tree_changes set undone_at = now(), undone_by = auth.uid() where id = change_id;
  insert into public.tree_changes (actor, action, node_id, before, after)
  values (auth.uid(), 'undo #' || change_id, c.node_id, c.after, c.before);
end $$;

-- ---------- Settings lists ----------
do $$ declare t text; begin
  foreach t in array array['departments','regions','countries','sources','deposit_methods','projects','groups','scope_names','job_titles'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop policy if exists "admin writes lists" on public.%I', t);
      execute format('create policy "admin writes lists" on public.%I for all to authenticated using (public.has_perm(''settings'')) with check (public.has_perm(''settings''))', t);
    end if;
  end loop;
end $$;
drop policy if exists "aliases admin" on public.history_aliases;
create policy "aliases admin" on public.history_aliases for all to authenticated
  using (public.has_perm('settings')) with check (public.has_perm('settings'));

notify pgrst, 'reload schema';
