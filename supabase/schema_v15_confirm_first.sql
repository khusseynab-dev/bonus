-- Hive v15: a sign-up shows in Members (pending approval) only AFTER the person confirms their email.
-- Before: the pending request (and the link to their employee record) was made at sign-up,
-- so an admin could approve someone who never proved they own that mailbox.

begin;

create or replace function public.hive_handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare emp int;
begin
  if new.email_confirmed_at is null then
    return new;                                   -- wait for the email confirmation
  end if;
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

drop trigger if exists hive_on_auth_user_created on auth.users;
create trigger hive_on_auth_user_created
  after insert on auth.users
  for each row execute function public.hive_handle_new_user();

drop trigger if exists hive_on_auth_user_confirmed on auth.users;
create trigger hive_on_auth_user_confirmed
  after update on auth.users
  for each row when (old.email_confirmed_at is null and new.email_confirmed_at is not null)
  execute function public.hive_handle_new_user();

-- Remove waiting requests from people who have not confirmed yet
-- (they come back by themselves when the person confirms)
delete from public.members m
 using auth.users u
 where u.id = m.id and m.status = 'pending' and u.email_confirmed_at is null;

commit;
notify pgrst, 'reload schema';
