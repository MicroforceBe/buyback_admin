// Leveranciersbestand "Device List" (xlsx, bv. 58583_device_list.xlsx), Olivier 9/12.
// Eén rij per toestel: Serial Number → IMEI/SN, Account Device Name → omschrijving,
// Final Remarketing Price (VAT 0%) → aankoopprijs, Quality Class → grading leverancier,
// Device Errors → fouten leverancier, Battery Capacity → batterij %.
// Factuurnummer en datum staan niet in het bestand: die vult de gebruiker in.
export const supplierDeviceListFormat='device_list_v1';
export type SupplierDeviceListItem={imei_sn:string;description:string;price_cents:number;supplier_grading:string|null;supplier_device_errors:string|null;battery_percentage:number|null};
const COLS={sn:'Serial Number',name:'Account Device Name',price:'Final Remarketing Price (VAT 0%)',grade:'Quality Class',errors:'Device Errors',battery:'Battery Capacity',keyboard:'Keyboard Layout',group:'Product Group'};
const leeg=(v:unknown)=>v==null||/^(-|n\/a|not selected|none)?$/i.test(String(v).trim());
const tekst=(v:unknown)=>leeg(v)?'':String(v).replace(/\s+/g,' ').trim();
function prijs(v:unknown,n:number){
 const s=typeof v==='number'?v.toFixed(2):String(v??'').trim().replace(',','.');
 if(!/^\d{1,7}(?:\.\d{1,9})?$/.test(s))throw Error('Ongeldige aankoopprijs (Final Remarketing Price) op regel '+n+'.');
 const cents=Math.round(Number(s)*100);if(!Number.isFinite(cents)||cents>2147483647)throw Error('Aankoopprijs te hoog op regel '+n+'.');
 return cents;
}
export function parseSupplierDeviceList(rows:unknown[][]){
 if(!Array.isArray(rows)||rows.length>2000)throw Error('Bestand is te groot (maximaal 1000 toestellen).');
 const header=(rows[0]||[]).map(v=>String(v??'').trim());
 const idx:Record<keyof typeof COLS,number>={} as never;
 for(const [k,name] of Object.entries(COLS) as [keyof typeof COLS,string][]){idx[k]=header.indexOf(name);if(idx[k]<0)throw Error('Dit bestand heeft niet het verwachte Device List-formaat (kolom "'+name+'" ontbreekt).');}
 const seen=new Set<string>();const items:SupplierDeviceListItem[]=[];
 rows.slice(1).forEach((r,i)=>{
  const n=i+2;const cel=(k:keyof typeof COLS)=>Array.isArray(r)?r[idx[k]]:undefined;
  const sn=tekst(cel('sn')).toUpperCase(),name=tekst(cel('name'));
  // Lege rijen en de totaalrij (=SUM onder de prijzen, zonder serienummer en toestel) overslaan.
  if(!sn&&!name)return;
  if(!/^[A-Za-z0-9-]{3,100}$/.test(sn)||seen.has(sn.toUpperCase()))throw Error('Ontbrekende, ongeldige of dubbele IMEI/SN op regel '+n+'.');seen.add(sn.toUpperCase());
  if(!name||name.length>1500)throw Error('Omschrijving (Account Device Name) ontbreekt of is te lang op regel '+n+'.');
  const kb=tekst(cel('keyboard')),laptop=/laptop/i.test(tekst(cel('group')));
  const description=laptop&&kb?name+' · toetsenbord '+kb:name;
  const grade=tekst(cel('grade')).slice(0,100)||null,errors=tekst(cel('errors')).slice(0,2000)||null;
  const b=/^(\d{1,3})\s*%?$/.exec(tekst(cel('battery')));const bat=b?Number(b[1]):null;
  items.push({imei_sn:sn,description,price_cents:prijs(cel('price'),n),supplier_grading:grade,supplier_device_errors:errors,battery_percentage:bat!=null&&bat>0&&bat<=100?bat:null});
 });
 if(!items.length||items.length>1000)throw Error('Een import bevat 1 tot 1000 toestellen.');
 // Olivier 9/12: gesorteerd op omschrijving, alfabetisch aflopend (Z → A); bij gelijke omschrijving op IMEI/SN.
 items.sort((x,y)=>y.description.localeCompare(x.description,'nl',{sensitivity:'base',numeric:true})||x.imei_sn.localeCompare(y.imei_sn));
 return {format:supplierDeviceListFormat,items,total_cents:items.reduce((s,x)=>s+x.price_cents,0)};
}
