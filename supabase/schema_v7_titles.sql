-- Hive schema v7: job titles (what people see) separate from role (what people can do).
-- Safe to run more than once. Contains no names of people.

create table if not exists public.job_titles (
  id serial primary key,
  name text not null unique,
  sort integer not null default 0,
  active boolean not null default true
);
alter table public.job_titles enable row level security;
drop policy if exists "read lists" on public.job_titles;
drop policy if exists "admin writes lists" on public.job_titles;
create policy "read lists" on public.job_titles for select to authenticated using (public.is_active_member());
create policy "admin writes lists" on public.job_titles for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.job_titles from anon;
grant select, insert, update, delete on public.job_titles to authenticated;
grant usage, select on sequence public.job_titles_id_seq to authenticated;
grant all on public.job_titles to service_role;

insert into public.job_titles (name, sort) values
  ('Chief Operational Director', 10), ('Head of Department', 20), ('Head of Sales', 30), ('Lead of Sales', 40),
  ('Head of Affiliate', 50), ('Team Lead', 60), ('Group Lead', 70), ('Sales Manager', 80), ('Affiliate Manager', 90)
on conflict (name) do nothing;

alter table public.members add column if not exists title_id integer references public.job_titles(id) on delete set null;

-- Only an admin can change someone's job title (for now)
create or replace function public.hive_title_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.title_id is distinct from old.title_id and auth.uid() is not null and not public.is_admin() then
    raise exception 'Only an admin can change job titles';
  end if;
  return new;
end $$;
drop trigger if exists hive_title_guard on public.members;
create trigger hive_title_guard before update on public.members
  for each row execute function public.hive_title_guard();

notify pgrst, 'reload schema';
