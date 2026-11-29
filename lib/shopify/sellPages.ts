// Verkooppagina's op microforce.be (29/11/2026, Olivier): de modellen komen uit de buyback-catalogus,
// niet meer uit een vaste lijst in het thema. Per categorie maakt dit één tekstveld in Shopify
// (shop-metaveld mf_buyback.<sleutel>), in precies de regelvorm die de thema-secties al lezen:
//   iphone   gen|catalogusnaam|opslag|tot|collectie-handle
//   macbook  groep|catalogusnaam|tot|foto
//   andere   x|catalogusnaam|tot|foto|naam op de tegel
// Alleen actieve rijen tellen. "tot" = hoogste basisprijs van het model in hele euro.
import type { ShopifyClient } from './client';

export type CatalogRow = {
  category: string | null;
  model: string | null;
  variant: string | null;
  capacity_gb: number | null;
  base_price_cents: number | null;
  image_url: string | null;
  active: boolean | null;
};

export const SELL_PAGE_KEYS: Record<string, string> = {
  'iPhone': 'iphone',
  'MacBook': 'macbook',
  'iPad': 'ipad',
  'Samsung': 'samsung',
  'Apple Watch': 'watch',
  'iMac': 'imac',
  'Mac mini': 'macmini',
};

// Tegelnamen zoals ze op 29/11/2026 op de pagina's stonden. Nieuwe modellen krijgen een naam via de regels hieronder.
const DISPLAY: Record<string, string> = {
  'iPad Pro 13" (7th Gen, 2024)': 'iPad Pro 13″ M4 (2024)',
  'iPad Pro 11" (7th Gen, 2024)': 'iPad Pro 11″ M4 (2024)',
  'iPad Pro 12.9" (6th Gen, 2022)': 'iPad Pro 12,9″ M2 (2022)',
  'iPad Pro 11" (4th Gen, 2022)': 'iPad Pro 11″ M2 (2022)',
  'iPad Pro 12.9" (5th Gen, 2021)': 'iPad Pro 12,9″ M1 (2021)',
  'iPad Pro 11" (3th Gen, 2021)': 'iPad Pro 11″ M1 (2021)',
  'iPad Pro 12.9" (4th Gen, 2020)': 'iPad Pro 12,9″ (2020)',
  'iPad Pro 11" (2nd Gen, 2020)': 'iPad Pro 11″ (2020)',
  'iPad Pro 11" (8th Gen, 2025) M5': 'iPad Pro 11″ M5 (2025)',
  'iPad Pro 13" (8th Gen, 2025) M5': 'iPad Pro 13″ M5 (2025)',
  'iPad Air 8 (2026) 13" M4': 'iPad Air 13″ M4 (2026)',
  'iPad Air 8 (2026) 11" M4': 'iPad Air 11″ M4 (2026)',
  'iPad Air 7 (2025) 13"': 'iPad Air 13″ M3 (2025)',
  'iPad Air 7 (2025) 11"': 'iPad Air 11″ M3 (2025)',
  'iPad Air 6 (2024) 13"': 'iPad Air 13″ M2 (2024)',
  'iPad Air 6 (2024) 11"': 'iPad Air 11″ M2 (2024)',
  'iPad Air 5 (2022) 10.9"': 'iPad Air 5 (2022)',
  'iPad Air 4 (2020) 10.9"': 'iPad Air 4 (2020)',
  'iPad (11th gen 2025) 11"': 'iPad (2025)',
  'iPad (10th gen 2022) 10.9"': 'iPad (2022)',
  'iPad (9th gen 2021) 10.2"': 'iPad (2021)',
  'iPad (8th gen 2020) 10.2"': 'iPad (2020)',
  'iPad (7th gen 2019) 10.2"': 'iPad (2019)',
  'iPad Mini (7th gen) 8.3"': 'iPad mini (2024)',
  'iPad mini (6th gen) 8.3"': 'iPad mini (2021)',
  'Galaxy S22+': 'Samsung Galaxy S22 Plus',
  'Galaxy Z Flip7 5G': 'Samsung Galaxy Z Flip7',
  'Galaxy Z Flip6 5G': 'Samsung Galaxy Z Flip6',
  'Mac mini 2026 M6': 'Mac mini M6 / M5 Pro (2026)',
  'Mac mini 2024 M4': 'Mac mini M4 / M4 Pro (2024)',
  'Mac mini 2023 M2': 'Mac mini M2 / M2 Pro (2023)',
  'Mac mini 2020 M1': 'Mac mini M1 (2020)',
};

