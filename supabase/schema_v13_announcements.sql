-- Hive schema v13: announcements (the bell).
-- People with the "Make announcements" switch (announce) send a message to everyone or to tagged people.
-- Each person sees only the announcements sent to them; the sender sees who has read them.
-- Safe to run more than once. Contains no names of people.

create table if not exists public.announcements (
  id          bigserial primary key,
  author      uuid not null default auth.uid() references public.members(id) on delete cascade,
  author_name text,
  title       text not null check (length(trim(title)) between 1 and 200),
  body        text not null default '' check (length(body) <= 5000),
  audience    text not null default 'people' check (audience in ('all', 'people')),
  important   boolean not null default false,
  created_at  timestamptz not null default now()
);
create table if not exists public.announcement_targets (
  announcement_id bigint not null references public.announcements(id) on delete cascade,
  member_id       uuid   not null references public.members(id) on delete cascade,
  primary key (announcement_id, member_id)
);
create table if not exists public.announcement_reads (
  announcement_id bigint not null references public.announcements(id) on delete cascade,
  member_id       uuid   not null default auth.uid() references public.members(id) on delete cascade,
  read_at         timestamptz not null default now(),
  primary key (announcement_id, member_id)
);
create index if not exists ann_targets_member_idx on public.announcement_targets (member_id);

alter table public.announcements enable row level security;
alter table public.announcement_targets enable row level security;
alter table public.announcement_reads enable row level security;
revoke all on public.announcements, public.announcement_targets, public.announcement_reads from anon;
grant select, insert, delete on public.announcements to authenticated;
grant select, insert, delete on public.announcement_targets to authenticated;
grant select, insert on public.announcement_reads to authenticated;
grant usage on sequence public.announcements_id_seq to authenticated;
grant all on public.announcements, public.announcement_targets, public.announcement_reads to service_role;

create or replace function public.is_announcement_author(p_id bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.announcements a where a.id = p_id and a.author = auth.uid())
$$;
create or replace function public.can_see_announcement(p_id bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_active_member() and exists (
    select 1 from public.announcements a where a.id = p_id and (
      a.author = auth.uid() or a.audience = 'all'
      or exists (select 1 from public.announcement_targets t where t.announcement_id = a.id and t.member_id = auth.uid())))
$$;
grant execute on function public.is_announcement_author(bigint), public.can_see_announcement(bigint) to authenticated;

drop policy if exists "ann read" on public.announcements;
drop policy if exists "ann send" on public.announcements;
drop policy if exists "ann delete" on public.announcements;
create policy "ann read" on public.announcements for select to authenticated
  using (author = auth.uid() or (public.is_active_member() and (audience = 'all'
         or exists (select 1 from public.announcement_targets t where t.announcement_id = announcements.id and t.member_id = auth.uid()))));
create policy "ann send" on public.announcements for insert to authenticated
  with check (author = auth.uid() and public.has_perm('announce') and public.is_active_member());
create policy "ann delete" on public.announcements for delete to authenticated
  using (author = auth.uid() or public.is_admin());

drop policy if exists "ann targets read" on public.announcement_targets;
drop policy if exists "ann targets add" on public.announcement_targets;
create policy "ann targets read" on public.announcement_targets for select to authenticated
  using (member_id = auth.uid() or public.is_announcement_author(announcement_id) or public.is_admin());
create policy "ann targets add" on public.announcement_targets for insert to authenticated
  with check (public.is_announcement_author(announcement_id));

drop policy if exists "ann reads read" on public.announcement_reads;
drop policy if exists "ann reads add" on public.announcement_reads;
create policy "ann reads read" on public.announcement_reads for select to authenticated
  using (member_id = auth.uid() or public.is_announcement_author(announcement_id) or public.is_admin());
create policy "ann reads add" on public.announcement_reads for insert to authenticated
  with check (member_id = auth.uid() and public.can_see_announcement(announcement_id));

-- The sender's name is stored with the message (the hidden account shows as "Hive")
create or replace function public.hive_ann_author()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.author := auth.uid();
  new.created_at := now();
  select case when m.hidden then 'Hive' else coalesce(e.name_en, m.full_name, m.email) end into new.author_name
    from public.members m left join public.employees e on e.id = m.employee_id where m.id = new.author;
  return new;
end $$;
drop trigger if exists hive_ann_author on public.announcements;
create trigger hive_ann_author before insert on public.announcements for each row execute function public.hive_ann_author();

-- People a sender can tag (only for people with the switch): active, not hidden
create or replace function public.announce_people()
returns table (id uuid, name text, group_id int, department_id int, role text)
language sql stable security definer set search_path = '' as $$
  select m.id, coalesce(e.name_en, m.full_name, m.email), m.group_id, m.department_id, m.role
    from public.members m left join public.employees e on e.id = m.employee_id
   where public.has_perm('announce') and m.status = 'active' and not coalesce(m.hidden, false)
   order by 2
$$;
grant execute on function public.announce_people() to authenticated;

-- Who received / read one of my announcements
create or replace function public.announcement_readers(p_id bigint)
returns table (member_id uuid, name text, read_at timestamptz)
language sql stable security definer set search_path = '' as $$
  with a as (select * from public.announcements where id = p_id and (author = auth.uid() or public.is_admin())),
  rec as (
    select m.id from public.members m, a
     where m.status = 'active' and not coalesce(m.hidden, false) and m.id <> a.author
       and (a.audience = 'all' or exists (select 1 from public.announcement_targets t where t.announcement_id = a.id and t.member_id = m.id)))
  select rec.id, coalesce(e.name_en, m.full_name, m.email), r.read_at
    from rec join public.members m on m.id = rec.id left join public.employees e on e.id = m.employee_id
    left join public.announcement_reads r on r.announcement_id = p_id and r.member_id = rec.id
   order by r.read_at nulls last, 2
$$;
grant execute on function public.announcement_readers(bigint) to authenticated;

notify pgrst, 'reload schema';
