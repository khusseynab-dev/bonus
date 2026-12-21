-- Hive v17: app-wide settings (first one: the Christmas look: auto / on / off)
begin;

create table if not exists public.app_settings (
  key        text primary key,
  value      text not null,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);
alter table public.app_settings enable row level security;
grant select, insert, update on public.app_settings to authenticated;

drop policy if exists "settings read" on public.app_settings;
create policy "settings read" on public.app_settings for select to authenticated using (true);
drop policy if exists "settings write" on public.app_settings;
create policy "settings write" on public.app_settings for all to authenticated
  using (public.has_perm('settings')) with check (public.has_perm('settings'));

insert into public.app_settings (key, value) values ('christmas', 'auto') on conflict (key) do nothing;

commit;
notify pgrst, 'reload schema';
