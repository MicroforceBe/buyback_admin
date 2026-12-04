-- 4/12/2026 (Olivier): opmerking verplicht waar geteld (niet geteld = 0) afwijkt van de ERP-voorraad bij controle
-- (review_qty), niet meer van de startvoorraad. Een tijdens de telling al rechtgezette ERP-voorraad telt dus als in orde.
do $$
declare d text:=pg_get_functiondef('public.stock_count_command(text,boolean,text,jsonb)'::regprocedure); o1 text;
begin
 o1:='coalesce(cl.counted_qty,0)<>coalesce(cl.expected_qty,0) and not exists';
 if position(o1 in d)=0 then raise exception 'patroon niet gevonden'; end if;
 d:=replace(d,o1,'coalesce(cl.counted_qty,0)<>coalesce(cl.review_qty,0) and not exists');
 d:=replace(d,'elke SKU waar geteld (niet geteld = 0) afwijkt van de startvoorraad heeft een opmerking nodig.','elke SKU waar geteld (niet geteld = 0) afwijkt van de ERP-voorraad bij controle heeft een opmerking nodig.');
 execute d;
end $$;
