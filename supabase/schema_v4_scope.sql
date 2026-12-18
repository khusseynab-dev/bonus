-- The Hive · v4: "Sales team only / Whole department" switch.
-- Run once in the Supabase SQL Editor. Safe to run again.
-- Names are added from the app (Settings → Sales scope), never stored in this public file.

create table if not exists public.scope_names (
  name text primary key,                     -- manager name as shown in the Hive
  in_sales boolean not null default true,    -- counts in "Sales team only"
  sales_until date,                          -- optional: counts as Sales only up to this day (e.g. moved department)
  note text
);
alter table public.scope_names enable row level security;
drop policy if exists "read lists" on public.scope_names;
drop policy if exists "admin writes lists" on public.scope_names;
create policy "read lists" on public.scope_names for select to authenticated using (public.is_active_member());
create policy "admin writes lists" on public.scope_names for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.scope_names from anon;
grant select, insert, update, delete on public.scope_names to authenticated;
grant all on public.scope_names to service_role;

-- Countries that only count in "Whole department" (e.g. Ethiopia)
alter table public.countries add column if not exists whole_dept_only boolean not null default false;
update public.countries set whole_dept_only = true where name = 'Ethiopia';
