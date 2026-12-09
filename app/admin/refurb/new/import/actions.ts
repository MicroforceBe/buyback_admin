'use server';
import {requireAccess} from '@/lib/security/access';
import {supabaseAdmin} from '@/lib/supabaseAdmin';
import {parseSupplierDeviceCsv} from '@/lib/supplierDeviceCsv';
import {parseSupplierDeviceList} from '@/lib/supplierDeviceList';
import {revalidatePath} from 'next/cache';
export async function importSupplierDeviceCsv(form:FormData):Promise<{id?:string;error?:string;uncertain?:boolean}>{
 const user = await requireAccess('refurb','write',false);
 try{
  // Twee leveranciersformaten: Device Details (CSV, met factuur en datum) en Device List (xlsx, factuur en datum ingevuld door de gebruiker).
  let parsed:{format:string;invoice:string;date:string;items:unknown[]};
  if(form.get('format')==='device_list_v1'){
   let rows:unknown;try{rows=JSON.parse(String(form.get('rows')||''));}catch{return {error:'Bestand kon niet gelezen worden.'};}
   const list=parseSupplierDeviceList(rows as unknown[][]);
   parsed={format:list.format,invoice:'',date:'',items:list.items};
  }else{
   const text=form.get('csv');if(typeof text!=='string')return {error:'Kies eerst een CSV-bestand.'};
   parsed=parseSupplierDeviceCsv(text);
  }
  // Olivier 9/12: receptiedatum en factuurnummer altijd zelf te kiezen (bij CSV voorgevuld uit het bestand).
  const invoice=String(form.get('invoice')??parsed.invoice).trim(),date=String(form.get('date')??parsed.date);
  if(!invoice||invoice.length>100)return {error:'Vul het factuurnummer van de leverancier in.'};
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||Number.isNaN(Date.parse(date+'T00:00:00Z')))return {error:'Vul een geldige receptiedatum in.'};
  parsed={...parsed,invoice,date};
  const request=String(form.get('request_id')||''),supplier=String(form.get('supplier_id')||''),nr=String(form.get('reception_number')||'').trim(),vat=String(form.get('vat_scheme')||'');
  const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if(!uuid.test(request)||!uuid.test(supplier)||!/^[A-Za-z0-9_-]{1,100}$/.test(nr)||!['margin','normal'].includes(vat))return {error:'Vul receptienummer, leverancier en btw-regeling in.'};
  const save=form.get('save_profile')==='1';if(save&&user.role!=='admin')return {error:'Alleen een admin kan een leveranciersformaat bewaren.'};
  const data={format:parsed.format,supplier_id:supplier,reception_number:nr,invoice:parsed.invoice,date:parsed.date,vat_scheme:vat,save_profile:save,items:parsed.items};
  const result=await supabaseAdmin.rpc('import_refurb_supplier_csv',{p_request:request,p_actor:user.email,p_data:data});
  if(result.error){const message=result.error.message;const messages:Record<string,string>={
   IMPORT_RECEPTION_EXISTS:'Dit receptienummer bestaat al. Open de bestaande receptie.',
   IMPORT_INVOICE_EXISTS:'Deze factuur bestaat al voor deze leverancier.',
   IMPORT_DEVICE_EXISTS:'Minstens één IMEI/SN staat al in een receptie. Er is niets geïmporteerd.',
   IMPORT_INITIAL_STATUS:'De beginstatus New is niet correct ingesteld. Er is niets geïmporteerd.',
   IMPORT_REPLAY_MISMATCH:'Deze aanvraag is gewijzigd. Vernieuw en controleer eerst de bestaande recepties.',
   IMPORT_PROFILE_ADMIN:'Alleen een admin kan een leveranciersformaat bewaren.',
   IMPORT_FORMAT:'Voor deze leverancier is een ander bestandsformaat ingesteld.'
  };const key=Object.keys(messages).find(k=>message.includes(k));if(key)return {error:messages[key]};
   return {error:'Geen importbevestiging ontvangen. Controleer eerst of de receptie bestaat voordat je opnieuw probeert.',uncertain:true};
  }
  if(typeof result.data!=='string'||!uuid.test(result.data))return {error:'Geen importbevestiging. Controleer de receptielijst.',uncertain:true};
  revalidatePath('/admin/refurb');revalidatePath('/admin/refurb/new/import');
  return {id:result.data};
 }catch(error){return {error:error instanceof Error&&/CSV|regel|bestand|Bestand|factuur|Device List|kolom|datum|Aantal|EUR|prijs|IMEI|Omschrijving|toestel|aanhaling/i.test(error.message)?error.message:'Import kon niet gecontroleerd worden. Er is geen bevestiging; controleer eerst de receptielijst.',uncertain:true};}
}
