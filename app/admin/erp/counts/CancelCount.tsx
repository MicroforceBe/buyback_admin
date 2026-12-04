'use client';
import {useState} from 'react';
import {useRouter} from 'next/navigation';
import {Trash2} from 'lucide-react';
import {countCommand} from './actions';

/** 4/12 (Olivier): telling annuleren vanuit het overzicht (alleen admin). Annuleren, niet wissen: de telling blijft onder "Geannuleerd". */
export default function CancelCount({sessionId,version,title}:{sessionId:string;version:number;title:string}){
 const router=useRouter(),[ask,setAsk]=useState(false),[busy,setBusy]=useState(false),[msg,setMsg]=useState('');
 async function go(){setBusy(true);setMsg('');try{const f=new FormData();f.set('session_id',sessionId);f.set('request_id',crypto.randomUUID());f.set('version',String(version));f.set('note','Geannuleerd vanuit het overzicht.');const r=await countCommand('cancel',f);if(r.ok){setAsk(false);router.refresh();}else setMsg(r.error||'Niet geannuleerd.');}catch{setMsg('Niet geannuleerd. Probeer opnieuw.');}finally{setBusy(false);}}
 if(!ask)return <button type="button" className="erp-button count-icon" title="Telling annuleren" aria-label={'Telling '+title+' annuleren'} onClick={()=>setAsk(true)}><Trash2 size={16} strokeWidth={1.8} aria-hidden="true"/></button>;
 return <div className="count-cancel"><span>Annuleren?</span><button type="button" className="erp-button count-danger" disabled={busy} onClick={()=>void go()}>{busy?'Bezig…':'Ja'}</button><button type="button" className="erp-button" disabled={busy} onClick={()=>setAsk(false)}>Nee</button>{msg&&<small>{msg}</small>}</div>;
}
