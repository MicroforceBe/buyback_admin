-- 30/12 (Olivier): de IMEI/SN-controle bij hertellingen kijkt ook naar afgehandelde buybacks.
-- Een toestel dat via een buyback binnenkwam (bv. BB00000634, SN MYN3P2Q7XL bij 216000041460) staat niet in de recepties
-- en gaf daardoor ten onrechte "IMEI/SN hoort niet bij de SKU".
do $mig$
declare d text; o text; n text;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace ns on ns.oid=p.pronamespace where ns.nspname='public' and p.proname='stock_count_command';
  o := 'and r.sku=l.sku) then note:=';
  n := 'and r.sku=l.sku) and not exists(select 1 from public.buyback_leads b where upper(btrim(b.imei_sn))=sn and b.sku=l.sku and b.status::text=''done'') then note:=';
  if position(n in d)>0 then return; end if;
  if position(o in d)=0 then raise exception 'sn-controle: verwachte code niet gevonden'; end if;
  d := replace(d, o, n);
  d := replace(d, '-- 5/12 (Olivier): IMEI/SN dat volgens de recepties niet bij deze SKU hoort', '-- 5/12 (Olivier): IMEI/SN dat volgens de recepties (30/12: en de afgehandelde buybacks) niet bij deze SKU hoort');
  execute d;
end
$mig$;

-- Bestaande meldingen die door een afgehandelde buyback verklaard zijn, vervallen.
update public.stock_count_events f set note=null
from public.stock_count_lines fl
where fl.session_id=f.session_id and fl.article_id=f.article_id and fl.round=f.round
  and f.kind='scan' and f.note like 'SN-controle:%'
  and exists(select 1 from public.buyback_leads b where upper(btrim(b.imei_sn))=upper(btrim(f.serial)) and b.sku=fl.sku and b.status::text='done');
