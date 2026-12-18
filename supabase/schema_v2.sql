-- =====================================================================
-- The Hive · phase 2 database
-- Run ONCE in Supabase: SQL Editor -> New query -> paste all -> Run.
-- Safe to run again (drops and recreates its own objects; does NOT touch
-- auth users). Contains NO employee data: data is imported separately.
-- Requires setup.sql (phase 1) to have been run before.
-- =====================================================================

-- ---------- 0. Clean re-run ------------------------------------------------
drop trigger if exists on_auth_user_created on auth.users;
drop trigger if exists hive_on_auth_user_created on auth.users;
drop function if exists public.handle_new_user() cascade;
drop table if exists public.profiles cascade;

drop table if exists public.tree_changes, public.tree_nodes, public.onboardings,
  public.daily_reports, public.work_telegrams, public.member_group_history,
  public.member_countries, public.history_aliases, public.audit_log,
  public.employee_hr, public.members, public.employees, public.groups,
  public.countries, public.regions, public.sources, public.deposit_methods,
  public.projects, public.departments cascade;

-- ---------- 1. Lists (editable in Settings) -------------------------------
create table public.departments (
  id serial primary key,
  name text not null unique,
  has_tree boolean not null default false
);
create table public.regions (
  id serial primary key,
  name text not null unique,
  monthly_minimum int not null default 0,
  sort int not null default 0
);
create table public.countries (
  id serial primary key,
  name text not null unique,
  region_id int references public.regions(id),
  active boolean not null default true
);
create table public.sources (
  id serial primary key,
  name text not null unique,
  counts_as_onboarding boolean not null default true,
  active boolean not null default true,
  sort int not null default 0
);
create table public.deposit_methods (
  id serial primary key,
  name text not null unique,
  active boolean not null default true
);
create table public.projects (
  id serial primary key,
  name text not null unique,
  active boolean not null default true
);

