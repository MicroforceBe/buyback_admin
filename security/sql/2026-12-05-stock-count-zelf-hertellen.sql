-- 5/12/2026 (Olivier): teller mag zelf hertellen (SKU + IMEI/SN); IMEI/SN dat niet bij de SKU hoort telt mee maar vraagt een beoordeling
-- door een admin voor goedkeuring; een hertelronde scant wie ze startte, wie ze vroeg of een admin. Vervangt de harde weigering van een SN van een andere SKU.
do $$
declare d text:=pg_get_functiondef('public.stock_count_command(text,boolean,text,jsonb)'::regprocedure);
begin
 if position('if p_command in (''approve'',''recount'',''reopen'',''cancel'',''zone_claim'')' in d)=0 then raise exception 'patroon 0 niet gevonden'; end if;
 d:=replace(d,'if p_command in (''approve'',''recount'',''reopen'',''cancel'',''zone_claim'')','if p_command in (''approve'',''reopen'',''cancel'',''zone_claim'')');
 if position('   -- 5/12 (Olivier): een admin geeft de hertelling vrij (eventueel op vraag van de teller); de teller mag daarna zelf hertellen.
' in d)=0 then raise exception 'patroon 1 niet gevonden'; end if;
 d:=replace(d,'   -- 5/12 (Olivier): een admin geeft de hertelling vrij (eventueel op vraag van de teller); de teller mag daarna zelf hertellen.
','   -- 5/12 (Olivier): een admin geeft de hertelling vrij (eventueel op vraag van de teller); wie de SKU zelf telde, mag ook zonder admin hertellen.
   if not coalesce(p_admin,false) and not exists(select 1 from public.stock_count_events where session_id=sid and article_id=aid and kind=''scan'' and actor=p_actor) then raise exception ''stock_admin_required''; end if;
');
 if position('     if l.round>1 and sn is not null and exists(select 1 from public.refurb_reception_items r where upper(btrim(coalesce(nullif(r.imei_sn,''''),r.manual_sn)))=sn and r.sku is distinct from l.sku) and not exists(select 1 from public.refurb_reception_items r where upper(btrim(coalesce(nullif(r.imei_sn,''''),r.manual_sn)))=sn and r.sku=l.sku) then raise exception ''stock_serial_other_sku''; end if;' in d)=0 then raise exception 'patroon 2 niet gevonden'; end if;
 d:=replace(d,'     if l.round>1 and sn is not null and exists(select 1 from public.refurb_reception_items r where upper(btrim(coalesce(nullif(r.imei_sn,''''),r.manual_sn)))=sn and r.sku is distinct from l.sku) and not exists(select 1 from public.refurb_reception_items r where upper(btrim(coalesce(nullif(r.imei_sn,''''),r.manual_sn)))=sn and r.sku=l.sku) then raise exception ''stock_serial_other_sku''; end if;','     -- 5/12 (Olivier): een hertelronde scant wie ze startte, wie ze vroeg (zonder vraag: wie de telling startte), of een admin.
     if l.round>1 and not coalesce(p_admin,false) and p_actor is distinct from (select e1.actor from public.stock_count_events e1 where e1.session_id=sid and e1.article_id=aid and e1.kind=''recount'' order by e1.created_at desc,e1.id desc limit 1) and p_actor is distinct from coalesce((select e2.actor from public.stock_count_events e2 where e2.session_id=sid and e2.article_id=aid and e2.kind=''recount_request'' and e2.created_at<(select max(e3.created_at) from public.stock_count_events e3 where e3.session_id=sid and e3.article_id=aid and e3.kind=''recount'') and not exists(select 1 from public.stock_count_events e4 where e4.session_id=sid and e4.article_id=aid and e4.kind=''recount'' and e4.created_at>e2.created_at and e4.created_at<(select max(e5.created_at) from public.stock_count_events e5 where e5.session_id=sid and e5.article_id=aid and e5.kind=''recount'')) order by e2.created_at desc limit 1),s.created_by) then raise exception ''stock_recount_owner''; end if;
     -- 5/12 (Olivier): IMEI/SN dat volgens de recepties niet bij deze SKU hoort: telt mee, maar een admin moet het beoordelen.
     if l.round>1 and sn is not null and not exists(select 1 from public.refurb_reception_items r where upper(btrim(coalesce(nullif(r.imei_sn,''''),r.manual_sn)))=sn and r.sku=l.sku) then note:=''SN-controle: IMEI/SN ''||sn||'' hoort volgens de recepties niet bij SKU ''||l.sku||''.''; end if;');
 if position('result:=jsonb_build_object(''ok'',true,''event_id'',rid,''article_id'',aid,''sku'',l.sku,''title'',l.title,''counted_qty'',l.counted_qty);' in d)=0 then raise exception 'patroon 3 niet gevonden'; end if;
 d:=replace(d,'result:=jsonb_build_object(''ok'',true,''event_id'',rid,''article_id'',aid,''sku'',l.sku,''title'',l.title,''counted_qty'',l.counted_qty);','result:=jsonb_build_object(''ok'',true,''event_id'',rid,''article_id'',aid,''sku'',l.sku,''title'',l.title,''counted_qty'',l.counted_qty)||case when note like ''SN-controle:%'' then jsonb_build_object(''warning'',note) else ''{}''::jsonb end;');
 if position('   event_article:=aid;event_round:=l.round;
   result:=jsonb_build_object(''ok'',true,''article_id'',aid,''sku'',l.sku);
  elsif p_command=''approve'' then' in d)=0 then raise exception 'patroon 4 niet gevonden'; end if;
 d:=replace(d,'   event_article:=aid;event_round:=l.round;
   result:=jsonb_build_object(''ok'',true,''article_id'',aid,''sku'',l.sku);
  elsif p_command=''approve'' then','   event_article:=aid;event_round:=l.round;
   result:=jsonb_build_object(''ok'',true,''article_id'',aid,''sku'',l.sku,''admin'',coalesce(p_admin,false));
  elsif p_command=''approve'' then');
 if position('   if exists(select 1 from public.stock_count_lines cl where cl.session_id=sid and coalesce(cl.counted_qty,0)<>coalesce(cl.review_qty,0)' in d)=0 then raise exception 'patroon 5 niet gevonden'; end if;
 d:=replace(d,'   if exists(select 1 from public.stock_count_lines cl where cl.session_id=sid and coalesce(cl.counted_qty,0)<>coalesce(cl.review_qty,0)','   -- 5/12 (Olivier): elke scan met een IMEI/SN dat niet bij de SKU hoort, moet door een admin beoordeeld zijn (opmerking van een admin na die scan).
   if exists(select 1 from public.stock_count_events f join public.stock_count_lines fl on fl.session_id=f.session_id and fl.article_id=f.article_id and fl.round=f.round where f.session_id=sid and f.kind=''scan'' and f.note like ''SN-controle:%'' and not exists(select 1 from public.stock_count_events n where n.session_id=sid and n.article_id=f.article_id and n.kind=''line_note'' and n.result->>''admin''=''true'' and n.created_at>=f.created_at)) then raise exception ''stock_serial_review''; end if;
   if exists(select 1 from public.stock_count_lines cl where cl.session_id=sid and coalesce(cl.counted_qty,0)<>coalesce(cl.review_qty,0)');
 execute d;
end $$;
