-- Hive schema v5: lead counts + comment on daily reports.
-- Safe to run more than once. Keeps the old text fields (what I did / problems) for past reports.
alter table public.daily_reports
  add column if not exists comment text not null default '' check (char_length(comment) <= 5000),
  add column if not exists cold_received integer not null default 0 check (cold_received between 0 and 100000),
  add column if not exists cold_contacted integer not null default 0 check (cold_contacted between 0 and 100000),
  add column if not exists cold_support integer not null default 0 check (cold_support between 0 and 100000),
  add column if not exists cold_prepay integer not null default 0 check (cold_prepay between 0 and 100000),
  add column if not exists banner_received integer not null default 0 check (banner_received between 0 and 100000),
  add column if not exists banner_contacted integer not null default 0 check (banner_contacted between 0 and 100000),
  add column if not exists banner_support integer not null default 0 check (banner_support between 0 and 100000),
  add column if not exists banner_prepay integer not null default 0 check (banner_prepay between 0 and 100000),
  add column if not exists crm_received integer not null default 0 check (crm_received between 0 and 100000),
  add column if not exists crm_contacted integer not null default 0 check (crm_contacted between 0 and 100000),
  add column if not exists crm_support integer not null default 0 check (crm_support between 0 and 100000),
  add column if not exists crm_prepay integer not null default 0 check (crm_prepay between 0 and 100000);
notify pgrst, 'reload schema';