-- ---------- 2. People -------------------------------------------------------
create table public.employees (
  id serial primary key,
  name_en text not null,
  reddy_id text,
  pc_login text unique,                        -- stored lower-case, trimmed
  mailbox text generated always as (case when pc_login is null then null else pc_login || '@mailbox366.com' end) stored,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- Restricted HR data. There are deliberately NO password columns.
create table public.employee_hr (
  employee_id int primary key references public.employees(id) on delete cascade,
  name_ru text, gender text, date_of_birth text, nationality text, education text,
  marital_status text, hire_date text, sales_start_date text, job_title text,
  office text, schedule text, reddy_name text, wm_login text, wm_name text,
  phone text, personal_email text, division text,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

create table public.groups (
  id serial primary key,
  department_id int not null references public.departments(id),
  name text not null,
  region_id int references public.regions(id),
  lead_member_id uuid,                         -- FK added after members
  active boolean not null default true,
  unique (department_id, name)
);

create table public.members (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  full_name text not null default '',
  status text not null default 'pending'
    check (status in ('pending','active','rejected','deactivated')),
  department_id int references public.departments(id),
  role text check (role in ('employee','group_lead','team_lead','reporter','head','admin')),
  group_id int references public.groups(id),
  start_date date,
  probation_end date,
  employee_id int unique references public.employees(id) on delete set null,
  can_edit_tree boolean not null default false,
  can_edit_employees boolean not null default false,
  approved_by uuid, approved_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.groups
  add constraint groups_lead_fk foreign key (lead_member_id) references public.members(id) on delete set null;

create table public.member_countries (
  member_id uuid references public.members(id) on delete cascade,
  country_id int references public.countries(id) on delete cascade,
  primary key (member_id, country_id)
);

create table public.member_group_history (
  id bigserial primary key,
  member_id uuid not null references public.members(id) on delete cascade,
  group_id int references public.groups(id) on delete set null,
  valid_from timestamptz not null default now(),
  valid_to timestamptz,
  changed_by uuid
);

create table public.work_telegrams (
  id bigserial primary key,
  employee_id int not null references public.employees(id) on delete cascade,
  handle text not null check (handle ~ '^[a-z0-9_]{4,32}$'),   -- lower-case, no @
  display text not null,                                         -- as typed, e.g. @example_user
  team_label text,
  source text not null default 'self' check (source in ('sheet','self','editor')),
  added_by uuid,
  created_at timestamptz not null default now(),
  unique (employee_id, handle)
);

create table public.audit_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  actor uuid,
  entity text not null,
  entity_id text,
  action text not null,
  before jsonb, after jsonb
);

-- ---------- 3. Work data ----------------------------------------------------
create table public.daily_reports (
  id bigserial primary key,
  member_id uuid not null references public.members(id) on delete cascade,
  report_date date not null,
  did_today text not null default '',
  problems_faced text not null default '',
  problems_solved text not null default '',
  submitted_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (member_id, report_date)
);

create table public.onboardings (
  id bigserial primary key,
  fd_date date not null,
  player_id text not null check (player_id ~ '^[0-9]{5,15}$' or is_historical),
  member_id uuid references public.members(id) on delete set null,     -- who entered it (new data)
  employee_id int references public.employees(id) on delete set null,  -- who brought it
  report_id bigint references public.daily_reports(id) on delete set null,
  country_id int references public.countries(id),
  project_id int references public.projects(id),
  source_id int references public.sources(id),
  method_id int references public.deposit_methods(id),
  amount text,                                  -- as paid, e.g. "100" or "5000 EGP"
  fd_usd numeric(12,2),
  contact text,
  contact_norm text generated always as (lower(regexp_replace(coalesce(contact,''), '^(https?://)?(t\.me/|@)', ''))) stored,
  is_historical boolean not null default false,
  sm_raw text, country_raw text, source_raw text, method_raw text, team_raw text, blocked_raw text,
  created_by uuid,
  created_at timestamptz not null default now()
);
create unique index onboardings_player_unique_new on public.onboardings (player_id) where not is_historical;
create index onboardings_player_idx on public.onboardings (player_id);
create index onboardings_contact_idx on public.onboardings (contact_norm);
create index onboardings_date_idx on public.onboardings (fd_date);
create index onboardings_employee_idx on public.onboardings (employee_id);

create table public.history_aliases (
  alias text primary key,                      -- SM name as written in old sheets
  employee_id int references public.employees(id) on delete cascade
);

-- ---------- 4. MENA tree ----------------------------------------------------
create table public.tree_nodes (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid references public.tree_nodes(id) on delete cascade,
  kind text not null default 'person' check (kind in ('person','team')),
  name text not null,
  title text not null default '',
  team_label text not null default '',
  reddy_id text,
  employee_id int references public.employees(id) on delete set null,
  sort int not null default 0,
  updated_at timestamptz not null default now()
);
create index tree_nodes_parent_idx on public.tree_nodes(parent_id);

create table public.tree_changes (
  id bigserial primary key,
  at timestamptz not null default now(),
  actor uuid,
  action text not null,                         -- insert / update / delete
  node_id uuid,
  before jsonb, after jsonb,
  undone_at timestamptz, undone_by uuid
);

-- ---------- 5. Helper functions (used by the security rules) ---------------
create or replace function public.hive_today() returns date
language sql stable as $$ select (now() at time zone 'Europe/Moscow')::date $$;

create or replace function public.my_member() returns public.members
language sql stable security definer set search_path = '' as $$
  select m.* from public.members m where m.id = auth.uid() and m.status = 'active'
$$;

create or replace function public.my_role() returns text
language sql stable security definer set search_path = '' as $$
  select role from public.members where id = auth.uid() and status = 'active'
$$;

create or replace function public.is_active_member() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.members where id = auth.uid() and status = 'active')
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select role = 'admin' from public.members where id = auth.uid() and status = 'active'), false)
$$;

-- Team lead / reporter / head / admin: see all of Sales
create or replace function public.sees_all() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select role in ('team_lead','reporter','head','admin')
                   from public.members where id = auth.uid() and status = 'active'), false)
