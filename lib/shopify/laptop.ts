// Windows laptops: model fiche (metaobject mf_laptop_model) and the fields a first-of-its-model laptop
// cannot copy from a product of the same model (Olivier, 19/12). Pure.
import type { MetafieldValue } from '@/lib/shopify/enrich';

/** Tag on a laptop whose model has no fiche yet, so a new model is noticed (Olivier, 19/12). */
export const NO_MODEL_FICHE_TAG = 'geen-modelfiche';
export const LAPTOP_FICHE_TYPE = 'mf_laptop_model';

/** True for a Windows laptop (category tag or attribute set from the ERP). */
export function isLaptop(tags: string[]): boolean {
  return tags.some(t => t === 'cat_Laptop' || /^attribute_set_code_laptop/i.test(t));
}

/** Model name as the theme shows it (snippets/mf-lap-naam): the title up to the processor. */
export function laptopModelName(title: string): string {
  const out: string[] = [];
  for (const w of title.trim().split(/\s+/)) {
    const wd = w.toLowerCase();
    if (['i3', 'i5', 'i7', 'i9'].includes(wd.slice(0, 2)) || wd === 'ultra' || wd === 'xeon') break;
    out.push(w);
  }
  return out.length ? out.join(' ') : title.trim();
}

/** Shopify handle of the model fiche: "Dell Latitude 7440" -> "dell-latitude-7440". */
export function laptopFicheHandle(title: string): string {
  return laptopModelName(title).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/** "Intel Core i7-1355U" / "i7-12700H" -> "Intel Core i7"; "Intel Core Ultra 7 165H" -> "Intel Core Ultra 7". */
export function processorFamily(model: string | null | undefined): string | null {
  const m = (model ?? '').toLowerCase();
  const ultra = m.match(/\bultra\s*([579])\b/);
  if (ultra) return `Intel Core Ultra ${ultra[1]}`;
  const core = m.match(/\bi([3579])[-\s]/) ?? m.match(/\bi([3579])$/);
  if (core) return `Intel Core i${core[1]}`;
  if (/\bxeon\b/.test(m)) return 'Intel Xeon';
  return null;
}

/** Screen size from the title (13.3", 14", 15.6", 16") in the shop's notation: "40,64 cm (16\")". */
export function displayDiagonal(title: string): string | null {
  const m = title.match(/\b(1[0-8](?:[.,]\d)?)\s*(?:"|''|inch\b)/i);
  if (!m) return null;
  const inch = Number(m[1].replace(',', '.'));
  if (!Number.isFinite(inch)) return null;
  const nl = (n: number, d: number) => n.toFixed(d).replace('.', ',');
  return `${nl(inch * 2.54, 2)} cm (${String(inch).replace('.', ',')}")`;
}

/**
 * Fields a laptop gets when no product of the same model exists yet, only where nothing (ERP or
 * reference) filled them: warranty (laptops: 12 months), processor family from the processor model,
 * screen size from the title. Never a guess about the device's own screen, keyboard or Windows.
 */
export function laptopFallbackFields(title: string, current: MetafieldValue[]): MetafieldValue[] {
  const has = (key: string) => current.some(m => m.namespace === 'magento' && m.key === key && m.value.trim() !== '');
  const value = (key: string) => current.find(m => m.namespace === 'magento' && m.key === key)?.value ?? null;
  const out: MetafieldValue[] = [];
  const add = (key: string, v: string | null) => { if (v && !has(key)) out.push({ namespace: 'magento', key, type: 'single_line_text_field', value: v }); };
  add('garantie', '12 maanden');
  add('processor_family', processorFamily(value('processor_model')));
  add('display_diagonal', displayDiagonal(title));
  return out;
}
