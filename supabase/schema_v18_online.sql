-- Hive v18: who has Hive open now ("Online now" / "Last seen").
-- While Hive is open in a visible tab, the app calls hive_ping() every 2 minutes.
-- Only admins and people with the "See who's online" switch (see_online) can read it.
-- Nothing about pages or clicks is stored: only the last time Hive was open.

begin;

create table if not exists public.member_presence (
  member_id uuid primary key references public.members(id) on delete cascade,
  last_seen timestamptz not null default now()
);
alter table public.member_presence enable row level security;   -- no policies: only the two functions below

create or replace function public.hive_ping() returns void
language sql security definer set search_path = '' as $$
  insert into public.member_presence (member_id, last_seen)
  select m.id, now() from public.members m where m.id = auth.uid() and m.status = 'active'
  on conflict (member_id) do update set last_seen = excluded.last_seen
$$;

create or replace function public.presence_list()
returns table (member_id uuid, last_seen timestamptz)
language sql stable security definer set search_path = '' as $$
  select p.member_id, p.last_seen
    from public.member_presence p join public.members m on m.id = p.member_id
   where public.has_perm('see_online')
     and (not coalesce(m.hidden, false) or m.id = auth.uid())
$$;

revoke all on function public.hive_ping() from public, anon;
revoke all on function public.presence_list() from public, anon;
grant execute on function public.hive_ping() to authenticated;
grant execute on function public.presence_list() to authenticated;

commit;
notify pgrst, 'reload schema';
