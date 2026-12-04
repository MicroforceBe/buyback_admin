'use client';
import {useMemo,useState} from 'react';
import {countLocations} from '@/lib/stockCounts';

export type ScopeGroup={id:string;name:string;subgroups:{id:string;name:string}[]};
/** Aantal SKU's met voorraad per winkel: sleutel 'all', 'g:<hoofdgroep-id>' of 's:<subgroep-id>'. */
export type ScopeCounts=Record<string,Record<string,number>>;

/**
 * 4/12 (Olivier): één keuzelijst "Wat tel je?" in plaats van hoofdgroep + subgroep. Toont per winkel alleen groepen
 * met voorraad, met het aantal SKU's. Een subgroep staat altijd onder zijn eigen hoofdgroep.
 */
export default function ScopeFields({groups,counts,sync}:{groups:ScopeGroup[];counts:ScopeCounts;sync:string|null}){
 const [location,setLocation]=useState('gentbrugge'),[scope,setScope]=useState('all');
 const n=(key:string)=>counts[location]?.[key]??0;
 const options=useMemo(()=>{
  const out:{value:string;label:string}[]=[{value:'all',label:`Alles in de winkel (${counts[location]?.all??0} SKU’s)`}];
  for(const g of groups){
   if(!(counts[location]?.['g:'+g.id]))continue;
   out.push({value:'g:'+g.id,label:`${g.name} — alles (${counts[location]['g:'+g.id]})`});
   for(const s of g.subgroups)if(counts[location]?.['s:'+s.id])out.push({value:'s:'+s.id,label:`   ${s.name} (${counts[location]['s:'+s.id]})`});
  }
  return out;
 },[groups,counts,location]);
 const chosen=options.some(o=>o.value===scope)?scope:'all';
 const sub=chosen.startsWith('s:')?chosen.slice(2):'';
 const group=chosen.startsWith('g:')?chosen.slice(2):sub?groups.find(g=>g.subgroups.some(s=>s.id===sub))?.id??'':'';
 return <>
  <label>Stap 1 · Winkel<select name="location" value={location} onChange={e=>setLocation(e.target.value)}>{Object.entries(countLocations).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
  <label>Stap 2 · Wat ga je tellen?<select value={chosen} onChange={e=>setScope(e.target.value)}>{options.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
  <input type="hidden" name="group_id" value={group}/><input type="hidden" name="subgroup_id" value={sub}/>
  <p className="count-muted" style={{gridColumn:'1/-1'}}>Laatste voorraadsync ERP voor {countLocations[location as keyof typeof countLocations]}: <b>{sync?new Intl.DateTimeFormat('nl-BE',{timeZone:'Europe/Brussels',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(sync)):'onbekend'}</b>. Die voorraad wordt bij de start vastgelegd als verwachte voorraad.</p>
  {chosen!=='all'&&n(chosen)===0&&<p className="count-alert">Deze keuze heeft geen voorraad in deze winkel.</p>}
 </>;
}
