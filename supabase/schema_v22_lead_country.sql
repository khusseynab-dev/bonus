-- Hive v22: Lead chats · the bot asks the agent's country, and the country decides who gets the lead.
-- Run after v21. Settings → Lead chats → Settings → "Country question" chooses the buttons.
-- A lead goes in equal turns to the people who handle that country (Members → Countries).
-- If nobody handles it (or the agent chooses "Other" or ignores the buttons), it goes to everyone in turn.
-- Personal links still go straight to their owner (the bot still asks the country, for information).

begin;

alter table public.lc_leads add column if not exists country_id int references public.countries(id) on delete set null;
alter table public.lc_leads add column if not exists country_asked_at timestamptz;

update public.lc_settings set cfg = jsonb_build_object(
  'countries', '[]'::jsonb,
  'country_q', 'Which country are you from? 👇',
  'other_label', '🌍 Other',
  'after_country', 'Thank you! {name} will answer you shortly 🙏'
) || cfg where id = 1;

-- next person in turn; with a country: only people who handle it (if anyone does)
drop function if exists public.lc_next_receiver();
create or replace function public.lc_next_receiver(p_country int) returns uuid
language plpgsql security definer set search_path = '' as $$
declare r uuid;
begin
  if p_country is not null then
    select p.member_id into r from public.lc_people p join public.members m on m.id = p.member_id
     where p.receives and p.level is not null and m.status = 'active' and p.chat_name is not null
       and exists (select 1 from public.member_countries mc where mc.member_id = p.member_id and mc.country_id = p_country)
     order by p.last_given_at nulls first, p.created_at
     limit 1 for update of p skip locked;
  end if;
  if r is null then
    select p.member_id into r from public.lc_people p join public.members m on m.id = p.member_id
     where p.receives and p.level is not null and m.status = 'active' and p.chat_name is not null
     order by p.last_given_at nulls first, p.created_at
     limit 1 for update of p skip locked;
  end if;
  if r is not null then update public.lc_people set last_given_at = now() where member_id = r; end if;
  return r;
end $$;
revoke all on function public.lc_next_receiver(int) from public, anon, authenticated;

-- the buttons the bot shows: [{id, label}] + Other (id 0)
create or replace function public.lc_country_buttons() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(public.lc_cfg()->'countries', '[]'::jsonb)
         || jsonb_build_array(jsonb_build_object('id', 0, 'label', coalesce(public.lc_cfg()->>'other_label', '🌍 Other')))
$$;
revoke all on function public.lc_country_buttons() from public, anon, authenticated;

create or replace function public.lc_inbound(
  p_tg_user bigint, p_tg_chat bigint, p_username text, p_first text, p_last text, p_lang text,
  p_start text, p_kind text, p_body text, p_media_path text, p_media_name text, p_media_mime text, p_tg_msg bigint)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  l public.lc_leads; p public.lc_people; who uuid; is_new boolean := false; c jsonb := public.lc_cfg();
  away text; label text; mid bigint; ask boolean := false;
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
    -- with a country list in Settings, a lead (not from a personal link) waits for the country before it is given out
    ask := jsonb_array_length(coalesce(c->'countries', '[]'::jsonb)) > 0;
    who := case when p.member_id is not null then p.member_id when ask then null else public.lc_next_receiver(null) end;
    insert into public.lc_leads (tg_user_id, tg_chat_id, tg_username, first_name, last_name, lang, source, personal, assigned_to)
    values (p_tg_user, p_tg_chat, p_username, p_first, p_last, p_lang, p_start, p.member_id is not null, who)
    returning * into l;
    insert into public.lc_events (action, lead_id, member_id, details)
      values ('new_lead', l.id, who, jsonb_build_object('source', p_start, 'personal', p.member_id is not null));
    insert into public.lc_messages (lead_id, dir, body) values (l.id, 'sys',
      'Lead pressed Start' || case when p_start is not null then ' · link ' || p_start else '' end
      || case when who is null and ask then ' → asked for the country' else ' → given to ' || coalesce(public.lc_name_of(who), 'nobody yet (no one receives leads)') end);
    perform public.lc_alert(who, 'new_lead', l.id, 'New lead ' || public.lc_lead_label(l.id) || ' given to you');
  else
    update public.lc_leads set tg_chat_id = p_tg_chat, tg_username = coalesce(p_username, tg_username),
           first_name = coalesce(p_first, first_name), last_name = coalesce(p_last, last_name)
     where id = l.id;
    ask := l.country_id is null and l.country_asked_at is not null and jsonb_array_length(coalesce(c->'countries', '[]'::jsonb)) > 0;
    if l.assigned_to is null and not (ask and p_body ~ '^/start') then
      who := public.lc_next_receiver(l.country_id);   -- the agent wrote without choosing a country: give it out anyway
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
    if ask then update public.lc_leads set country_asked_at = now() where id = l.id; end if;
    return jsonb_build_object('lead_id', l.id, 'new', is_new, 'assigned_to', l.assigned_to, 'welcome', c->>'welcome',
      'ask_country', case when ask then public.lc_country_buttons() end, 'country_q', c->>'country_q');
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


-- the agent tapped a country button (service role only)
create or replace function public.lc_choose_country(p_tg_user bigint, p_country int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare l public.lc_leads; who uuid; cname text; c jsonb := public.lc_cfg();
begin
  select * into l from public.lc_leads where tg_user_id = p_tg_user for update;
  if l.id is null then return null; end if;
  select name into cname from public.countries where id = nullif(p_country, 0);
  if l.country_id is null and cname is not null then
    update public.lc_leads set country_id = p_country where id = l.id;
    l.country_id := p_country;
  end if;
  if l.assigned_to is null then
    who := public.lc_next_receiver(l.country_id);
    if who is not null then
      update public.lc_leads set assigned_to = who where id = l.id;
      insert into public.lc_events (action, lead_id, member_id, details) values ('given_out', l.id, who, jsonb_build_object('country', cname));
      perform public.lc_alert(who, 'new_lead', l.id, 'New lead ' || public.lc_lead_label(l.id) || coalesce(' · ' || cname, '') || ' given to you');
      l.assigned_to := who;
    end if;
    insert into public.lc_messages (lead_id, dir, body) values (l.id, 'sys',
      'Chose ' || coalesce(cname, 'Other') || ' → given to ' || coalesce(public.lc_name_of(who), 'nobody yet (no one receives leads)'));
  else
    insert into public.lc_messages (lead_id, dir, body) values (l.id, 'sys', 'Chose ' || coalesce(cname, 'Other'));
  end if;
  return jsonb_build_object('lead_id', l.id, 'assigned_to', l.assigned_to, 'country', cname,
    'after', replace(coalesce(c->>'after_country', 'Thank you!'), '{name}', coalesce(public.lc_name_of(l.assigned_to), 'Our manager')));
end $$;

revoke all on function public.lc_inbound(bigint, bigint, text, text, text, text, text, text, text, text, text, text, bigint) from public, anon, authenticated;
grant execute on function public.lc_inbound(bigint, bigint, text, text, text, text, text, text, text, text, text, text, bigint) to service_role;
revoke all on function public.lc_choose_country(bigint, int) from public, anon, authenticated;
grant execute on function public.lc_choose_country(bigint, int) to service_role;

commit;
notify pgrst, 'reload schema';
