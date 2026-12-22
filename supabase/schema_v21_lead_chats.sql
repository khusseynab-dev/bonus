-- Hive v21: Lead chats (agent chats through the company Telegram bot) — database part.
-- A separate add-on: everything lives in its own lc_* tables and functions.
-- To remove it completely later: drop the lc_* tables and lc_* functions (see the end of this file).
--
-- Access levels (inside Lead chats only):
--   control    – sees and controls everything (admins always have it)
--   see_all    – reads every chat and the dashboard, read-only
--   group_lead – sees the chats of the groups they lead, comments, takes over,
--                gives chats to people in their own group, gets delay alerts
--   manager    – sees and talks to their own leads only
--   (no row)   – Lead chats does not appear at all
-- Leads never see real names: each person chooses a unique, permanent chat name.

begin;

create extension if not exists pgcrypto;

-- ---------- Tables ----------
create table if not exists public.lc_people (
  id uuid primary key default gen_random_uuid(),
  member_id uuid unique references public.members(id) on delete set null,
  level text check (level in ('control','see_all','group_lead','manager')),   -- null = no access (the chat name stays reserved)
  receives boolean not null default false,           -- gets new leads in turn
  chat_name text,                                    -- what leads see; unique and permanent
  ref_code text not null unique default substr(md5(gen_random_uuid()::text), 1, 8),   -- personal link t.me/<bot>?start=<ref_code>
  link_token text not null unique default md5(gen_random_uuid()::text),               -- links the person's own Telegram for nudges
  tg_chat_id bigint,                                 -- person's own Telegram (nudges only)
  last_given_at timestamptz,                         -- for equal turns
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (chat_name is null or char_length(btrim(chat_name)) between 2 and 24)
);
create unique index if not exists lc_people_name_uq on public.lc_people (lower(regexp_replace(chat_name, '\s+', '', 'g'))) where chat_name is not null;

