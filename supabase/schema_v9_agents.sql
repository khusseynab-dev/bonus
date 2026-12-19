-- Hive schema v9: Agents tab (details from the onboarding form pasted in the Daily report).
-- Safe to run more than once. Contains no names of people.
--
-- Who can see an agent's details (enforced here, not only in the app):
--   * the person who brought the agent (member_id = me)
--   * people with the "See agent details" switch (see_agents); admins always
-- Who can change them: the person who brought the agent, "Edit any report" (edit_reports), admins.
-- Who can delete: "Delete records" (delete_records), admins.

create table if not exists public.agents (
  player_id        text primary key check (player_id ~ '^[0-9]{5,15}$'),
  onboarding_id    bigint references public.onboardings(id) on delete set null,
  member_id        uuid references public.members(id) on delete set null,
  employee_id      int references public.employees(id) on delete set null,
  manager_in_form  text,
  full_name        text,
  country          text,
  region           text,
  city             text,
  city_link        text,
  withdraw_address text,
  time_zone        text,
  currency         text,
  terms            text,
  latitude         numeric,
  longitude        numeric,
  email            text,
  phone            text,
  telegram         text,
  whatsapp         text,
  language         text,
  project          text,
  source           text,
  extra            jsonb not null default '{}',
  created_by       uuid default auth.uid(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists agents_member_idx on public.agents (member_id);
create index if not exists agents_employee_idx on public.agents (employee_id);

alter table public.agents enable row level security;
revoke all on public.agents from anon;
grant select, insert, update, delete on public.agents to authenticated;
grant all on public.agents to service_role;

drop policy if exists "agents read" on public.agents;
drop policy if exists "agents insert" on public.agents;
drop policy if exists "agents update" on public.agents;
drop policy if exists "agents delete" on public.agents;
drop policy if exists "hidden agents" on public.agents;
create policy "agents read" on public.agents for select to authenticated
  using (member_id = auth.uid() or public.has_perm('see_agents'));
create policy "agents insert" on public.agents for insert to authenticated
  with check ((member_id = auth.uid() and public.is_active_member()) or public.has_perm('edit_reports'));
create policy "agents update" on public.agents for update to authenticated
  using (member_id = auth.uid() or public.has_perm('edit_reports'))
  with check (member_id = auth.uid() or public.has_perm('edit_reports'));
create policy "agents delete" on public.agents for delete to authenticated
  using (public.has_perm('delete_records'));
-- the hidden account's agents stay hidden, like its onboardings
create policy "hidden agents" on public.agents as restrictive for select to authenticated
  using (member_id is null or member_id = auth.uid() or not public.is_hidden_member(member_id));

-- Non-admins cannot move an agent to another person; keep updated_at
create or replace function public.hive_agents_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.player_id := trim(new.player_id);
  if auth.uid() is not null and not (public.is_admin() or public.has_perm('edit_reports')) then
    new.member_id := auth.uid();
    new.employee_id := public.my_employee_id();
  end if;
  if tg_op = 'UPDATE' then new.created_by := old.created_by; new.created_at := old.created_at; end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists hive_agents_guard on public.agents;
create trigger hive_agents_guard before insert or update on public.agents
  for each row execute function public.hive_agents_guard();

-- Change history (admins see it in the audit log)
create or replace function public.hive_agents_audit()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.audit_log (actor, entity, entity_id, action, before, after)
  values (auth.uid(), 'agent', coalesce(new.player_id, old.player_id), lower(tg_op),
          case when tg_op <> 'INSERT' then to_jsonb(old) end, case when tg_op <> 'DELETE' then to_jsonb(new) end);
  return coalesce(new, old);
end $$;
drop trigger if exists hive_agents_audit on public.agents;
create trigger hive_agents_audit after insert or update or delete on public.agents
  for each row execute function public.hive_agents_audit();

-- New switch "see_agents": give it to the titles that give access, and to people who hold them now,
-- so heads can pass it on. Only adds; nothing is removed.
update public.job_titles set default_perms = array_append(default_perms, 'see_agents')
  where name in ('Head of Sales', 'Head of Department') and not ('see_agents' = any(default_perms));
update public.members m set perms = array_append(m.perms, 'see_agents')
  where m.role <> 'admin' and not ('see_agents' = any(m.perms))
    and m.title_id in (select id from public.job_titles where name in ('Head of Sales', 'Head of Department'));

notify pgrst, 'reload schema';
