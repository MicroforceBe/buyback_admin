-- 4/12/2026 (Olivier): hertellen volgens het vier-ogenprincipe.
-- 1) Een hertelling starten mag een admin of wie in deze telling geteld heeft (een eigen telzone heeft), met reden.
-- 2) In een hertelronde mag niet-admin niet scannen/nul zetten voor een SKU die hij in een eerdere ronde zelf telde.
-- Past alleen rechtencontroles in stock_count_command aan.
do $$
declare d text:=pg_get_functiondef('public.stock_count_command(text,boolean,text,jsonb)'::regprocedure); o1 text; o2 text; o3 text;
begin
 o1:='if p_command in (''approve'',''recount'',''reopen'',''cancel'',''zone_claim'') and not coalesce(p_admin,false) then raise exception ''stock_admin_required''; end if;';
 o2:='  elsif p_command=''recount'' then
';
 o3:='if l.round<>s.active_round then raise exception ''stock_recount_scope''; end if;';
 if position(o1 in d)=0 or position(o2 in d)=0 or position(o3 in d)=0 then raise exception 'patroon niet gevonden'; end if;
 d:=replace(d,o1,'if p_command in (''approve'',''reopen'',''cancel'',''zone_claim'') and not coalesce(p_admin,false) then raise exception ''stock_admin_required''; end if;');
 d:=replace(d,o2,o2||'   -- 4/12 (Olivier): hertelling starten door een admin of door wie in deze telling geteld heeft.
   if not coalesce(p_admin,false) and not exists(select 1 from public.stock_count_zones where session_id=sid and assigned_to=p_actor) then raise exception ''stock_admin_required''; end if;
');
 d:=replace(d,o3,o3||'
     -- 4/12 (Olivier): vier-ogenprincipe. In een hertelronde telt iemand anders dan wie die SKU eerder telde (admin mag altijd).
     if l.round>1 and not coalesce(p_admin,false) and exists(select 1 from public.stock_count_events where session_id=sid and article_id=aid and kind in (''scan'',''zero'') and actor=p_actor and round<l.round) then raise exception ''stock_recount_other''; end if;');
 execute d;
end $$;
