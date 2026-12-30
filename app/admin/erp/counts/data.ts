import 'server-only';
import {supabaseAdmin} from '@/lib/supabaseAdmin';
import type {CountLine,LineNote} from '@/lib/stockCounts';
async function rows(table:string,columns:string,id:string){const all:any[]=[];for(let start=0;;start+=500){const {data,error}=await supabaseAdmin.from(table).select(columns).eq('session_id',id).order(table==='stock_count_lines'?'sku':'id').range(start,start+499);if(error)throw Error('De telling kon niet volledig worden geladen.');all.push(...(data??[]));if(!data||data.length<500)return all;}}
export async function countSessions(page:number,location:string,status:string){let q=supabaseAdmin.from('stock_count_sessions').select('*',{count:'exact'});if(['gentbrugge','oudenaarde','antwerpen'].includes(location))q=q.eq('location',location);if(['active','review','approved','cancelled'].includes(status))q=q.eq('status',status);else q=q.neq('status','cancelled');/* 4/12 (Olivier): geannuleerde tellingen niet in de lijst, wel via de filter Geannuleerd. */const {data,error,count}=await q.order('created_at',{ascending:false}).order('id').range((page-1)*25,page*25-1);if(error)throw Error('Tellingen konden niet worden geladen.');return {sessions:data??[],count:count??0};}
/** 29/12 (Olivier): nieuwe artikelen met voorraad die na de start in de groep bijkomen, vanzelf aan een volledige telling toevoegen. */
export async function syncCountScope(id:string,actor:string){const {data,error}=await supabaseAdmin.rpc('stock_count_sync_scope',{p_session:id,p_actor:actor});if(error)return [];return ((data as any)?.added??[]) as {article_id:string;sku:string;title:string}[];}
/** 29/12: artikelen die later aan de telling werden toegevoegd (gebeurtenissen van soort scope_add). */
async function addedArticles(id:string){const out=new Set<string>();const {data,error}=await supabaseAdmin.from('stock_count_events').select('result').eq('session_id',id).eq('kind','scope_add').limit(1000);if(error)return out;for(const e of data??[])for(const a of ((e.result as any)?.added??[]))if(a?.article_id)out.add(a.article_id);return out;}
export async function countDetail(id:string){const [s,lines,zones,issues,events]=await Promise.all([supabaseAdmin.from('stock_count_sessions').select('*').eq('id',id).maybeSingle(),rows('stock_count_lines','article_id,sku,ean,title,group_name,subgroup_name,model,expected_qty,counted_qty,round,needs_recount,review_qty,review_missing',id),rows('stock_count_zones','id,name,assigned_to,status,scan_count',id),rows('stock_count_open_issues','id,code,actor,zone_id,created_at',id),supabaseAdmin.from('stock_count_events').select('id,kind,actor,created_at,note,quantity,serial,code,article_id,round,result').eq('session_id',id).order('created_at',{ascending:false}).limit(40)]);if(s.error||events.error)throw Error('De telling kon niet volledig worden geladen.');return {session:s.data,lines:lines as CountLine[],zones,issues,events:events.data??[],notes:await lineNotes(id),rounds:await roundCounts(id),recounts:await recountInfo(id),serialFlags:await serialFlags(id),added:await addedArticles(id)};}
/** Laatste opmerking per artikel (gebeurtenissen van soort line_note, 4/12). */
async function lineNotes(id:string){const notes:Record<string,LineNote>={};for(let start=0;;start+=1000){const {data,error}=await supabaseAdmin.from('stock_count_events').select('article_id,note,actor,created_at').eq('session_id',id).eq('kind','line_note').order('created_at').order('id').range(start,start+999);if(error)throw Error('De telling kon niet volledig worden geladen.');for(const r of data??[])if(r.article_id&&r.note)notes[r.article_id]={note:r.note,actor:r.actor,created_at:r.created_at};if(!data||data.length<1000)return notes;}}

/** 4/12: keuzelijst "Wat tel je?": actieve hoofdgroepen met subgroepen en het aantal SKU's met voorraad per winkel. */
export async function countScopes(){
 const {data:groupRows,error:ge}=await supabaseAdmin.from('erp_article_groups').select('id,parent_id,name,active').eq('active',true).order('name');
 if(ge)throw Error('Groepen konden niet worden geladen.');
 const stock:{id:string;stock_gentbrugge:number|null;stock_oudenaarde:number|null;stock_antwerpen:number|null}[]=[];
 for(let start=0;;start+=1000){const {data,error}=await supabaseAdmin.from('erp_articles').select('id,stock_gentbrugge,stock_oudenaarde,stock_antwerpen').eq('missing_from_erp',false).or('stock_gentbrugge.gt.0,stock_oudenaarde.gt.0,stock_antwerpen.gt.0').order('id').range(start,start+999);if(error)throw Error('Voorraad kon niet worden geladen.');stock.push(...(data??[]));if(!data||data.length<1000)break;}
 const cls=new Map<string,{g:string|null;s:string|null}>();
 for(let i=0;i<stock.length;i+=200){const {data,error}=await supabaseAdmin.from('erp_article_classified').select('id,article_group_id,article_subgroup_id').in('id',stock.slice(i,i+200).map(r=>r.id));if(error)throw Error('Indeling kon niet worden geladen.');for(const r of data??[])cls.set(r.id,{g:r.article_group_id,s:r.article_subgroup_id});}
 const counts:Record<string,Record<string,number>>={gentbrugge:{},oudenaarde:{},antwerpen:{}};
 for(const r of stock){const c=cls.get(r.id);if(!c)continue;for(const loc of ['gentbrugge','oudenaarde','antwerpen'] as const){if(!((r as any)['stock_'+loc]>0))continue;const m=counts[loc];m.all=(m.all??0)+1;if(c.g)m['g:'+c.g]=(m['g:'+c.g]??0)+1;if(c.s)m['s:'+c.s]=(m['s:'+c.s]??0)+1;}}
 const rows=groupRows??[];
 const groups=rows.filter(g=>!g.parent_id).map(g=>({id:g.id,name:g.name,subgroups:rows.filter(s=>s.parent_id===g.id).map(s=>({id:s.id,name:s.name}))}));
 return {groups,counts};
}

