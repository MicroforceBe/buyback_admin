-- 30/12 (Olivier): de IMEI/SN-controle bij hertellingen kijkt ook naar afgehandelde buybacks.
-- Een toestel dat via een buyback binnenkwam (bv. BB00000634, SN MYN3P2Q7XL bij 216000041460) staat niet in de recepties
-- en gaf daardoor ten onrechte "IMEI/SN hoort niet bij de SKU".
-- Telling-events zijn onveranderlijk (stock_audit_immutable): bestaande meldingen blijven staan, maar tellen niet meer mee
-- bij goedkeuren (en worden in het scherm niet meer getoond) als een afgehandelde buyback met dezelfde SKU dat IMEI/SN heeft.
do $mig$
declare d text; o1 text; n1 text; o2 text; n2 text;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace ns on ns.oid=p.pronamespace where ns.nspname='public' and p.proname='stock_count_command';
  o1 := 'and r.sku=l.sku) then note:=';
  n1 := 'and r.sku=l.sku) and not exists(select 1 from public.buyback_leads b where upper(btrim(b.imei_sn))=sn and b.sku=l.sku and b.status::text=''done'') then note:=';
  o2 := 'where f.session_id=sid and f.kind=''scan'' and f.note like ''SN-controle:%'' and not exists(';
  n2 := 'where f.session_id=sid and f.kind=''scan'' and f.note like ''SN-controle:%'' and not exists(select 1 from public.buyback_leads b where upper(btrim(b.imei_sn))=upper(btrim(f.serial)) and b.sku=fl.sku and b.status::text=''done'') and not exists(';
  if position(n1 in d)=0 then
    if position(o1 in d)=0 then raise exception 'sn-controle: scan-code niet gevonden'; end if;
    d := replace(d, o1, n1);
  end if;
  if position(n2 in d)=0 then
    if position(o2 in d)=0 then raise exception 'sn-controle: goedkeur-code niet gevonden'; end if;
    d := replace(d, o2, n2);
  end if;
  d := replace(d, '-- 5/12 (Olivier): IMEI/SN dat volgens de recepties niet bij deze SKU hoort', '-- 5/12 (Olivier): IMEI/SN dat volgens de recepties (30/12: en de afgehandelde buybacks) niet bij deze SKU hoort');
  execute d;
end
$mig$;
