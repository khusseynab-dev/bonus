-- =====================================================================
-- The Hive: database setup for Supabase
-- Run this once in your Supabase project: SQL Editor -> New query ->
-- paste this whole file -> Run.
--
-- What it does:
--   1. Blocks any account whose email is not exactly ...@mailbox366.com.
--      This runs inside the database, so it cannot be bypassed from the
--      browser (sign-up, email change, admin invite: all are checked).
--   2. Creates a "profiles" table holding each employee's name.
--   3. Locks the table down so each employee can only see and edit
--      their own profile.
-- Safe to run more than once.
-- =====================================================================

-- ---------- 1. Email domain rule ----------------------------------------

create or replace function public.is_allowed_email(email text)
returns boolean
language sql
immutable
as $$
  -- one "@", a normal local part, and the domain must be exactly mailbox366.com
  select coalesce(lower(email) ~ '^[a-z0-9._%+-]+@mailbox366\.com$', false);
$$;

create or replace function public.enforce_company_email()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_allowed_email(new.email) then
    raise exception 'Only @mailbox366.com email addresses can have an account'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

drop trigger if exists enforce_company_email_on_insert on auth.users;
create trigger enforce_company_email_on_insert
  before insert on auth.users
  for each row execute function public.enforce_company_email();

drop trigger if exists enforce_company_email_on_update on auth.users;
create trigger enforce_company_email_on_update
  before update of email on auth.users
  for each row
  when (new.email is distinct from old.email)
  execute function public.enforce_company_email();

-- ---------- 2. Profiles table ------------------------------------------

create table if not exists public.profiles (
  id         uuid primary key references auth.users (id) on delete cascade,
  email      text not null,
  full_name  text not null default '',
  created_at timestamptz not null default now()
);

-- Create a profile automatically whenever a new account is created.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (
    new.id,
    lower(new.email),
    left(trim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), 100)
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- 3. Security: each employee sees only their own row ----------

alter table public.profiles enable row level security;

drop policy if exists "Read own profile" on public.profiles;
create policy "Read own profile" on public.profiles
  for select to authenticated
  using ((select auth.uid()) = id);

drop policy if exists "Update own profile" on public.profiles;
create policy "Update own profile" on public.profiles
  for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- Employees may change their name, but not their email or id.
revoke all    on public.profiles from anon, authenticated;
grant  select on public.profiles to authenticated;
grant  update (full_name) on public.profiles to authenticated;