create table if not exists public.lc_settings (
  id int primary key default 1 check (id = 1),
  cfg jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
insert into public.lc_settings (id, cfg) values (1, jsonb_build_object(
  'start_from', '09:00',              -- the day starts when Hive is first opened between these two times
  'start_by',   '12:00',              -- not opened by then: the day starts here anyway (late)
  'end',        '18:00',              -- the count stops here (Moscow time)
  'days',       jsonb_build_array(1,2,3,4,5,6,7),   -- working days, 1 = Monday
  'alert_min',  15,                   -- unanswered alert after this many working minutes
  'welcome',    'Hello 👋 Welcome! Please write your question and our manager will answer you shortly.',
  'away',       'Thank you for your message 🙏 {name} will answer you during working hours.',
  'quick',      jsonb_build_array()
)) on conflict (id) do nothing;

create table if not exists public.lc_leads (
  id uuid primary key default gen_random_uuid(),
  tg_user_id bigint not null unique,
  tg_chat_id bigint not null,
  tg_username text,
  first_name text,
  last_name text,
  lang text,
  source text,                                        -- start parameter (banner / personal link code)
  personal boolean not null default false,            -- came through a person's own link
  assigned_to uuid references public.members(id) on delete set null,
  step text not null default 'new' check (step in ('new','contacted','interested','registered','first_deposit','lost')),
  player_id text,
  note text,
  unread int not null default 0,                      -- unread messages for the assigned person
  waiting_since timestamptz,                          -- first unanswered message from the lead
  alerted_at timestamptz,                             -- unanswered alert sent for this wait
  first_reply_secs int,                               -- working seconds until the first answer
  away_sent_at timestamptz,
  flag text check (flag in ('flag','good')),
  created_at timestamptz not null default now(),
  last_msg_at timestamptz not null default now(),
  last_in_at timestamptz,
  last_out_at timestamptz,
  last_preview text,                                  -- start of the last message, for the chat list
  last_dir text
);
alter table public.lc_leads add column if not exists last_preview text;
alter table public.lc_leads add column if not exists last_dir text;
create index if not exists lc_leads_assigned_idx on public.lc_leads (assigned_to, last_msg_at desc);
create index if not exists lc_leads_waiting_idx on public.lc_leads (waiting_since) where waiting_since is not null;

create table if not exists public.lc_messages (
  id bigint generated always as identity primary key,
  lead_id uuid not null references public.lc_leads(id) on delete cascade,
  dir text not null check (dir in ('in','out','note','sys')),   -- note = internal comment, never sent to the lead
  author uuid references public.members(id) on delete set null,
  kind text not null default 'text' check (kind in ('text','photo','voice','audio','video','document','sticker','other')),
  body text,
  media_path text,                                    -- storage path in the lc-media bucket
  media_name text,
  media_mime text,
  tg_message_id bigint,
  reply_secs int,                                     -- working seconds since the lead's waiting message
  created_at timestamptz not null default now()
);
create index if not exists lc_messages_lead_idx on public.lc_messages (lead_id, id);

create table if not exists public.lc_alerts (
  id bigint generated always as identity primary key,
  member_id uuid not null references public.members(id) on delete cascade,
  kind text not null check (kind in ('reply','new_lead','comment','unanswered','given')),
  lead_id uuid references public.lc_leads(id) on delete cascade,
  body text not null,
  nudged boolean not null default false,              -- Telegram nudge handled
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists lc_alerts_member_idx on public.lc_alerts (member_id, id desc);
create index if not exists lc_alerts_nudge_idx on public.lc_alerts (id) where not nudged;

create table if not exists public.lc_workday (           -- first time Hive was opened each day (Moscow)
  member_id uuid not null references public.members(id) on delete cascade,
  day date not null,
  first_open timestamptz not null,
  primary key (member_id, day)
);

create table if not exists public.lc_events (             -- history of every change
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor uuid references public.members(id) on delete set null,
  action text not null,
  lead_id uuid references public.lc_leads(id) on delete set null,
  member_id uuid references public.members(id) on delete set null,
  details jsonb
);
create index if not exists lc_events_at_idx on public.lc_events (at desc);

alter table public.lc_people   enable row level security;
alter table public.lc_settings enable row level security;
alter table public.lc_leads    enable row level security;
alter table public.lc_messages enable row level security;
alter table public.lc_alerts   enable row level security;
alter table public.lc_workday  enable row level security;   -- no policies: functions only
alter table public.lc_events   enable row level security;

-- ---------- Access helpers ----------
create or replace function public.lc_level() returns text
language sql stable security definer set search_path = '' as $$
  select case when public.is_admin() then 'control'
              else (select p.level from public.lc_people p join public.members m on m.id = p.member_id
                     where p.member_id = auth.uid() and m.status = 'active') end
$$;

create or replace function public.lc_team_arr() returns uuid[]       -- members of groups I lead (and me)
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(m.id), '{}') from public.members m
   where m.id = auth.uid() or m.group_id in (select g.id from public.groups g where g.lead_member_id = auth.uid())
$$;

create or replace function public.lc_sees_member(p_member uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select case public.lc_level()
           when 'control' then true
           when 'see_all' then true
           when 'group_lead' then p_member = any(public.lc_team_arr())
           when 'manager' then p_member = auth.uid()
           else false end
$$;

create or replace function public.lc_sees_lead(p_lead uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.lc_leads l where l.id = p_lead
                   and (case when l.assigned_to is null then public.lc_level() in ('control','see_all')
                             else public.lc_sees_member(l.assigned_to) end))
$$;

-- may step in (comment, step, take over, give) on a lead
create or replace function public.lc_manages_lead(p_lead uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.lc_leads l where l.id = p_lead
                   and (public.lc_level() = 'control'
                        or (public.lc_level() = 'group_lead' and l.assigned_to = any(public.lc_team_arr()))))
$$;

-- ---------- Working time (Moscow) ----------
create or replace function public.lc_cfg() returns jsonb
language sql stable security definer set search_path = '' as $$ select cfg from public.lc_settings where id = 1 $$;

-- working seconds of one person between two moments
create or replace function public.lc_work_secs(p_member uuid, p_from timestamptz, p_to timestamptz) returns int
language plpgsql stable security definer set search_path = '' as $$
declare
  c jsonb := public.lc_cfg();
  tz text := 'Europe/Moscow';
  f timestamp := p_from at time zone tz;
  t timestamp := p_to at time zone tz;
  d date;
  fo timestamp; s timestamp; e timestamp;
  total numeric := 0;
begin
  if p_from is null or p_to is null or p_to <= p_from then return 0; end if;
  d := f::date;
  while d <= t::date loop
    if (c->'days') @> to_jsonb(extract(isodow from d)::int) then
      select w.first_open at time zone tz into fo from public.lc_workday w where w.member_id = p_member and w.day = d;
      s := case when fo is null then d + (c->>'start_by')::time
                else least(greatest(fo, d + (c->>'start_from')::time), d + (c->>'start_by')::time) end;
      e := d + (c->>'end')::time;
      if least(e, t) > greatest(s, f) then
        total := total + extract(epoch from least(e, t) - greatest(s, f));
      end if;
    end if;
    d := d + 1;
  end loop;
  return total::int;
end $$;

-- is this person inside working time right now?
create or replace function public.lc_in_work(p_member uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.lc_work_secs(p_member, now() - interval '1 minute', now()) > 0
$$;

-- hive_ping (v18) also records the first time Hive is opened each day, for Lead chats people
create or replace function public.hive_ping() returns void
language sql security definer set search_path = '' as $$
  insert into public.member_presence (member_id, last_seen)
  select m.id, now() from public.members m where m.id = auth.uid() and m.status = 'active'
  on conflict (member_id) do update set last_seen = excluded.last_seen;
  insert into public.lc_workday (member_id, day, first_open)
  select p.member_id, (now() at time zone 'Europe/Moscow')::date, now()
    from public.lc_people p join public.members m on m.id = p.member_id
   where p.member_id = auth.uid() and m.status = 'active'
  on conflict do nothing;
$$;

-- ---------- Policies ----------
drop policy if exists "lc people read" on public.lc_people;
create policy "lc people read" on public.lc_people for select to authenticated
  using (member_id = (select auth.uid()) or (select public.lc_level()) in ('control','see_all','group_lead'));

drop policy if exists "lc settings read" on public.lc_settings;
create policy "lc settings read" on public.lc_settings for select to authenticated
  using ((select public.lc_level()) is not null);

drop policy if exists "lc leads read" on public.lc_leads;
create policy "lc leads read" on public.lc_leads for select to authenticated
  using (case (select public.lc_level())
           when 'control' then true
           when 'see_all' then true
           when 'group_lead' then assigned_to = any((select public.lc_team_arr())::uuid[])
           when 'manager' then assigned_to = (select auth.uid())
           else false end);

drop policy if exists "lc messages read" on public.lc_messages;
create policy "lc messages read" on public.lc_messages for select to authenticated
  using (lead_id in (select l.id from public.lc_leads l));      -- lc_leads RLS applies here

drop policy if exists "lc alerts read" on public.lc_alerts;
create policy "lc alerts read" on public.lc_alerts for select to authenticated
  using (member_id = (select auth.uid()));

drop policy if exists "lc events read" on public.lc_events;
create policy "lc events read" on public.lc_events for select to authenticated
  using ((select public.lc_level()) = 'control');

-- No insert/update/delete policies: every change goes through the functions below.

-- ---------- Internal helpers ----------
create or replace function public.lc_name_of(p_member uuid) returns text
language sql stable security definer set search_path = '' as $$
  select chat_name from public.lc_people where member_id = p_member
$$;

create or replace function public.lc_preview(p_kind text, p_body text, p_name text) returns text
language sql immutable set search_path = '' as $$
  select left(case p_kind when 'text' then coalesce(p_body, '') when 'photo' then '🖼 Photo' when 'voice' then '🎤 Voice message'
    when 'audio' then '🎵 Audio' when 'video' then '🎥 Video' when 'document' then '📄 ' || coalesce(p_name, 'File')
    when 'sticker' then coalesce(p_body, '🙂') else 'Message' end
    || case when p_kind <> 'text' and coalesce(p_body, '') <> '' and p_kind <> 'sticker' then ' · ' || p_body else '' end, 120)
$$;

create or replace function public.lc_alert(p_member uuid, p_kind text, p_lead uuid, p_body text) returns void
language sql security definer set search_path = '' as $$
  insert into public.lc_alerts (member_id, kind, lead_id, body)
  select p_member, p_kind, p_lead, p_body where p_member is not null
$$;

create or replace function public.lc_log(p_action text, p_lead uuid, p_member uuid, p_details jsonb) returns void
language sql security definer set search_path = '' as $$
  insert into public.lc_events (actor, action, lead_id, member_id, details) values (auth.uid(), p_action, p_lead, p_member, p_details)
$$;

create or replace function public.lc_lead_label(p_lead uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(btrim(concat_ws(' ', first_name, left(last_name, 1) || case when last_name is not null and last_name <> '' then '.' end)), ''),
                  '@' || tg_username, 'Lead') from public.lc_leads where id = p_lead
$$;

-- next person in turn (equal turns among everyone switched on, online or not)
create or replace function public.lc_next_receiver() returns uuid
language plpgsql security definer set search_path = '' as $$
declare r uuid;
begin
  select p.member_id into r from public.lc_people p join public.members m on m.id = p.member_id
   where p.receives and p.level is not null and m.status = 'active' and p.chat_name is not null
   order by p.last_given_at nulls first, p.created_at
   limit 1 for update of p skip locked;
  if r is not null then update public.lc_people set last_given_at = now() where member_id = r; end if;
  return r;
end $$;

-- ---------- Called by the bot (server function, service role only) ----------
-- Stores a message from Telegram. Creates and gives out the lead on first contact.
-- Returns what the bot should do next.
create or replace function public.lc_inbound(
  p_tg_user bigint, p_tg_chat bigint, p_username text, p_first text, p_last text, p_lang text,
  p_start text, p_kind text, p_body text, p_media_path text, p_media_name text, p_media_mime text, p_tg_msg bigint)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  l public.lc_leads; p public.lc_people; who uuid; is_new boolean := false; c jsonb := public.lc_cfg();
  away text; label text; mid bigint;
begin
  -- an employee linking their own Telegram for nudges: /start hive_<token>
  if p_start like 'hive\_%' then
    update public.lc_people set tg_chat_id = p_tg_chat, updated_at = now() where link_token = substr(p_start, 6) returning * into p;
    return jsonb_build_object('linked', p.id is not null, 'name', p.chat_name);
  end if;
  if exists (select 1 from public.lc_people where tg_chat_id = p_tg_chat) and not exists (select 1 from public.lc_leads where tg_user_id = p_tg_user) then
    return jsonb_build_object('staff', true);       -- employees' own Telegram is for nudges only
  end if;

  select * into l from public.lc_leads where tg_user_id = p_tg_user for update;
  if l.id is null then
    is_new := true;
    select pp.* into p from public.lc_people pp join public.members m on m.id = pp.member_id
      where p_start is not null and pp.ref_code = p_start and pp.level is not null and pp.receives and m.status = 'active' and pp.chat_name is not null;
    who := coalesce(p.member_id, public.lc_next_receiver());
    insert into public.lc_leads (tg_user_id, tg_chat_id, tg_username, first_name, last_name, lang, source, personal, assigned_to)
    values (p_tg_user, p_tg_chat, p_username, p_first, p_last, p_lang, p_start, p.member_id is not null, who)
    returning * into l;
    insert into public.lc_events (action, lead_id, member_id, details)
      values ('new_lead', l.id, who, jsonb_build_object('source', p_start, 'personal', p.member_id is not null));
    insert into public.lc_messages (lead_id, dir, body) values (l.id, 'sys',
      'Lead pressed Start' || case when p_start is not null then ' · link ' || p_start else '' end
      || ' → given to ' || coalesce(public.lc_name_of(who), 'nobody yet (no one receives leads)'));
    perform public.lc_alert(who, 'new_lead', l.id, 'New lead ' || public.lc_lead_label(l.id) || ' given to you');
  else
    update public.lc_leads set tg_chat_id = p_tg_chat, tg_username = coalesce(p_username, tg_username),
           first_name = coalesce(p_first, first_name), last_name = coalesce(p_last, last_name)
     where id = l.id;
    if l.assigned_to is null then
      who := public.lc_next_receiver();
      if who is not null then
        update public.lc_leads set assigned_to = who where id = l.id;
        insert into public.lc_events (action, lead_id, member_id) values ('given_out', l.id, who);
        perform public.lc_alert(who, 'new_lead', l.id, 'New lead ' || public.lc_lead_label(l.id) || ' given to you');
        l.assigned_to := who;
      end if;
    end if;
  end if;

  -- the /start command itself is not a message
  if p_body is not null and p_body ~ '^/start' and p_media_path is null then
    return jsonb_build_object('lead_id', l.id, 'new', is_new, 'assigned_to', l.assigned_to, 'welcome', c->>'welcome');
  end if;

  insert into public.lc_messages (lead_id, dir, kind, body, media_path, media_name, media_mime, tg_message_id)
  values (l.id, 'in', coalesce(p_kind, 'text'), p_body, p_media_path, p_media_name, p_media_mime, p_tg_msg)
  returning id into mid;
  update public.lc_leads set unread = unread + 1, last_msg_at = now(), last_in_at = now(),
         waiting_since = coalesce(waiting_since, now()), last_dir = 'in',
         last_preview = public.lc_preview(coalesce(p_kind, 'text'), p_body, p_media_name)
   where id = l.id returning * into l;

  label := public.lc_lead_label(l.id);
  if not is_new then
    perform public.lc_alert(l.assigned_to, 'reply', l.id, label || ' replied: ' || left(l.last_preview, 80));
  end if;

  -- outside the person's working time: one automatic answer per 12 hours
  if l.assigned_to is not null and not public.lc_in_work(l.assigned_to)
     and (l.away_sent_at is null or l.away_sent_at < now() - interval '12 hours') then
    away := replace(c->>'away', '{name}', coalesce(public.lc_name_of(l.assigned_to), 'Our manager'));
    update public.lc_leads set away_sent_at = now() where id = l.id;
  end if;

  return jsonb_build_object('lead_id', l.id, 'message_id', mid, 'new', is_new, 'assigned_to', l.assigned_to, 'away', away,
    'welcome', case when is_new then c->>'welcome' end);
end $$;

-- may this person send to this lead? (server function checks with the person's own login)
create or replace function public.lc_can_reply(p_lead uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('tg_chat_id', l.tg_chat_id, 'name', public.lc_name_of(auth.uid()))
    from public.lc_leads l
   where l.id = p_lead and l.assigned_to = auth.uid() and public.lc_level() is not null
     and public.lc_name_of(auth.uid()) is not null
$$;

-- stores a message the server function has sent to Telegram (service role only)
create or replace function public.lc_store_out(p_lead uuid, p_author uuid, p_kind text, p_body text,
  p_media_path text, p_media_name text, p_media_mime text, p_tg_msg bigint) returns bigint
language plpgsql security definer set search_path = '' as $$
declare l public.lc_leads; secs int; mid bigint;
begin
  select * into l from public.lc_leads where id = p_lead for update;
  if l.waiting_since is not null and p_author is not null then
    secs := public.lc_work_secs(p_author, l.waiting_since, now());
  end if;
  insert into public.lc_messages (lead_id, dir, author, kind, body, media_path, media_name, media_mime, tg_message_id, reply_secs)
  values (p_lead, 'out', p_author, coalesce(p_kind, 'text'), p_body, p_media_path, p_media_name, p_media_mime, p_tg_msg, secs)
  returning id into mid;
  update public.lc_leads set last_msg_at = now(), last_out_at = now(), last_dir = 'out',
         last_preview = public.lc_preview(coalesce(p_kind, 'text'), p_body, p_media_name),
         waiting_since = case when p_author is not null then null else waiting_since end,
         alerted_at = case when p_author is not null then null else alerted_at end,
         unread = case when p_author is not null then 0 else unread end,
         first_reply_secs = case when p_author is not null and first_reply_secs is null and secs is not null then secs else first_reply_secs end,
         step = case when p_author is not null and step = 'new' then 'contacted' else step end
   where id = p_lead;
  return mid;
end $$;

-- ---------- Called from Hive ----------
-- my own Lead chats profile (null when I have no access)
create or replace function public.lc_me() returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when public.lc_level() is null then null else jsonb_build_object(
    'level', public.lc_level(),
    'chat_name', p.chat_name, 'receives', coalesce(p.receives, false), 'ref_code', p.ref_code,
    'link_token', p.link_token, 'tg_linked', p.tg_chat_id is not null,
    'cfg', public.lc_cfg()) end
    from (select 1) x left join public.lc_people p on p.member_id = auth.uid()
$$;

-- choose my chat name (once). Control people can rename anyone with lc_set_person.
create or replace function public.lc_set_chat_name(p_name text) returns void
language plpgsql security definer set search_path = '' as $$
declare n text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
begin
  if public.lc_level() is null then raise exception 'No access to Lead chats' using errcode = '42501'; end if;
  if char_length(n) < 2 or char_length(n) > 24 then raise exception 'The name must be 2 to 24 characters'; end if;
  if exists (select 1 from public.lc_people where lower(regexp_replace(chat_name, '\s+', '', 'g')) = lower(regexp_replace(n, '\s+', '', 'g'))) then
    raise exception 'This name is already taken. Please choose another.';
  end if;
  insert into public.lc_people (member_id, level, chat_name)
  values (auth.uid(), case when public.is_admin() then 'control' else 'manager' end, n)
  on conflict (member_id) do update set chat_name = excluded.chat_name, updated_at = now()
    where public.lc_people.chat_name is null;
  if not found then raise exception 'Your chat name is already set and cannot be changed'; end if;
  perform public.lc_log('chat_name', null, auth.uid(), jsonb_build_object('name', n));
end $$;

-- control: give access / change level / switch leads on-off / rename. p_level null = remove access.
create or replace function public.lc_set_person(p_member uuid, p_level text, p_receives boolean, p_chat_name text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare old public.lc_people; n text := nullif(btrim(regexp_replace(coalesce(p_chat_name, ''), '\s+', ' ', 'g')), '');
begin
  if public.lc_level() is distinct from 'control' then raise exception 'Only Lead chats control can do this' using errcode = '42501'; end if;
  select * into old from public.lc_people where member_id = p_member;
  if p_level is null then
    -- the row stays so the chat name stays reserved; access is removed
    update public.lc_people set level = null, receives = false, updated_at = now() where member_id = p_member;
    perform public.lc_log('access_removed', null, p_member, jsonb_build_object('level', old.level));
    return;
  end if;
  if p_level not in ('control','see_all','group_lead','manager') then raise exception 'Unknown level'; end if;
  if n is not null and exists (select 1 from public.lc_people where lower(regexp_replace(chat_name, '\s+', '', 'g')) = lower(regexp_replace(n, '\s+', '', 'g'))
                                  and member_id is distinct from p_member) then
    raise exception 'This name is already taken. Please choose another.';
  end if;
  insert into public.lc_people (member_id, level, receives, chat_name) values (p_member, p_level, coalesce(p_receives, false), n)
  on conflict (member_id) do update set level = excluded.level, receives = excluded.receives,
     chat_name = coalesce(excluded.chat_name, public.lc_people.chat_name), updated_at = now();
  perform public.lc_log('person', null, p_member, jsonb_build_object(
    'level', p_level, 'old_level', old.level, 'receives', coalesce(p_receives, false), 'old_receives', old.receives,
    'name', n, 'old_name', old.chat_name));
end $$;

create or replace function public.lc_save_settings(p_cfg jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if public.lc_level() is distinct from 'control' then raise exception 'Only Lead chats control can do this' using errcode = '42501'; end if;
  update public.lc_settings set cfg = cfg || p_cfg, updated_at = now(), updated_by = auth.uid() where id = 1;
  perform public.lc_log('settings', null, null, p_cfg);
end $$;

create or replace function public.lc_set_step(p_lead uuid, p_step text) returns void
language plpgsql security definer set search_path = '' as $$
declare old text;
begin
  select step into old from public.lc_leads where id = p_lead
     and (assigned_to = auth.uid() or public.lc_manages_lead(p_lead)) and public.lc_level() in ('control','group_lead','manager');
  if old is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  update public.lc_leads set step = p_step where id = p_lead;
  perform public.lc_log('step', p_lead, null, jsonb_build_object('from', old, 'to', p_step));
end $$;

create or replace function public.lc_update_lead(p_lead uuid, p_player_id text, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.lc_leads where id = p_lead and (assigned_to = auth.uid() or public.lc_manages_lead(p_lead))
                 and public.lc_level() in ('control','group_lead','manager')) then
    raise exception 'Not allowed' using errcode = '42501'; end if;
  update public.lc_leads set player_id = nullif(btrim(p_player_id), ''), note = nullif(btrim(p_note), '') where id = p_lead;
end $$;

create or replace function public.lc_set_flag(p_lead uuid, p_flag text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.lc_manages_lead(p_lead) then raise exception 'Not allowed' using errcode = '42501'; end if;
  update public.lc_leads set flag = p_flag where id = p_lead;
  perform public.lc_log('flag', p_lead, null, jsonb_build_object('flag', p_flag));
end $$;

-- give a lead to someone (control: anyone in Lead chats; group lead: people in their own group). p_to = me → take over.
create or replace function public.lc_give(p_lead uuid, p_to uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare old uuid;
begin
  if not public.lc_manages_lead(p_lead) and not (public.lc_level() = 'control') then raise exception 'Not allowed' using errcode = '42501'; end if;
  if public.lc_level() = 'group_lead' and not (p_to = any(public.lc_team_arr())) then
    raise exception 'You can only give chats to people in your own group' using errcode = '42501'; end if;
  if not exists (select 1 from public.lc_people p join public.members m on m.id = p.member_id
                  where p.member_id = p_to and p.level is not null and m.status = 'active' and p.chat_name is not null) then
    raise exception 'This person has no Lead chats access or no chat name yet'; end if;
  select assigned_to into old from public.lc_leads where id = p_lead for update;
  update public.lc_leads set assigned_to = p_to, unread = 0, alerted_at = null where id = p_lead;
  insert into public.lc_messages (lead_id, dir, author, body) values (p_lead, 'sys', auth.uid(),
    'Chat given from ' || coalesce(public.lc_name_of(old), 'nobody') || ' to ' || public.lc_name_of(p_to));
  if p_to <> auth.uid() then
    perform public.lc_alert(p_to, 'given', p_lead, 'Chat ' || public.lc_lead_label(p_lead) || ' was given to you');
  end if;
  perform public.lc_log(case when p_to = auth.uid() then 'take_over' else 'give' end, p_lead, p_to, jsonb_build_object('from', old));
end $$;

-- internal comment (never sent to the lead)
create or replace function public.lc_add_note(p_lead uuid, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
declare a uuid;
begin
  if not (public.lc_manages_lead(p_lead) or exists (select 1 from public.lc_leads where id = p_lead and assigned_to = auth.uid())) then
    raise exception 'Not allowed' using errcode = '42501'; end if;
  if coalesce(btrim(p_body), '') = '' then return; end if;
  insert into public.lc_messages (lead_id, dir, author, body) values (p_lead, 'note', auth.uid(), btrim(p_body));
  select assigned_to into a from public.lc_leads where id = p_lead;
  if a is distinct from auth.uid() then
    perform public.lc_alert(a, 'comment', p_lead, coalesce(public.lc_name_of(auth.uid()), 'Your lead') || ' left an internal comment on ' || public.lc_lead_label(p_lead));
  end if;
end $$;

create or replace function public.lc_mark_read(p_lead uuid) returns void
language sql security definer set search_path = '' as $$
  update public.lc_leads set unread = 0 where id = p_lead and assigned_to = auth.uid();
  update public.lc_alerts set read_at = now() where member_id = auth.uid() and lead_id = p_lead and read_at is null;
$$;

create or replace function public.lc_alerts_read_all() returns void
language sql security definer set search_path = '' as $$
  update public.lc_alerts set read_at = now() where member_id = auth.uid() and read_at is null;
$$;

-- names behind chat names (control, see-all and group leads)
create or replace function public.lc_people_list() returns table (
  member_id uuid, level text, receives boolean, chat_name text, ref_code text, tg_linked boolean, last_given_at timestamptz,
  full_name text, email text, group_id int, given_today int, given_month int)
language sql stable security definer set search_path = '' as $$
  select p.member_id, p.level, p.receives, p.chat_name, p.ref_code, p.tg_chat_id is not null, p.last_given_at,
         coalesce(e.name_en, m.full_name), m.email, m.group_id,
         (select count(*) from public.lc_events v where v.member_id = p.member_id and v.action in ('new_lead','given_out')
             and v.at >= date_trunc('day', now() at time zone 'Europe/Moscow') at time zone 'Europe/Moscow')::int,
         (select count(*) from public.lc_events v where v.member_id = p.member_id and v.action in ('new_lead','given_out')
             and v.at >= date_trunc('month', now() at time zone 'Europe/Moscow') at time zone 'Europe/Moscow')::int
    from public.lc_people p join public.members m on m.id = p.member_id left join public.employees e on e.id = m.employee_id
   where p.level is not null and public.lc_level() in ('control','see_all','group_lead')
     and (public.lc_level() <> 'group_lead' or p.member_id = any(public.lc_team_arr()))
$$;

-- today's start time per person (control page: "started 10:47 · late")
create or replace function public.lc_workday_today() returns table (member_id uuid, first_open timestamptz, late boolean)
language sql stable security definer set search_path = '' as $$
  select w.member_id, w.first_open,
         (w.first_open at time zone 'Europe/Moscow')::time > (public.lc_cfg()->>'start_by')::time
    from public.lc_workday w
   where w.day = (now() at time zone 'Europe/Moscow')::date
     and public.lc_level() in ('control','see_all','group_lead')
     and (public.lc_level() <> 'group_lead' or w.member_id = any(public.lc_team_arr()))
$$;

-- ---------- Unanswered alerts (every minute) ----------
create or replace function public.lc_check_unanswered() returns int
language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0; lim int := coalesce((public.lc_cfg()->>'alert_min')::int, 15) * 60; txt text;
begin
  for r in select l.id, l.assigned_to, l.waiting_since from public.lc_leads l
            where l.waiting_since is not null and l.assigned_to is not null and l.alerted_at is null loop
    if public.lc_work_secs(r.assigned_to, r.waiting_since, now()) >= lim then
      txt := '⚠ ' || public.lc_lead_label(r.id) || ' waiting ' || (lim / 60) || '+ min · ' || coalesce(public.lc_name_of(r.assigned_to), '');
      insert into public.lc_alerts (member_id, kind, lead_id, body)
      select distinct x.mid, 'unanswered', r.id, txt from (
        select p.member_id mid from public.lc_people p where p.level = 'control' and p.member_id is not null
        union select m.id from public.members m where m.role = 'admin' and m.status = 'active'
        union select g.lead_member_id from public.groups g join public.members a on a.group_id = g.id
               join public.lc_people p on p.member_id = g.lead_member_id and p.level = 'group_lead'
              where a.id = r.assigned_to
      ) x where x.mid is not null and x.mid <> r.assigned_to;
      update public.lc_leads set alerted_at = now() where id = r.id;
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

-- ---------- Grants ----------
revoke all on function public.lc_level() from public, anon;
revoke all on function public.lc_team_arr() from public, anon;
revoke all on function public.lc_sees_member(uuid) from public, anon;
revoke all on function public.lc_sees_lead(uuid) from public, anon;
revoke all on function public.lc_manages_lead(uuid) from public, anon;
revoke all on function public.lc_cfg() from public, anon;
revoke all on function public.lc_work_secs(uuid, timestamptz, timestamptz) from public, anon;
revoke all on function public.lc_in_work(uuid) from public, anon;
revoke all on function public.lc_name_of(uuid) from public, anon, authenticated;
revoke all on function public.lc_alert(uuid, text, uuid, text) from public, anon, authenticated;
revoke all on function public.lc_log(text, uuid, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.lc_lead_label(uuid) from public, anon, authenticated;
revoke all on function public.lc_next_receiver() from public, anon, authenticated;
revoke all on function public.lc_inbound(bigint, bigint, text, text, text, text, text, text, text, text, text, text, bigint) from public, anon, authenticated;
revoke all on function public.lc_store_out(uuid, uuid, text, text, text, text, text, bigint) from public, anon, authenticated;
revoke all on function public.lc_check_unanswered() from public, anon, authenticated;
grant execute on function public.lc_inbound(bigint, bigint, text, text, text, text, text, text, text, text, text, text, bigint) to service_role;
grant execute on function public.lc_store_out(uuid, uuid, text, text, text, text, text, bigint) to service_role;
grant execute on function public.lc_check_unanswered() to service_role;

grant execute on function public.lc_level() to authenticated;
grant execute on function public.lc_team_arr() to authenticated;
grant execute on function public.lc_sees_member(uuid) to authenticated;
grant execute on function public.lc_sees_lead(uuid) to authenticated;
grant execute on function public.lc_manages_lead(uuid) to authenticated;
grant execute on function public.lc_cfg() to authenticated;
grant execute on function public.lc_work_secs(uuid, timestamptz, timestamptz) to authenticated;
grant execute on function public.lc_in_work(uuid) to authenticated;
do $$ declare f text; begin
  foreach f in array array['lc_can_reply(uuid)','lc_me()','lc_set_chat_name(text)','lc_set_person(uuid, text, boolean, text)',
    'lc_save_settings(jsonb)','lc_set_step(uuid, text)','lc_update_lead(uuid, text, text)','lc_set_flag(uuid, text)',
    'lc_give(uuid, uuid)','lc_add_note(uuid, text)','lc_mark_read(uuid)','lc_alerts_read_all()','lc_people_list()','lc_workday_today()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

grant select on public.lc_people, public.lc_settings, public.lc_leads, public.lc_messages, public.lc_alerts, public.lc_events to authenticated;
-- the bot's server function (service role) reads alerts/people/presence and adds file paths to messages
grant select on public.lc_people, public.lc_alerts, public.lc_messages, public.member_presence to service_role;
grant update (nudged) on public.lc_alerts to service_role;
grant update (media_path, body) on public.lc_messages to service_role;

-- ---------- Photos, voice notes and files (private storage) ----------
do $$ begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit) values ('lc-media', 'lc-media', false, 52428800)
      on conflict (id) do nothing;
    execute 'drop policy if exists "lc media read" on storage.objects';
    execute $p$create policy "lc media read" on storage.objects for select to authenticated
      using (bucket_id = 'lc-media' and public.lc_sees_lead(nullif(split_part(name, '/', 1), '')::uuid))$p$;
    execute 'drop policy if exists "lc media upload" on storage.objects';
    execute $p$create policy "lc media upload" on storage.objects for insert to authenticated
      with check (bucket_id = 'lc-media' and public.lc_can_reply(nullif(split_part(name, '/', 1), '')::uuid) is not null)$p$;
  end if;
end $$;

-- ---------- Every minute: unanswered alerts ----------
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'hive-lc-unanswered';
    perform cron.schedule('hive-lc-unanswered', '* * * * *', 'select public.lc_check_unanswered()');
    -- then ask the bot function to send the Telegram nudges that are due
    if exists (select 1 from pg_available_extensions where name = 'pg_net') then
      create extension if not exists pg_net;
      perform cron.unschedule(jobid) from cron.job where jobname = 'hive-lc-nudges';
      perform cron.schedule('hive-lc-nudges', '* * * * *',
        $j$select net.http_post(url := 'https://kamzpngxwebtoaxgtmio.supabase.co/functions/v1/lead-bot/tick', body := '{}'::jsonb)
           where exists (select 1 from public.lc_alerts where not nudged)$j$);
    end if;
  end if;
end $$;

commit;
notify pgrst, 'reload schema';

-- ---------- To remove Lead chats completely (only if you decide to) ----------
-- select cron.unschedule('hive-lc-unanswered'); select cron.unschedule('hive-lc-nudges');
-- drop table public.lc_alerts, public.lc_messages, public.lc_events, public.lc_leads, public.lc_workday, public.lc_settings, public.lc_people cascade;
-- (then delete the lc-media bucket in Storage, and the lc_* functions)
