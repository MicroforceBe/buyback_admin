-- 5/12/2026 (Olivier): hertelling vragen (teller/admin) en vrijgeven (admin); teller hertelt zelf, met IMEI/SN per toestel;
-- Naar controle pas als elke vrijgegeven hertelling gescand of op 0 gezet is. Vervangt het vier-ogenprincipe van 4/12.
do $$
declare d text:=pg_get_functiondef('public.stock_count_command(text,boolean,text,jsonb)'::regprocedure);
begin
 if position('''review'',''recount'',''reopen'',''approve'',''cancel'',''line_note'') then raise exception ''stock_invalid''; end if;' in d)=0 then raise exception 'patroon 0 niet gevonden'; end if;
 d:=replace(d,'''review'',''recount'',''reopen'',''approve'',''cancel'',''line_note'') then raise exception ''stock_invalid''; end if;','''review'',''recount'',''reopen'',''approve'',''cancel'',''line_note'',''recount_request'') then raise exception ''stock_invalid''; end if;');
 if position('if p_command in (''approve'',''reopen'',''cancel'',''zone_claim'') and not coalesce(p_admin,false) then raise exception ''stock_admin_required''; end if;' in d)=0 then raise exception 'patroon 1 niet gevonden'; end if;
 d:=replace(d,'if p_command in (''approve'',''reopen'',''cancel'',''zone_claim'') and not coalesce(p_admin,false) then raise exception ''stock_admin_required''; end if;','if p_command in (''approve'',''recount'',''reopen'',''cancel'',''zone_claim'') and not coalesce(p_admin,false) then raise exception ''stock_admin_required''; end if;');
 if position('   -- 4/12 (Olivier): hertelling starten door een admin of door wie in deze telling geteld heeft.
   if not coalesce(p_admin,false) and not exists(select 1 from public.stock_count_zones where session_id=sid and assigned_to=p_actor) then raise exception ''stock_admin_required''; end if;
' in d)=0 then raise exception 'patroon 2 niet gevonden'; end if;
 d:=replace(d,'   -- 4/12 (Olivier): hertelling starten door een admin of door wie in deze telling geteld heeft.
   if not coalesce(p_admin,false) and not exists(select 1 from public.stock_count_zones where session_id=sid and assigned_to=p_actor) then raise exception ''stock_admin_required''; end if;
','   -- 5/12 (Olivier): een admin geeft de hertelling vrij (eventueel op vraag van de teller); de teller mag daarna zelf hertellen.
');
 if position('
     -- 4/12 (Olivier): vier-ogenprincipe. In een hertelronde telt iemand anders dan wie die SKU eerder telde (admin mag altijd).
     if l.round>1 and not coalesce(p_admin,false) and exists(select 1 from public.stock_count_events where session_id=sid and article_id=aid and kind in (''scan'',''zero'') and actor=p_actor and round<l.round) then raise exception ''stock_recount_other''; end if;' in d)=0 then raise exception 'patroon 3 niet gevonden'; end if;
 d:=replace(d,'
     -- 4/12 (Olivier): vier-ogenprincipe. In een hertelronde telt iemand anders dan wie die SKU eerder telde (admin mag altijd).
     if l.round>1 and not coalesce(p_admin,false) and exists(select 1 from public.stock_count_events where session_id=sid and article_id=aid and kind in (''scan'',''zero'') and actor=p_actor and round<l.round) then raise exception ''stock_recount_other''; end if;','
     -- 5/12 (Olivier): bij een hertelling elk toestel met IMEI/SN scannen; een serienummer van een andere SKU wordt geweigerd.
     if l.round>1 and p_command=''scan'' and sn is null then raise exception ''stock_recount_serial''; end if;
     if l.round>1 and sn is not null and exists(select 1 from public.refurb_reception_items r where upper(btrim(coalesce(nullif(r.imei_sn,''''),r.manual_sn)))=sn and r.sku is distinct from l.sku) and not exists(select 1 from public.refurb_reception_items r where upper(btrim(coalesce(nullif(r.imei_sn,''''),r.manual_sn)))=sn and r.sku=l.sku) then raise exception ''stock_serial_other_sku''; end if;');
 if position('  elsif p_command=''recount'' then
' in d)=0 then raise exception 'patroon 4 niet gevonden'; end if;
 d:=replace(d,'  elsif p_command=''recount'' then
','  elsif p_command=''recount_request'' then
   -- 5/12 (Olivier): hertelling vragen (teller of admin); een admin geeft ze daarna vrij met ''recount''.
   if s.status<>''review'' or length(note)<5 then raise exception ''stock_review_required''; end if;
   if not coalesce(p_admin,false) and not exists(select 1 from public.stock_count_zones where session_id=sid and assigned_to=p_actor) then raise exception ''stock_admin_required''; end if;
   select * into l from public.stock_count_lines where session_id=sid and article_id=aid;
   if not found then raise exception ''stock_article_scope''; end if;
   event_article:=aid;event_round:=l.round;
   result:=jsonb_build_object(''ok'',true,''article_id'',aid,''sku'',l.sku);
  elsif p_command=''recount'' then
');
 if position('   if exists(select 1 from public.stock_count_open_issues where session_id=sid) then raise exception ''stock_open_issues''; end if;
' in d)=0 then raise exception 'patroon 5 niet gevonden'; end if;
 d:=replace(d,'   if exists(select 1 from public.stock_count_open_issues where session_id=sid) then raise exception ''stock_open_issues''; end if;
','   if exists(select 1 from public.stock_count_open_issues where session_id=sid) then raise exception ''stock_open_issues''; end if;
   -- 5/12 (Olivier): elke vrijgegeven hertelling moet eerst opnieuw gescand (of bewust op 0 gezet) zijn.
   if exists(select 1 from public.stock_count_lines where session_id=sid and needs_recount and counted_qty is null) then raise exception ''stock_recount_open''; end if;
');
 if position('if p_command<>''line_note'' then update public.stock_count_sessions set version=version+1' in d)=0 then raise exception 'patroon 6 niet gevonden'; end if;
 d:=replace(d,'if p_command<>''line_note'' then update public.stock_count_sessions set version=version+1','if p_command not in (''line_note'',''recount_request'') then update public.stock_count_sessions set version=version+1');
 execute d;
end $$;
