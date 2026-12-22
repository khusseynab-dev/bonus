-- Hive v20: personal monthly target per person.
-- Empty = the region's monthly minimum (Settings → Regions & minimums), as before.
-- Only admins and people with "Manage members" can change it.

begin;

alter table public.members add column if not exists monthly_target int
  check (monthly_target is null or monthly_target between 0 and 10000);

create or replace function public.hive_members_target_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and not public.is_admin()
     and new.monthly_target is distinct from old.monthly_target
     and not public.has_perm('manage_members') then
    raise exception 'Only an admin or member manager can change the personal target';
  end if;
  return new;
end $$;
drop trigger if exists hive_members_target_guard on public.members;
create trigger hive_members_target_guard before update on public.members
  for each row execute function public.hive_members_target_guard();

commit;
notify pgrst, 'reload schema';
