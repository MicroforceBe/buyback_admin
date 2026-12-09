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
alter table public.buyback_catalog add column if not exists proof_suggested boolean not null default false;
comment on column public.buyback_catalog.proof_suggested is 'Bij leads van dit model bewijs van eigendom voorstellen';
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('lead-proofs', 'lead-proofs', false, 10485760, array['image/jpeg','image/png','image/webp','image/heic','image/heif','application/pdf'])
on conflict (id) do nothing;

-- 9/12: strengere opslag. Alleen jpg (foto's worden in de browser omgezet) en pdf, max. 5 MB.
update storage.buckets set file_size_limit = 5242880, allowed_mime_types = array['image/jpeg','application/pdf'] where id = 'lead-proofs';
