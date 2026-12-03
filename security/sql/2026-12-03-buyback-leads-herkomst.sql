-- Herkomst van buyback-leads (Olivier 3/12). Toegepast op productie op 3/12/2026 als migratie buyback_leads_herkomst.
alter table public.buyback_leads
  add column if not exists attribution jsonb,
  add column if not exists channel text,
  add column if not exists heard_via text;
create index if not exists buyback_leads_channel_idx on public.buyback_leads (channel);