const year = (s: string) => Number((s.match(/\b(20\d\d)\b/) || [])[1] || 0);
const num = (s: string, re: RegExp) => Number((s.match(re) || [])[1] || 0);

export function displayName(category: string, model: string): string {
  if (DISPLAY[model]) return DISPLAY[model];
  if (category === 'Samsung') return 'Samsung ' + model.replace(/\+$/, ' Plus');
  if (category === 'Apple Watch') return 'Apple Watch ' + model;
  if (category === 'iMac') {
    const m = model.match(/iMac (\d+)-inch (20\d\d) (M\d+)/);
    if (m) return `iMac ${m[1]}″ ${m[3]} (${m[2]})`;
  }
  if (category === 'Mac mini') {
    const m = model.match(/Mac mini (20\d\d) (M\d+)/);
    if (m) return `Mac mini ${m[2]} (${m[1]})`;
  }
  if (category === 'iPad') {
    const fam = /iPad Pro/.test(model) ? 'iPad Pro' : /iPad Air/.test(model) ? 'iPad Air' : /mini/i.test(model) ? 'iPad mini' : 'iPad';
    const size = (model.match(/(\d+(?:\.\d)?)"/) || [])[1];
    const chip = (model.match(/\b(M\d+)\b/) || [])[1];
    const y = year(model);
    if (fam === 'iPad' || fam === 'iPad mini') return `${fam}${y ? ` (${y})` : ''}`;
    return [fam, size ? size.replace('.', ',') + '″' : '', chip || ''].filter(Boolean).join(' ') + (y ? ` (${y})` : '');
  }
  return model.replace(/"/g, '″');
}

function capLabel(gb: number): string {
  if (gb >= 1000) return `${Math.round(gb / (gb % 1000 === 0 ? 1000 : 1024))} TB`;
  return `${gb} GB`;
}

type ModelInfo = { category: string; model: string; maxCents: number; image: string; caps: number[] };

export function collectModels(rows: CatalogRow[], categoryImages: Record<string, string> = {}): ModelInfo[] {
  const map = new Map<string, ModelInfo>();
  for (const r of rows) {
    if (!r.active || !r.model || !r.category || !SELL_PAGE_KEYS[r.category]) continue;
    const key = r.category + '\u0000' + r.model;
    let m = map.get(key);
    if (!m) { m = { category: r.category, model: r.model, maxCents: 0, image: '', caps: [] }; map.set(key, m); }
    m.maxCents = Math.max(m.maxCents, Number(r.base_price_cents) || 0);
    if (!m.image && r.image_url) m.image = r.image_url;
    const cap = Number(r.capacity_gb) || 0;
    if (cap && !m.caps.includes(cap)) m.caps.push(cap);
  }
  const out = [...map.values()].filter(m => m.maxCents > 0);
  for (const m of out) { m.caps.sort((a, b) => a - b); if (!m.image) m.image = categoryImages[m.category] || ''; }
  return out;
}

// ---------- volgorde per pagina ----------
function iphoneGen(model: string): string {
  if (/iPhone Air/.test(model)) return '17';
  if (/iPhone Duo/.test(model)) return '18';
  const n = num(model, /iPhone (\d+)/);
  return n ? String(n) : '';
}
function iphoneRank(model: string): number {
  if (/Pro Max/.test(model)) return 3;
  if (/Pro/.test(model)) return 2;
  if (/Plus|mini/.test(model)) return 1;
  if (/Air/.test(model)) return 3.5;
  if (/\d+e\b/.test(model)) return 4;
  if (/Duo/.test(model)) return 4.5;
  return 0;
}
const MAC_GROUPS = ['air13', 'air15', 'neo13', 'pro13', 'pro14', 'pro16'];
function macGroup(model: string): string {
  if (/Neo/.test(model)) return 'neo13';
  const size = num(model, /(\d+)"/);
  return (/MacBook Pro/.test(model) ? 'pro' : 'air') + (size || '');
}
function ipadRank(model: string): number {
  if (/iPad Pro/.test(model)) return 0;
  if (/iPad Air/.test(model)) return 1;
  if (/mini/i.test(model)) return 3;
  return 2;
}
function samsungRank(model: string): number[] {
  const n = num(model, /(?:S|Fold|Flip|A)(\d+)/);
  if (/Galaxy Z/.test(model)) return [1, /Flip/.test(model) ? 1 : 0, -n, 0];
  if (/Galaxy A/.test(model)) return [2, 0, -n, 0];
  const sub = /Ultra/.test(model) ? 0 : /Plus|\+/.test(model) ? 1 : /Edge/.test(model) ? 3 : /FE/.test(model) ? 4 : 2;
  return [0, 0, -n, sub];
}
function watchRank(model: string): [number, number] {
  const fam = /Ultra/.test(model) ? 0 : /Series/.test(model) ? 1 : 2;
  return [fam, -num(model, /(\d+)/)];
}
const cmp = (a: (number | string)[], b: (number | string)[]) => {
  for (let i = 0; i < a.length; i++) { if (a[i] < b[i]) return -1; if (a[i] > b[i]) return 1; }
  return 0;
};
const euro = (cents: number) => Math.floor(cents / 100);

export function buildSellPageLists(models: ModelInfo[]): Record<string, string> {
  const by = (cat: string) => models.filter(m => m.category === cat);
  const lists: Record<string, string> = {};

  lists.iphone = by('iPhone')
    .filter(m => iphoneGen(m.model) && !/SE/.test(m.model))
    .sort((a, b) => cmp([Number(iphoneGen(a.model)), iphoneRank(a.model)], [Number(iphoneGen(b.model)), iphoneRank(b.model)]))
    .map(m => [iphoneGen(m.model), m.model, m.caps.map(capLabel).join(', '), euro(m.maxCents),
      Number(iphoneGen(m.model)) <= 17 ? 'refurbished-' + m.model.toLowerCase().replace(/\s+/g, '-') : ''].join('|'))
    .join('\n');

  lists.macbook = by('MacBook')
    .sort((a, b) => cmp([MAC_GROUPS.indexOf(macGroup(a.model)), year(a.model), a.model], [MAC_GROUPS.indexOf(macGroup(b.model)), year(b.model), b.model]))
    .map(m => [macGroup(m.model), m.model, euro(m.maxCents), m.image].join('|'))
    .join('\n');

  const simple = (cat: string, rank: (model: string) => (number | string)[]) => by(cat)
    .sort((a, b) => cmp(rank(a.model), rank(b.model)) || b.maxCents - a.maxCents)
    .map(m => ['x', m.model, euro(m.maxCents), m.image, displayName(cat, m.model)].join('|'))
    .join('\n');

  lists.ipad = simple('iPad', m => [ipadRank(m), -year(m), -num(m, /(\d+(?:\.\d)?)"/)]);
  lists.samsung = simple('Samsung', m => samsungRank(m));
  lists.watch = simple('Apple Watch', m => watchRank(m));
  lists.imac = simple('iMac', m => [-year(m)]);
  lists.macmini = simple('Mac mini', m => [-year(m)]);
  return lists;
}

const SHOP_ID = `query ShopId { shop { id mf: metafields(namespace: "mf_buyback", first: 20) { nodes { key value } } } }`;
const SET = `mutation SellPages($metafields: [MetafieldsSetInput!]!) { metafieldsSet(metafields: $metafields) { userErrors { field message } } }`;

export type SellPagesResult = { status: 'done'; dryRun: boolean; changed: string[]; counts: Record<string, number> } | { status: 'skipped'; reason: string };

/** Schrijft alleen de lijsten die veranderd zijn. Een lege lijst wordt nooit geschreven (dan blijft het thema op zijn reserve). */
export async function writeSellPages(client: ShopifyClient, lists: Record<string, string>, opts: { dryRun: boolean }): Promise<SellPagesResult> {
  const { shop } = await client.graphql<{ shop: { id: string; mf: { nodes: { key: string; value: string }[] } } }>(SHOP_ID);
  const current = Object.fromEntries(shop.mf.nodes.map(n => [n.key, n.value]));
  const counts: Record<string, number> = {};
  const changed: string[] = [];
  const metafields: { ownerId: string; namespace: string; key: string; type: string; value: string }[] = [];
  for (const [key, value] of Object.entries(lists)) {
    counts[key] = value ? value.split('\n').length : 0;
    if (!value || current[key] === value) continue;
    changed.push(key);
    metafields.push({ ownerId: shop.id, namespace: 'mf_buyback', key, type: 'multi_line_text_field', value });
  }
  if (metafields.length && !opts.dryRun) {
    const { metafieldsSet } = await client.graphql<{ metafieldsSet: { userErrors: { message: string }[] } }>(SET, { metafields });
    if (metafieldsSet.userErrors.length) throw new Error('Verkooppagina-lijsten niet opgeslagen: ' + metafieldsSet.userErrors.map(e => e.message).join('; ').slice(0, 300));
  }
  return { status: 'done', dryRun: opts.dryRun, changed, counts };
}
