-- Franse Google-feed (30/11/2026): tweede Merchant Center-gegevensbron voor de Franse aanbiedingen.
-- Merchant API: één inhoudstaal per gegevensbron. Leeg = alleen Nederlandse aanbiedingen.
alter table public.merchant_feed_settings add column if not exists data_source_fr text;