$$;

-- Heads, admin and employee data editors: restricted HR data
create or replace function public.is_hr() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select role in ('head','admin') or can_edit_employees
                   from public.members where id = auth.uid() and status = 'active'), false)
$$;

create or replace function public.can_edit_employees() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select role = 'admin' or can_edit_employees
                   from public.members where id = auth.uid() and status = 'active'), false)
$$;

create or replace function public.can_edit_tree() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select role = 'admin' or can_edit_tree
                   from public.members where id = auth.uid() and status = 'active'), false)
$$;

create or replace function public.in_tree_department() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.members m join public.departments d on d.id = m.department_id
                 where m.id = auth.uid() and m.status = 'active' and d.has_tree)
$$;

create or replace function public.my_employee_id() returns int
language sql stable security definer set search_path = '' as $$
  select employee_id from public.members where id = auth.uid() and status = 'active'
$$;

-- Members in groups I lead (includes myself)
create or replace function public.my_team_member_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select m.id from public.members m
  where m.group_id in (select g.id from public.groups g where g.lead_member_id = auth.uid())
     or m.id = auth.uid()
$$;

create or replace function public.my_team_employee_ids() returns setof int
language sql stable security definer set search_path = '' as $$
  select m.employee_id from public.members m
  where m.employee_id is not null
    and (m.group_id in (select g.id from public.groups g where g.lead_member_id = auth.uid()) or m.id = auth.uid())
$$;

create or replace function public.is_group_lead() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select role = 'group_lead' from public.members where id = auth.uid() and status = 'active'), false)
$$;

-- ---------- 6. New sign-ups: create a pending member + auto-link -----------
create or replace function public.hive_handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare emp int;
begin
  select e.id into emp from public.employees e
   where e.pc_login = lower(trim(split_part(new.email, '@', 1)))
     and not exists (select 1 from public.members m where m.employee_id = e.id)
   limit 1;
  insert into public.members (id, email, full_name, employee_id)
  values (new.id, lower(new.email),
          left(trim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), 100), emp)
  on conflict (id) do nothing;
  return new;
end $$;

create trigger hive_on_auth_user_created
  after insert on auth.users
  for each row execute function public.hive_handle_new_user();

-- Back-fill members for accounts that already exist
insert into public.members (id, email, full_name)
select u.id, lower(u.email), left(trim(coalesce(u.raw_user_meta_data ->> 'full_name','')),100)
from auth.users u on conflict (id) do nothing;

-- Re-link everyone whose mailbox matches an employee (run again after importing employees)
create or replace function public.hive_autolink() returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update public.members m set employee_id = e.id
    from public.employees e
   where m.employee_id is null
     and e.pc_login = lower(trim(split_part(m.email, '@', 1)))
     and not exists (select 1 from public.members x where x.employee_id = e.id);
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.hive_autolink() from public, anon, authenticated;
grant execute on function public.hive_autolink() to service_role;

-- ---------- 7. Guard rails (triggers) --------------------------------------
-- Members may not change their own status/role/permissions; only admins can.
-- Group changes are recorded in member_group_history.
create or replace function public.hive_members_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    if not public.can_edit_employees() then
      raise exception 'Only an admin can change member settings';
    end if;
    -- employee data editors may only change the employee link and name
    if (new.status, new.role, new.department_id, new.group_id, new.can_edit_tree, new.can_edit_employees, new.start_date, new.probation_end)
       is distinct from
       (old.status, old.role, old.department_id, old.group_id, old.can_edit_tree, old.can_edit_employees, old.start_date, old.probation_end) then
      raise exception 'Only an admin can change role, status, group or permissions';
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
create trigger hive_members_guard before update on public.members
  for each row execute function public.hive_members_guard();

-- Daily reports and onboardings: same day only (admins any day)
create or replace function public.hive_same_day_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare today date := public.hive_today();
begin
  if auth.uid() is null or public.is_admin() then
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
create trigger hive_reports_same_day before insert or update or delete on public.daily_reports
  for each row execute function public.hive_same_day_guard();