/** 4/12 (Olivier): moment van de laatste voorraadsync uit het ERP (één bestand voor de 3 winkels; elke sync zet updated_at op alle artikelen). */
export async function lastErpSync():Promise<string|null>{const {data,error}=await supabaseAdmin.from('erp_articles').select('updated_at').eq('missing_from_erp',false).order('updated_at',{ascending:false}).limit(1).maybeSingle();if(error)return null;return data?.updated_at??null;}
export function minutesAgo(iso:string|null){if(!iso)return null;return Math.max(0,Math.round((Date.now()-new Date(iso).getTime())/60000));}

/** 4/12 (Olivier, vier-ogenprincipe): per artikel en telronde wat iemand telde (scans min ongedaan gemaakt; nul = 0). */
async function roundCounts(id:string){
 const out:Record<string,{round:number;actor:string;qty:number}[]>={};const acc=new Map<string,{article:string;round:number;actor:string;qty:number}>();
 for(let start=0;;start+=1000){const {data,error}=await supabaseAdmin.from('stock_count_events').select('article_id,round,actor,quantity,kind').eq('session_id',id).in('kind',['scan','undo','zero']).order('created_at').order('id').range(start,start+999);if(error)throw Error('De telling kon niet volledig worden geladen.');
  for(const e of data??[]){if(!e.article_id||!e.round)continue;const k=e.article_id+'|'+e.round+'|'+e.actor;const a=acc.get(k)??{article:e.article_id,round:e.round,actor:e.actor,qty:0};a.qty+=e.quantity??0;acc.set(k,a);}
  if(!data||data.length<1000)break;}
 for(const a of acc.values())(out[a.article]??=[]).push({round:a.round,actor:a.actor,qty:a.qty});
 for(const k in out)out[k].sort((x,y)=>x.round-y.round);
 return out;
}

export type RecountInfo={requested?:{actor:string;note:string|null;at:string};released?:{actor:string;note:string|null;at:string;round:number|null;owner:string|null}};
/** 5/12 (Olivier): gevraagde en vrijgegeven hertellingen per artikel. Een vraag is open zolang er nadien geen vrijgave kwam. */
async function recountInfo(id:string){
 const out:Record<string,RecountInfo>={};
 const {data,error}=await supabaseAdmin.from('stock_count_events').select('article_id,kind,actor,note,round,created_at').eq('session_id',id).in('kind',['recount_request','recount']).order('created_at').order('id').limit(5000);
 if(error)throw Error('De telling kon niet volledig worden geladen.');
 for(const e of data??[]){if(!e.article_id)continue;const r=out[e.article_id]??={};if(e.kind==='recount_request')r.requested={actor:e.actor,note:e.note,at:e.created_at};else{r.released={actor:e.actor,note:e.note,at:e.created_at,round:e.round,owner:r.requested?.actor??e.actor};delete r.requested;}}
 return out;
}

/** 5/12 (Olivier): scans in een hertelling met een IMEI/SN dat niet bij de SKU hoort, die nog niet door een admin beoordeeld zijn.
 * 30/12 (Olivier): een IMEI/SN uit een afgehandelde buyback met dezelfde SKU is wel juist (zelfde regel als bij goedkeuren). */
async function serialFlags(id:string){
 const flags:Record<string,{serial:string,text:string}[]>={};
 const {data,error}=await supabaseAdmin.from('stock_count_events').select('article_id,kind,note,serial,result,created_at').eq('session_id',id).in('kind',['scan','line_note']).order('created_at').order('id').limit(10000);
 if(error)throw Error('De telling kon niet volledig worden geladen.');
 for(const e of data??[]){if(!e.article_id)continue;
  if(e.kind==='scan'&&typeof e.note==='string'&&e.note.startsWith('SN-controle:'))(flags[e.article_id]??=[]).push({serial:String(e.serial??'').trim().toUpperCase(),text:e.note.replace('SN-controle: ','')});
  else if(e.kind==='line_note'&&(e.result as any)?.admin===true)delete flags[e.article_id];}
 const serials=[...new Set(Object.values(flags).flat().map(f=>f.serial).filter(Boolean))];
 const ok=new Set<string>();
 if(serials.length){
  const [{data:leads,error:le},{data:lines,error:li}]=await Promise.all([
   supabaseAdmin.from('buyback_leads').select('imei_sn,sku').in('imei_sn',serials).eq('status','done'),
   supabaseAdmin.from('stock_count_lines').select('article_id,sku').eq('session_id',id).in('article_id',Object.keys(flags))]);
  if(le||li)throw Error('De telling kon niet volledig worden geladen.');
  const skuOf=new Map((lines??[]).map(l=>[l.article_id as string,String(l.sku)]));
  const pairs=new Set((leads??[]).map(b=>String(b.imei_sn).trim().toUpperCase()+'|'+String(b.sku)));
  for(const [aid,list] of Object.entries(flags))for(const f of list)if(pairs.has(f.serial+'|'+skuOf.get(aid)))ok.add(aid+'|'+f.serial);
 }
 const out:Record<string,string[]>={};
 for(const [aid,list] of Object.entries(flags)){const rest=list.filter(f=>!ok.has(aid+'|'+f.serial)).map(f=>f.text);if(rest.length)out[aid]=rest;}
 return out;
}
