-- Hive schema v6: hidden accounts + allowed email exceptions.
-- Safe to run more than once. Contains no email addresses: exceptions are added separately.
--
-- 1. allowed_emails: exact addresses allowed besides @mailbox366.com (nobody can read it from the app).
-- 2. members.hidden: a hidden member is invisible to everyone except itself
--    (members list, reports, onboardings, change history, tree history, group history).
-- 3. Only a hidden admin can hide or unhide an account.

-- ---------- 1. Email exceptions ----------
create table if not exists public.allowed_emails (
  email text primary key check (email = lower(email)),
  note text,
  added_at timestamptz not null default now()
);
alter table public.allowed_emails enable row level security;
revoke all on public.allowed_emails from anon, authenticated;

create or replace function public.is_allowed_email(email text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(lower(email) ~ '^[a-z0-9._%+-]+@mailbox366\.com$', false)
      or exists (select 1 from public.allowed_emails a where a.email = lower($1));
$$;

-- ---------- 2. Hidden members ----------
alter table public.members add column if not exists hidden boolean not null default false;

create or replace function public.is_hidden_member(uid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select hidden from public.members where id = uid), false)
$$;
grant execute on function public.is_hidden_member(uuid) to authenticated;

-- Restrictive policies are added on top of the existing ones: a row must pass both.
drop policy if exists "hidden members" on public.members;
create policy "hidden members" on public.members as restrictive for all to authenticated
  using (not hidden or id = auth.uid()) with check (not hidden or id = auth.uid());

drop policy if exists "hidden reports" on public.daily_reports;
create policy "hidden reports" on public.daily_reports as restrictive for select to authenticated
  using (member_id = auth.uid() or not public.is_hidden_member(member_id));

drop policy if exists "hidden onboardings" on public.onboardings;
create policy "hidden onboardings" on public.onboardings as restrictive for select to authenticated
  using (member_id is null or member_id = auth.uid() or not public.is_hidden_member(member_id));

drop policy if exists "hidden audit" on public.audit_log;
create policy "hidden audit" on public.audit_log as restrictive for select to authenticated
  using ((actor is null or actor = auth.uid() or not public.is_hidden_member(actor))
     and not (case when entity = 'member' and entity_id ~ '^[0-9a-f-]{36}$' and entity_id <> coalesce(auth.uid()::text, '')
                   then public.is_hidden_member(entity_id::uuid) else false end));

drop policy if exists "hidden tree history" on public.tree_changes;
create policy "hidden tree history" on public.tree_changes as restrictive for select to authenticated
  using (actor is null or actor = auth.uid() or not public.is_hidden_member(actor));

drop policy if exists "hidden group history" on public.member_group_history;
create policy "hidden group history" on public.member_group_history as restrictive for select to authenticated
  using (member_id = auth.uid() or not public.is_hidden_member(member_id));

-- ---------- 3. Only a hidden admin may change "hidden" ----------
create or replace function public.hive_hidden_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.hidden is distinct from old.hidden and auth.uid() is not null
     and not (public.is_admin() and public.is_hidden_member(auth.uid())) then
    raise exception 'Only a hidden admin can change this';
  end if;
  return new;
end $$;
drop trigger if exists hive_hidden_guard on public.members;
create trigger hive_hidden_guard before update on public.members
  for each row execute function public.hive_hidden_guard();

notify pgrst, 'reload schema';
