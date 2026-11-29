-- Taal van de klant per lead (nl, fr of en), voor de status-mails in de juiste taal.
-- Eerst op test (ekqmhexbabrwudetkfcm), productie pas na akkoord en vóór de merge.
alter table public.buyback_leads
  add column if not exists language text not null default 'nl';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'buyback_leads_language_check'
  ) then
    alter table public.buyback_leads
      add constraint buyback_leads_language_check check (language in ('nl', 'fr', 'en'));
  end if;
end $$;
