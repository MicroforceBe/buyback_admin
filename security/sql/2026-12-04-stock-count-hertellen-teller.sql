-- 4/12/2026 (Olivier): hertellen mag door een admin of door wie in deze telling geteld heeft (een eigen telzone heeft).
-- Past alleen de rechtencontrole van stock_count_command aan.
do $$
declare d text:=pg_get_functiondef('public.stock_count_command(text,boolean,text,jsonb)'::regprocedure); o1 text; o2 text;
begin
 o1:='if p_command in (''approve'',''recount'',''reopen'',''cancel'',''zone_claim'') and not coalesce(p_admin,false) then raise exception ''stock_admin_required''; end if;';
 o2:='  elsif p_command=''recount'' then
';
 if position(o1 in d)=0 or position(o2 in d)=0 then raise exception 'patroon niet gevonden'; end if;
 d:=replace(d,o1,'if p_command in (''approve'',''reopen'',''cancel'',''zone_claim'') and not coalesce(p_admin,false) then raise exception ''stock_admin_required''; end if;');
 d:=replace(d,o2,o2||'   -- 4/12 (Olivier): hertellen door een admin of door wie in deze telling geteld heeft.
   if not coalesce(p_admin,false) and not exists(select 1 from public.stock_count_zones where session_id=sid and assigned_to=p_actor) then raise exception ''stock_admin_required''; end if;
');
 execute d;
end $$;
