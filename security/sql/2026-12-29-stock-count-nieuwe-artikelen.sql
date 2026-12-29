-- 29/12 (Olivier): nieuwe artikelen die na de start van een volledige telling in de groep bijkomen (met voorraad in de winkel),
-- komen er vanzelf bij als regel die nog gescand moet worden. Staat de telling ter controle, dan gaat ze terug naar tellen
-- (nieuwe telronde, zoals bij een hertelling). Zo blokkeert de goedkeuring niet meer met 'stock_scope_changed'.
create or replace function public.stock_count_sync_scope(p_session uuid, p_actor text)
returns jsonb
language plpgsql
set search_path to 'pg_catalog', 'public'
as $function$
declare
 s public.stock_count_sessions%rowtype; added jsonb; n integer; new_round integer;
begin
 if p_session is null or length(coalesce(p_actor,'')) not between 3 and 250 then raise exception 'stock_invalid'; end if;
 perform pg_advisory_xact_lock(hashtextextended('stock-count:'||p_session::text,0));
 select * into s from public.stock_count_sessions where id=p_session for update;
 if not found or s.count_type<>'full' or s.status not in ('active','review') then
  return jsonb_build_object('ok',true,'added','[]'::jsonb);
 end if;
 new_round:=case when s.status='review' then s.active_round+1 else s.active_round end;
 with ins as (
  insert into public.stock_count_lines(session_id,article_id,sku,ean,title,group_name,subgroup_name,model,expected_qty,round,needs_recount)
  select p_session,c.id,c.sku,nullif(c.ean,''),c.title,c.article_group_name,c.article_subgroup_name,c.recognized_model,
   case s.location when 'gentbrugge' then a.stock_gentbrugge when 'oudenaarde' then a.stock_oudenaarde else a.stock_antwerpen end,
   new_round,true
  from public.erp_article_classified c join public.erp_articles a on a.id=c.id
  where not a.missing_from_erp
   and (s.group_id is null or c.article_group_id=s.group_id)
   and (s.subgroup_id is null or c.article_subgroup_id=s.subgroup_id)
   and (case s.location when 'gentbrugge' then a.stock_gentbrugge when 'oudenaarde' then a.stock_oudenaarde else a.stock_antwerpen end)>0
   and not exists(select 1 from public.stock_count_lines cl where cl.session_id=p_session and cl.article_id=c.id)
  returning article_id,sku,title
 )
 select coalesce(jsonb_agg(jsonb_build_object('article_id',article_id,'sku',sku,'title',title) order by sku),'[]'::jsonb),count(*) into added,n from ins;
 if n=0 then return jsonb_build_object('ok',true,'added','[]'::jsonb); end if;
 if s.status='review' then
  update public.stock_count_sessions set status='active',active_round=new_round,version=version+1 where id=p_session;
 else
  update public.stock_count_sessions set version=version+1 where id=p_session;
 end if;
 insert into public.stock_count_events(id,session_id,command,kind,round,actor,note,payload_hash,result)
 values(gen_random_uuid(),p_session,'scope_add','scope_add',new_round,p_actor,
  n||' nieuw'||case when n=1 then ' artikel' else 'e artikelen' end||' met voorraad toegevoegd aan de telling.',md5(added::text),
  jsonb_build_object('ok',true,'added',added));
 return jsonb_build_object('ok',true,'added',added);
end
$function$;

revoke all on function public.stock_count_sync_scope(uuid,text) from public, anon, authenticated;
grant execute on function public.stock_count_sync_scope(uuid,text) to service_role;
