'use client';
import {formatPcDate} from '@/lib/pcDate';
import { userName } from "@/lib/userName";
import LocalDate from '@/app/admin/LocalDate';
import Link from 'next/link';
import {useState} from 'react';
import {distributionLocations,workCompare,workMatches,type DistributionList,type WorkSort} from '@/lib/erpDistribution';
import SortHeader from './SortHeader';
export default function DistributionLists({lists}:{lists:DistributionList[]}){
 const [q,setQ]=useState(''),[state,setState]=useState('open'),[sort,setSort]=useState<WorkSort>({key:'Aangemaakt',direction:'desc'});
 const value=(l:DistributionList,key:string):unknown=>({'Lijst':l.code,'Van':distributionLocations[l.source],'Naar':distributionLocations[l.destination],'SKU’s':l.lines.length,'Stuks':l.lines.reduce((s,r)=>s+r.quantity,0),'Aangemaakt':l.created_at,'Door':l.created_by,'Status':l.state==='open'?'Open':'Gearchiveerd'} as Record<string,unknown>)[key];
 const shown=lists.filter(l=>(state==='all'||l.state===state)&&workMatches([l.code,distributionLocations[l.source],distributionLocations[l.destination],l.created_by,l.notes,formatPcDate(l.created_at,typeof navigator==='undefined'?'nl-NL':Intl.DateTimeFormat().resolvedOptions().locale),...l.lines.flatMap(r=>[r.sku,r.title,r.model])],q)).sort((a,b)=>workCompare(value(a,sort.key),value(b,sort.key),sort.direction)||a.id.localeCompare(b.id));
 return <section className="distribution-card" id="verzendlijsten"><div className="distribution-heading"><div><h2>Verzendlijsten per winkel</h2><p>Open lijsten tellen als gepland. Archiveer na verwerking en ERP-synchronisatie. Dit is geen verzendbevestiging.</p></div></div><div className="distribution-filters"><label>Zoek in verzendlijsten<input value={q} maxLength={200} onChange={e=>setQ(e.target.value)} placeholder="Lijst, SKU, model, winkel of medewerker…"/></label><label>Status<select value={state} onChange={e=>setState(e.target.value)}><option value="open">Open planning</option><option value="archived">Laatste 30 gearchiveerd</option><option value="all">Alles</option></select></label><span>{shown.length} lijsten</span></div>
 <div className="distribution-table"><table><thead><tr>{['Lijst','Van','Naar','SKU’s','Stuks','Aangemaakt','Door','Status'].map(key=><SortHeader key={key} label={key} field={key} sort={sort} onChange={k=>setSort({key:k,direction:sort.key===k&&sort.direction==='asc'?'desc':'asc'})}/>)}</tr></thead><tbody>{shown.map(l=><tr key={l.id}><td><Link href={'/admin/erp/distribution/'+l.id}>{l.code} →</Link></td><td>{distributionLocations[l.source]}</td><td>{distributionLocations[l.destination]}</td><td>{l.lines.length}</td><td>{l.lines.reduce((s,r)=>s+r.quantity,0)}</td><td>{<LocalDate value={l.created_at} withTime timeZone="Europe/Brussels"/>}</td><td>{userName(l.created_by)}</td><td>{l.state==='open'?'Open':'Gearchiveerd'}</td></tr>)}</tbody></table></div>{!shown.length&&<p>Geen lijsten voor deze selectie.</p>}</section>;
}