create trigger hive_onboardings_same_day before insert or update or delete on public.onboardings
  for each row execute function public.hive_same_day_guard();

-- New onboardings: Player ID must not exist anywhere (old data included)
create or replace function public.hive_onboarding_checks()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.player_id := trim(new.player_id);
  if not new.is_historical and exists (
       select 1 from public.onboardings o where o.player_id = new.player_id and o.id <> coalesce(new.id, -1)) then
    raise exception 'Player ID % is already in The Hive', new.player_id using errcode = 'unique_violation';
  end if;
  if tg_op = 'INSERT' and auth.uid() is not null then
    new.created_by := auth.uid();
    if not public.is_admin() then
      new.member_id := auth.uid();
      new.employee_id := public.my_employee_id();
      new.is_historical := false;
    end if;
  end if;
  return new;
end $$;
create trigger hive_onboarding_checks before insert or update on public.onboardings
  for each row execute function public.hive_onboarding_checks();

-- Work TGs: normalise
create or replace function public.hive_tg_normalise()
returns trigger language plpgsql as $$
declare h text;
begin
  h := regexp_replace(trim(new.display), '^(https?://)?(www\.)?(t\.me/|telegram\.me/|@)', '', 'i');
  h := regexp_replace(h, '/+$', '');
  if h !~ '^[A-Za-z0-9_]{4,32}$' then
    raise exception 'Telegram must be @username or a t.me link';
  end if;
  new.handle := lower(h);
  new.display := '@' || h;
  if auth.uid() is not null then new.added_by := coalesce(new.added_by, auth.uid()); end if;
  return new;
end $$;
create trigger hive_tg_normalise before insert or update on public.work_telegrams
  for each row execute function public.hive_tg_normalise();

-- Tree: log every change
create or replace function public.hive_tree_log()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if current_setting('hive.undo', true) = 'on' then return coalesce(new, old); end if;
  if tg_op = 'UPDATE' then new.updated_at := now(); end if;
  insert into public.tree_changes (actor, action, node_id, before, after)
  values (auth.uid(), lower(tg_op), coalesce(new.id, old.id),
          case when tg_op <> 'INSERT' then to_jsonb(old) end,
          case when tg_op <> 'DELETE' then to_jsonb(new) end);
  return coalesce(new, old);
end $$;
create trigger hive_tree_log before insert or update or delete on public.tree_nodes
  for each row execute function public.hive_tree_log();

