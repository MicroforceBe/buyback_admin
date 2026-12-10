-- 9/12 (Olivier): bewijs van eigendom bij buyback-leads (aankoopfactuur of bewijs volledig afbetaald + verklaring op eer).
alter table public.buyback_leads
  add column if not exists proof_status text check (proof_status in ('requested','received','approved','rejected')),
  add column if not exists proof_token text,
  add column if not exists proof_requested_at timestamptz,
  add column if not exists proof_requested_by text,
  add column if not exists proof_files jsonb,
  add column if not exists proof_declared_at timestamptz,
  add column if not exists proof_declared_name text,
  add column if not exists proof_in_store boolean not null default false,
  add column if not exists proof_reviewed_at timestamptz,
  add column if not exists proof_reviewed_by text,
  add column if not exists proof_note text;
create unique index if not exists buyback_leads_proof_token_idx on public.buyback_leads (proof_token) where proof_token is not null;
comment on column public.buyback_leads.proof_status is 'Bewijs van eigendom: requested, received, approved, rejected (null = niet gevraagd)';
-- Per model (Olivier 10/12): off = niet, suggest = label bij de lead (team beslist), auto = bewijs meteen gevraagd bij de aanvraag.
alter table public.buyback_catalog add column if not exists proof_mode text not null default 'off';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'buyback_catalog_proof_mode_chk') then
    alter table public.buyback_catalog add constraint buyback_catalog_proof_mode_chk check (proof_mode in ('off','suggest','auto'));
  end if;
end $$;
comment on column public.buyback_catalog.proof_mode is 'Bewijs van eigendom per model: off, suggest (label bij de lead) of auto (meteen gevraagd bij de aanvraag)';
-- Testdatabase had eerst een vinkje proof_suggested (9/12): overnemen en weghalen.
do $$ begin
  if exists (select 1 from information_schema.columns where table_schema='public' and table_name='buyback_catalog' and column_name='proof_suggested') then
    update public.buyback_catalog set proof_mode = 'suggest' where proof_suggested and proof_mode = 'off';
    alter table public.buyback_catalog drop column proof_suggested;
  end if;
end $$;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('lead-proofs', 'lead-proofs', false, 10485760, array['image/jpeg','image/png','image/webp','image/heic','image/heif','application/pdf'])
on conflict (id) do nothing;

-- 9/12: strengere opslag. Alleen jpg (foto's worden in de browser omgezet) en pdf, max. 5 MB.
update storage.buckets set file_size_limit = 5242880, allowed_mime_types = array['image/jpeg','application/pdf'] where id = 'lead-proofs';
