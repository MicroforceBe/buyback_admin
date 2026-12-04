'use server';
import {requireAccess} from '@/lib/security/access';
import {supabaseAdmin} from '@/lib/supabaseAdmin';
import {revalidatePath} from 'next/cache';
import {countInput,countError,adminCountCommands,countLocations,type CountResult} from '@/lib/stockCounts';
import {uuidPattern} from '@/lib/erpArticleProfile';
export async function countCommand(command:string,form:FormData):Promise<CountResult>{
 const user = await requireAccess('erp','write',adminCountCommands.has(command));
 if(command==='create')await autoName(form,user.email);
 const input=countInput(command,form);if('error' in input)return {ok:false,definitive:true,error:input.error};
 // 4/12 (Olivier): per ongeluk een IMEI/SN gescand in plaats van het SKU-label? Stel de SKU voor uit de recepties, of meld "SKU niet gevonden".
 let serialLooking=false;
 if(command==='scan'&&!input.payload.article_id&&!input.payload.serial){
  const hit=await serialToSku(String(input.payload.session_id),String(input.payload.code));
  if(hit&&typeof hit==='object')return hit.result;
  serialLooking=!!hit;
 }
 try{
  const {data,error}=await supabaseAdmin.rpc('stock_count_command',{p_actor:user.email,p_admin:user.role==='admin',p_command:command,p_payload:input.payload});
  if(error)return {ok:false,definitive:/stock_/.test(error.message)||error.code==='23505',error:countError(error.message,error.code)};
  if(!data||typeof data.ok!=='boolean')return {ok:false,error:'Opslag kon niet worden bevestigd. Probeer opnieuw.'};
  revalidatePath('/admin/erp/counts');revalidatePath('/admin/erp/counts/'+input.payload.session_id);
  const res=data as CountResult;
  if(serialLooking&&!res.ok&&res.issue_id&&!res.candidates?.length)res.error='SKU niet gevonden: dit serienummer of IMEI staat niet in onze recepties. Scan het SKU-label van het toestel.';
  return res;
 }catch{return {ok:false,error:'Opslag kon niet worden bevestigd. Je invoer blijft staan; probeer opnieuw.'};}
}
export async function lookupCount(sessionId:string,code:string):Promise<CountResult>{
 await requireAccess('erp','write',false);
 if(!uuidPattern.test(sessionId)||!code.trim()||code.length>128||/[\x00-\x1f\x7f]/.test(code))return {ok:false,error:'Scan een geldige EAN of SKU.'};
 try{
  const {data:session,error:sessionError}=await supabaseAdmin.from('stock_count_sessions').select('status').eq('id',sessionId).maybeSingle();
  if(sessionError||!session||session.status!=='active')return {ok:false,error:'De telling is niet meer actief. Vernieuw de pagina.'};
  const results=await Promise.all(['sku','ean'].map(field=>supabaseAdmin.from('stock_count_lines').select('article_id,sku,title').eq('session_id',sessionId).eq(field,code.trim()).limit(21)));
  if(results.some(r=>r.error))return {ok:false,error:'Artikelcontrole is tijdelijk niet beschikbaar.'};
  const candidates=[...new Map(results.flatMap(r=>r.data??[]).map(r=>[r.article_id,r])).values()];
  return {ok:true,candidates};
 }catch{return {ok:false,error:'Artikelcontrole is tijdelijk niet beschikbaar.'};}
}

/** Gescande code die geen SKU of EAN van deze telling is: zoek ze als IMEI/SN in de recepties.
 *  Geeft {result} terug als de code een gekend serienummer is (SKU voorstellen), true als de code eruitziet als een
 *  serienummer maar onbekend is (dan registreert de telling een melding met de tekst "SKU niet gevonden"), anders null. */
async function serialToSku(sessionId:string,code:string):Promise<{result:CountResult}|true|null>{
 const c=code.trim().toUpperCase();
 if(!/^[A-Z0-9-]{6,64}$/.test(c))return null;
 try{
  const own=await Promise.all(['sku','ean'].map(f=>supabaseAdmin.from('stock_count_lines').select('article_id',{count:'exact',head:true}).eq('session_id',sessionId).eq(f,code.trim())));
  if(own.some(r=>r.error)||own.some(r=>(r.count??0)>0))return null;
  const found=await Promise.all(['imei_sn','manual_sn'].flatMap(f=>[c,code.trim()].filter((v,i,a)=>a.indexOf(v)===i).map(v=>supabaseAdmin.from('refurb_reception_items').select('sku').eq(f,v).limit(5))));
  if(found.some(r=>r.error))return null;
  const skus=[...new Set(found.flatMap(r=>r.data??[]).map(r=>String(r.sku||'').trim()).filter(Boolean))];
  if(!skus.length)return true;
  const {data:lines,error}=await supabaseAdmin.from('stock_count_lines').select('article_id,sku,title').eq('session_id',sessionId).in('sku',skus).limit(5);
  if(error)return null;
  if(lines&&lines.length===1){const l=lines[0];return {result:{ok:false,definitive:true,error:`Dit is een serienummer of IMEI. Het hoort bij SKU ${l.sku}${l.title?' · '+l.title:''}.`,serial_hit:{serial:c,article_id:l.article_id,sku:l.sku,title:l.title}}};}
  return {result:{ok:false,definitive:true,error:`Dit serienummer of IMEI hoort bij SKU ${skus.join(', ')}, maar die SKU valt niet onder deze telling. Scan het SKU-label of leg het toestel apart.`}};
 }catch{return null;}
}

/** 4/12 (Olivier): naam van een nieuwe telling = winkel + wat je telt + datum en uur; eerste telzone = voornaam. */
async function autoName(form:FormData,email:string){
 const loc=String(form.get('location')||'');const label=(countLocations as Record<string,string>)[loc]??loc;
 const ids=['subgroup_id','group_id'].map(k=>String(form.get(k)||'')).filter(v=>uuidPattern.test(v));
 let wat='Alles';
 if(ids.length){const {data}=await supabaseAdmin.from('erp_article_groups').select('name').eq('id',ids[0]).maybeSingle();if(data?.name)wat=data.name;}
 const nu=new Intl.DateTimeFormat('nl-BE',{timeZone:'Europe/Brussels',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).formatToParts(new Date());
 const d=(t:string)=>nu.find(p=>p.type===t)?.value??'';
 if(!String(form.get('title')||'').trim())form.set('title',`${label} ${wat} ${d('day')}-${d('month')}-${d('year')} ${d('hour')}:${d('minute')}`.slice(0,150));
 if(!String(form.get('zone')||'').trim()){const first=(email.split('@')[0]||'').split(/[._+-]/)[0]||'Zone 1';form.set('zone',first.charAt(0).toLocaleUpperCase('nl-BE')+first.slice(1).toLocaleLowerCase('nl-BE'));}
}