-- Admin: undo one tree change (re-applies the "before" state)
create or replace function public.undo_tree_change(change_id bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare c public.tree_changes;
begin
  if not public.is_admin() then raise exception 'Only an admin can undo tree changes'; end if;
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

-- ---------- 8. Security rules (row-level security) -------------------------
alter table public.departments enable row level security;
alter table public.regions enable row level security;
alter table public.countries enable row level security;
alter table public.sources enable row level security;
alter table public.deposit_methods enable row level security;
alter table public.projects enable row level security;
alter table public.employees enable row level security;
alter table public.employee_hr enable row level security;
alter table public.groups enable row level security;
alter table public.members enable row level security;
alter table public.member_countries enable row level security;
alter table public.member_group_history enable row level security;
alter table public.work_telegrams enable row level security;
alter table public.audit_log enable row level security;
alter table public.daily_reports enable row level security;
alter table public.onboardings enable row level security;
alter table public.history_aliases enable row level security;
alter table public.tree_nodes enable row level security;
alter table public.tree_changes enable row level security;

-- Lists: any active member reads; admin writes
do $$ declare t text; begin
  foreach t in array array['departments','regions','countries','sources','deposit_methods','projects','groups'] loop
    execute format('create policy "read lists" on public.%I for select to authenticated using (public.is_active_member())', t);
    execute format('create policy "admin writes lists" on public.%I for all to authenticated using (public.is_admin()) with check (public.is_admin())', t);
  end loop;
end $$;

-- Members
create policy "see own member row" on public.members for select to authenticated
  using (id = auth.uid());
create policy "leads see members" on public.members for select to authenticated
  using (public.sees_all() or public.is_hr() or (public.is_group_lead() and id in (select public.my_team_member_ids())));
create policy "admin updates members" on public.members for update to authenticated
  using (public.is_admin() or public.can_edit_employees()) with check (public.is_admin() or public.can_edit_employees());

create policy "member countries read" on public.member_countries for select to authenticated
  using (member_id = auth.uid() or public.sees_all() or public.is_hr());
create policy "member countries admin" on public.member_countries for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy "group history read" on public.member_group_history for select to authenticated
  using (member_id = auth.uid() or public.sees_all() or public.is_hr());

-- Employees (basic fields)
create policy "employees read" on public.employees for select to authenticated
  using (id = public.my_employee_id() or public.sees_all() or public.is_hr()
         or (public.is_group_lead() and id in (select public.my_team_employee_ids())));
create policy "employees edit" on public.employees for all to authenticated
  using (public.can_edit_employees()) with check (public.can_edit_employees());

-- HR data: heads, admin, employee data editors only
create policy "hr read" on public.employee_hr for select to authenticated using (public.is_hr());
create policy "hr edit" on public.employee_hr for all to authenticated
  using (public.can_edit_employees()) with check (public.can_edit_employees());

-- Work TGs: visible to the tree department; own or editors may change
create policy "tg read" on public.work_telegrams for select to authenticated
  using (public.in_tree_department() or employee_id = public.my_employee_id() or public.is_hr());
create policy "tg own insert" on public.work_telegrams for insert to authenticated
  with check (employee_id = public.my_employee_id() or public.can_edit_employees());
create policy "tg own update" on public.work_telegrams for update to authenticated
  using (employee_id = public.my_employee_id() or public.can_edit_employees())
  with check (employee_id = public.my_employee_id() or public.can_edit_employees());
create policy "tg own delete" on public.work_telegrams for delete to authenticated
  using (employee_id = public.my_employee_id() or public.can_edit_employees());

-- Audit: admin only
create policy "audit read" on public.audit_log for select to authenticated using (public.is_admin());

-- Daily reports
create policy "reports read" on public.daily_reports for select to authenticated
  using (member_id = auth.uid() or public.sees_all()
         or (public.is_group_lead() and member_id in (select public.my_team_member_ids())));
create policy "reports write own" on public.daily_reports for insert to authenticated
  with check ((member_id = auth.uid() and public.is_active_member()) or public.is_admin());
create policy "reports update own" on public.daily_reports for update to authenticated
  using (member_id = auth.uid() or public.is_admin()) with check (member_id = auth.uid() or public.is_admin());
create policy "reports delete admin" on public.daily_reports for delete to authenticated using (public.is_admin());

-- Onboardings (first deposits): own / own team / all
create policy "onboardings read" on public.onboardings for select to authenticated
  using (public.sees_all()
         or member_id = auth.uid()
         or (employee_id is not null and employee_id = public.my_employee_id())
         or (public.is_group_lead() and (member_id in (select public.my_team_member_ids())
                                         or employee_id in (select public.my_team_employee_ids()))));
create policy "onboardings insert" on public.onboardings for insert to authenticated
  with check (public.is_active_member());
create policy "onboardings update own" on public.onboardings for update to authenticated
  using (member_id = auth.uid() or public.is_admin()) with check (member_id = auth.uid() or public.is_admin());
create policy "onboardings delete own" on public.onboardings for delete to authenticated
  using (member_id = auth.uid() or public.is_admin());

create policy "aliases read" on public.history_aliases for select to authenticated using (public.sees_all());
create policy "aliases admin" on public.history_aliases for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Tree
create policy "tree read" on public.tree_nodes for select to authenticated using (public.in_tree_department());
create policy "tree edit" on public.tree_nodes for all to authenticated
  using (public.can_edit_tree()) with check (public.can_edit_tree());
create policy "tree history read" on public.tree_changes for select to authenticated using (public.can_edit_tree());

-- Duplicate checks the form needs, without exposing other people's records
create or replace function public.check_onboarding(p_player_id text, p_contact text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'player_exists', exists (select 1 from public.onboardings where player_id = trim(p_player_id)),
    'contact_other_player', (
       select jsonb_build_object('player_id', o.player_id, 'fd_date', o.fd_date,
                                 'by', coalesce(e.name_en, o.sm_raw))
       from public.onboardings o left join public.employees e on e.id = o.employee_id
       where o.contact_norm <> ''
         and o.contact_norm = lower(regexp_replace(coalesce(p_contact,''), '^(https?://)?(t\.me/|@)', ''))
         and o.player_id <> trim(p_player_id)
       order by o.fd_date desc limit 1))
  where public.is_active_member()
$$;

-- Which TG handles are used by more than one person (for warnings)
create or replace function public.tg_owner(p_handle text)
returns text language sql stable security definer set search_path = '' as $$
  select e.name_en from public.work_telegrams t join public.employees e on e.id = t.employee_id
  where t.handle = lower(regexp_replace(trim(p_handle), '^(https?://)?(t\.me/|@)', '', 'i'))
    and t.employee_id is distinct from public.my_employee_id()
  limit 1
$$;

-- ---------- 9. Grants -------------------------------------------------------
grant usage on schema public to anon, authenticated, service_role;
revoke all on all tables in schema public from anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
-- members: people can never insert themselves (the sign-up trigger does it)
revoke insert, delete on public.members from authenticated;
revoke insert, update, delete on public.audit_log, public.tree_changes, public.member_group_history from authenticated;

-- ---------- 10. Starting lists ---------------------------------------------
insert into public.departments (name, has_tree) values ('Sales', true);
insert into public.regions (name, monthly_minimum, sort) values
  ('Egypt', 20, 1), ('North Africa', 16, 2), ('Middle East & Gulf', 9, 3), ('Others', 0, 4);
insert into public.countries (name, region_id)
select c, (select id from public.regions where name = r) from (values
  ('Egypt','Egypt'),
  ('Morocco','North Africa'),('Algeria','North Africa'),('Tunisia','North Africa'),('Mauritania','North Africa'),('Libya','North Africa'),('Sudan','North Africa'),
  ('Jordan','Middle East & Gulf'),('Iraq','Middle East & Gulf'),('Syria','Middle East & Gulf'),('Lebanon','Middle East & Gulf'),('Palestine','Middle East & Gulf'),
  ('Saudi Arabia','Middle East & Gulf'),('UAE','Middle East & Gulf'),('Kuwait','Middle East & Gulf'),('Qatar','Middle East & Gulf'),('Bahrain','Middle East & Gulf'),('Oman','Middle East & Gulf'),('Yemen','Middle East & Gulf'),
  ('Turkey','Others'),('Other','Others')) v(c, r);
insert into public.sources (name, counts_as_onboarding, sort) values
  ('Hot lead', true, 1), ('Cold lead', true, 2), ('Self search', true, 3), ('Affiliate', true, 4), ('Potential BT', true, 5);
insert into public.projects (name) values ('Melbet'), ('1xBet'), ('Mob Cash'), ('Bizbet');
insert into public.deposit_methods (name) values
  ('MoneyGo'), ('Bank transfer (BT)'), ('Tether TRC20 (Tron)'), ('Tether BEP20 (BSC)'), ('Binance Pay'),
  ('Accentpay'), ('Vodafone Cash'), ('InstaPay'), ('Other');
insert into public.groups (department_id, name, region_id)
select (select id from public.departments where name = 'Sales'), g, (select id from public.regions where name = r)
from (values ('North Africa','North Africa'), ('Middle East','Middle East & Gulf'),
             ('Middle East & Gulf','Middle East & Gulf'), ('Self-search','Others'), ('B2B CRM','Others')) v(g, r);

-- ---------- 11. Tree scope (same as schema_v3_tree_scope.sql) ----------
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
