-- Hive v23: Lead chats · agents' Telegram profile photos (small copy, refreshed weekly). Run after v22.
-- If an agent hides their photo in Telegram privacy settings, Hive shows their initials.

begin;

alter table public.lc_leads add column if not exists photo_path text;
alter table public.lc_leads add column if not exists photo_checked_at timestamptz;

-- the bot's server function reads when the photo was last checked and saves the new one
grant select (id, tg_user_id, photo_path, photo_checked_at) on public.lc_leads to service_role;
grant update (photo_path, photo_checked_at) on public.lc_leads to service_role;

commit;
notify pgrst, 'reload schema';
