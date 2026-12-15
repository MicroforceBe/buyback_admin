import JsBarcode from 'jsbarcode';

export type ProductLabel = { sku: string; title: string | null; serial?: string; extraSerial?: string; battery?: string; grade?: string; omitEmptyBattery?: boolean; vatMargin: boolean | null };
export const labelSize = { width: 89, height: 36, dpi: 300, barcodeWidth: 64, quietModules: 10 } as const;
// Keep a 1 mm page reserve against driver/pixel rounding and 2.5 mm inside
// the artwork. Flow content at the exact roll size can paginate a blank label.
export const labelStyles = `
.label-sheet,.label-sheet *{box-sizing:border-box}
.label-sheet{width:88mm;height:35mm;margin:0;padding:0;background:#fff;color:#000;overflow:hidden}
.label-card{width:88mm;height:35mm;padding:2.5mm;display:grid;grid-template-columns:minmax(0,1fr) 17mm;gap:2mm;font-family:Arial,Helvetica,sans-serif;background:#fff;color:#000}
.label-main{min-width:0;display:grid;grid-template-rows:6.3mm 9mm 9mm 2mm;row-gap:1mm}
.label-model{font-size:7.2pt;font-weight:700;line-height:1.12;overflow:hidden;overflow-wrap:anywhere;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2}
.label-line{min-width:0;overflow:hidden}
.label-caption{font-size:6.3pt;line-height:2.5mm;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.label-caption strong{font-weight:700}
.label-barcode{display:block;max-width:none;flex:none}
.label-footer{font-size:5.3pt;line-height:2mm;border-top:.15mm solid #000;padding-top:.2mm;display:flex;justify-content:space-between;gap:2mm;white-space:nowrap;overflow:hidden}
.label-extra{min-width:0;overflow:hidden;text-overflow:ellipsis}
.label-extra strong{font-weight:700}
.label-side{min-height:0;border-left:.15mm solid #000;padding-left:1.5mm;padding-right:1.5mm;padding-bottom:1mm;display:flex;flex-direction:column;justify-content:space-between;min-width:0}
.label-brand{font-size:4.7pt;font-weight:800;letter-spacing:.04mm;line-height:3mm;white-space:nowrap}
.label-side-caption{font-size:5.5pt;line-height:2.5mm}
.label-side-value{font-size:10pt;font-weight:700;line-height:4mm;overflow-wrap:anywhere}
.label-ce{display:block;width:7mm;height:5mm;align-self:flex-start;flex-shrink:0}
@page{size:89mm 36mm;margin:0}
@media print{html,body{width:89mm;height:35mm;margin:0!important;padding:0!important;overflow:hidden}body{-webkit-print-color-adjust:exact;print-color-adjust:exact}.label-sheet{position:absolute;top:0;left:0;margin:0!important;break-before:auto;break-after:auto}.label-card{overflow:hidden}}
`;
// Exact filled paths from the European Commission CE.ai artwork (lettre layer).
// Source: https://single-market-economy.ec.europa.eu/single-market/goods/ce-marking_en
// Keep the original 840:600 proportions; inline vector avoids font and image-loading dependencies.
const ceMarkSvg = '<svg xmlns="http://www.w3.org/2000/svg" class="label-ce" width="7mm" height="5mm" viewBox="0 0 840 600" role="img" aria-label="CE-markering"><g transform="translate(-111 749) scale(1 -1)" fill="#000"><path d="M 951.00 150.48 L 951.00 241.13 C 941.20 239.72 931.19 239.00 921.00 239.00 C 820.46 239.00 736.43 309.64 715.83 404.00 L 891.00 404.00 L 891.00 494.00 L 715.83 494.00 C 736.43 588.36 820.46 659.00 921.00 659.00 C 931.19 659.00 941.20 658.28 951.00 656.88 L 951.00 747.52 C 941.13 748.50 931.13 749.00 921.00 749.00 C 755.31 749.00 621.00 614.69 621.00 449.00 C 621.00 283.31 755.31 149.00 921.00 149.00 C 931.13 149.00 941.13 149.50 951.00 150.48 Z"/><path d="M 111.00 449.00 C 111.00 283.31 245.31 149.00 411.00 149.00 C 421.81 149.00 432.49 149.57 443.00 150.68 L 443.00 241.42 C 432.57 239.82 421.88 239.00 411.00 239.00 C 295.02 239.00 201.00 333.02 201.00 449.00 C 201.00 564.98 295.02 659.00 411.00 659.00 C 421.88 659.00 432.57 658.18 443.00 656.58 L 443.00 747.32 C 432.49 748.43 421.81 749.00 411.00 749.00 C 245.31 749.00 111.00 614.69 111.00 449.00 Z"/></g></svg>';
export function escapeLabelText(value: unknown) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]!));
}
export function barcodeGeometry(raw: string) {
  const value = raw.trim();
  if (!value) return null;
  if (!/^[\x20-\x7e]+$/.test(value)) throw new Error('SKU of serienummer bevat tekens die niet in een CODE128-barcode passen.');
  const encoded: {encodings?: Array<{data:string}>} = {};
  JsBarcode(encoded as any, value, {format:'CODE128',displayValue:false});
  const bits=(encoded.encodings ?? []).map(part=>part.data).join('');
  if (!bits || !/^[01]+$/.test(bits)) throw new Error('Barcode kon niet worden opgebouwd.');
  const modules=bits.length+labelSize.quietModules*2;
  const moduleDots=Math.min(4,Math.floor((labelSize.barcodeWidth/25.4*labelSize.dpi)/modules));
  if(moduleDots<2) throw new Error('SKU of serienummer is te lang voor een goed leesbare barcode op dit label.');
  const heightDots=71;
  const widthDots=modules*moduleDots;
  const runs:Array<{x:number;width:number}>=[];
  for(let index=0;index<bits.length;){
    if(bits[index]==='0'){index++;continue;}
    const start=index;while(index<bits.length&&bits[index]==='1')index++;
    runs.push({x:(start+labelSize.quietModules)*moduleDots,width:(index-start)*moduleDots});
  }
  return {widthDots,heightDots,moduleDots,quietDots:labelSize.quietModules*moduleDots,widthMm:widthDots/labelSize.dpi*25.4,heightMm:heightDots/labelSize.dpi*25.4,runs};
}
function barcodeMarkup(value: string) {
  const geometry=barcodeGeometry(value);
  if(!geometry)return '';
  return `<svg xmlns="http://www.w3.org/2000/svg" class="label-barcode" width="${geometry.widthMm.toFixed(4)}mm" height="${geometry.heightMm.toFixed(4)}mm" viewBox="0 0 ${geometry.widthDots} ${geometry.heightDots}" shape-rendering="crispEdges" role="img" aria-label="${escapeLabelText(value)}"><rect width="${geometry.widthDots}" height="${geometry.heightDots}" fill="#fff"/>${geometry.runs.map(run=>`<rect x="${run.x}" y="0" width="${run.width}" height="${geometry.heightDots}" fill="#000"/>`).join('')}</svg>`;
}
export function titleGrade(title: string | null) {
  const grade = title?.match(/(?:^|[\s\-_/])([345]\*+)(?:M)?(?=$|[\s\-_/])|(?:^|[\s\-_/])(NIEUW|NEW|OEM|PREMIUM|GRADE\s+[ABC])(?=$|[\s\-_/])/i);
  return grade?.[1] ? grade[1].slice(0, 2) : grade?.[2]?.toUpperCase() ?? '';
}
export function renderProductLabel(data: ProductLabel) {
  const sku=data.sku.trim(),serial=data.serial?.trim() ?? '';
  const extraRaw=data.extraSerial?.trim() ?? '';
  const extra=extraRaw && extraRaw!==serial ? extraRaw : '';
  if(!sku)throw new Error('Een SKU is nodig om het label te printen.');
  const grade=(data.grade?.trim() || titleGrade(data.title) || '—').replace(/^GRADE\s+/i,'');
  const battery=data.battery?.trim() ?? '';
  if(battery && (!/^\d{1,3}$/.test(battery) || Number(battery)>100))throw new Error('Batterij moet een geheel percentage van 0 tot 100 zijn.');
  const vat=data.vatMargin===true?'Margin VAT':data.vatMargin===false?'Normal VAT':'BTW-regeling onbekend';
  return `<div class="label-sheet"><article class="label-card" aria-label="Productlabel"><div class="label-main"><div class="label-model">${escapeLabelText(data.title?.trim() || sku)}</div><div class="label-line"><div class="label-caption"><strong>SKU</strong> · ${escapeLabelText(sku)}</div>${barcodeMarkup(sku)}</div><div class="label-line"><div class="label-caption"><strong>IMEI / SN</strong> · ${escapeLabelText(serial || '—')}</div>${barcodeMarkup(serial)}</div><div class="label-footer"><span>${escapeLabelText(vat)}</span>${extra ? `<span class="label-extra"><strong>SN</strong> · ${escapeLabelText(extra)}</span>` : ''}</div></div><div class="label-side"><div class="label-brand">MICROFORCE</div><div><div class="label-side-caption">Grade</div><div class="label-side-value">${escapeLabelText(grade)}</div></div>${battery || !data.omitEmptyBattery ? `<div><div class="label-side-caption">Battery</div><div class="label-side-value">${escapeLabelText(battery?battery+'%':'—')}</div></div>` : ''}${ceMarkSvg}</div></article></div>`;
}

