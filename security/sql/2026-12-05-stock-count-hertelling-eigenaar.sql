-- 5/12/2026 (Olivier): alleen de teller die de hertelling vroeg (zonder vraag: wie de telling startte) of een admin mag een vrijgegeven hertelling scannen.
do $$
declare d text:=pg_get_functiondef('public.stock_count_command(text,boolean,text,jsonb)'::regprocedure);
begin
 if position('     if l.round>1 and p_command=''scan'' and sn is null then raise exception ''stock_recount_serial''; end if;
' in d)=0 then raise exception 'patroon niet gevonden'; end if;
 d:=replace(d,'     if l.round>1 and p_command=''scan'' and sn is null then raise exception ''stock_recount_serial''; end if;
','     if l.round>1 and p_command=''scan'' and sn is null then raise exception ''stock_recount_serial''; end if;
     -- 5/12 (Olivier): een vrijgegeven hertelling doet de teller die ze vroeg (zonder vraag: wie de telling startte), of een admin.
     if l.round>1 and not coalesce(p_admin,false) and p_actor is distinct from coalesce((select e2.actor from public.stock_count_events e2 where e2.session_id=sid and e2.article_id=aid and e2.kind=''recount_request'' and e2.created_at<(select max(e3.created_at) from public.stock_count_events e3 where e3.session_id=sid and e3.article_id=aid and e3.kind=''recount'') and not exists(select 1 from public.stock_count_events e4 where e4.session_id=sid and e4.article_id=aid and e4.kind=''recount'' and e4.created_at>e2.created_at and e4.created_at<(select max(e5.created_at) from public.stock_count_events e5 where e5.session_id=sid and e5.article_id=aid and e5.kind=''recount'')) order by e2.created_at desc limit 1),s.created_by) then raise exception ''stock_recount_owner''; end if;
');
 execute d;
end $$;
