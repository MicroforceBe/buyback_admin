// Shopify product sync: pure mapping and change planning (no network, no database).
// The ERP exports a Shopify-style CSV (formerly imported by Matrixify). This module turns each
// CSV row into the desired Shopify state, compares it with the current Shopify state and plans
// the smallest set of batched mutations.

export type ProductStatus = 'ACTIVE' | 'DRAFT' | 'ARCHIVED' | 'UNLISTED';

/**
 * Sold-out refurbished devices stay reachable by their URL (a page with "niet meer op voorraad" and
 * alternatives, see the theme snippet uitverkocht) instead of becoming a 404: Shopify's UNLISTED status
 * keeps the page but leaves it out of collections, search, recommendations, the sitemap and Google.
 * Only when the ERP says DRAFT and there is no stock; everything else keeps the ERP status.
 * Refurbished = the ERP attribute "Refurbished Product" (custom.refurbished_product), also for "Nieuw in Box"
 * devices without "Refurbished" in the title (decision Olivier, 14 November 2026). Only when the attribute is
 * missing does the title decide.
 */
export const isRefurbishedTitle = (title: string) => /\brefurbished\b/i.test(title);
export const REFURBISHED_METAFIELD = 'custom.refurbished_product';
export function isRefurbished(attribute: string | null | undefined, title: string): boolean {
  const v = String(attribute ?? '').trim().toLowerCase();
  if (v === 'true') return true;
  if (v === 'false') return false;
  return isRefurbishedTitle(title);
}
export function targetStatus(erpStatus: ProductStatus | undefined, refurbished: boolean, stock: number): ProductStatus | undefined {
  return erpStatus === 'DRAFT' && stock <= 0 && refurbished ? 'UNLISTED' : erpStatus;
}
/** Refurbished variants set from CONTINUE to DENY: at most this many per run, so the catch-up never trips the emergency brake. */
export const MAX_POLICY_FIXES_PER_RUN = 200;
/** Existing drafts that become UNLISTED: at most this many per run, so the catch-up never trips the emergency brake. */
export const MAX_UNLIST_PER_RUN = 75;

/** Metafields copied from the CSV, with their Shopify type (as defined in the store). */
export const SYNCED_METAFIELDS = [
  { column: 'Metafield: custom.refurbished_product', namespace: 'custom', key: 'refurbished_product', type: 'boolean' },
  { column: 'Metafield: custom.vat_margin', namespace: 'custom', key: 'vat_margin', type: 'boolean' },
  { column: 'Metafield: magento.manufacturer', namespace: 'magento', key: 'manufacturer', type: 'single_line_text_field' },
  { column: 'Metafield: magento.tax_bebat [number_decimal]', namespace: 'magento', key: 'tax_bebat', type: 'number_decimal' },
  { column: 'Metafield: magento.tax_recupel [number_decimal]', namespace: 'magento', key: 'tax_recupel', type: 'number_decimal' },
] as const;
export type MetafieldSpec = (typeof SYNCED_METAFIELDS)[number];

/**
 * Stores shown on the website ("Nu in Gent", the store filter and buttons of the theme), kept in the product
 * metafield custom.stock_per_location_1 as a list of store names. The value follows the stock per Shopify
 * location after the run. Oudenaarde is temporarily closed and left out; add it here when it reopens.
 */
export const STORE_LOCATIONS = [['Microforce Gentbrugge', 'Gentbrugge'], ['Microforce Antwerpen', 'Antwerpen']] as const;
export const STORE_METAFIELD = { namespace: 'custom', key: 'stock_per_location_1', type: 'list.single_line_text_field' } as const;
/** Store-metafield updates per run, so the first catch-up never trips the emergency brake. */
export const MAX_STORE_UPDATES_PER_RUN = 150;

/** JSON value of the store metafield for this stock per location name, or null when no store has stock. */
export function storesValue(stockByLocation: Record<string, number>): string | null {
  const stores = STORE_LOCATIONS.filter(([location]) => (stockByLocation[location] ?? 0) > 0).map(([, store]) => store);
  return stores.length ? JSON.stringify(stores) : null;
}
/** True when the current metafield value already lists exactly these stores (same order). */
export function sameStores(have: string | null, want: string | null): boolean {
  if (have === null || want === null) return have === want;
  try {
    const list = JSON.parse(have);
    return Array.isArray(list) && JSON.stringify(list) === want;
  } catch {
    return false;
  }
}
export const metafieldId = (m: { namespace: string; key: string }) => `${m.namespace}.${m.key}`;

const INVENTORY_PREFIX = 'Inventory Available: ';

export type DesiredState = {
  sku: string;
  product: { title?: string; vendor?: string; productType?: string; status?: ProductStatus };
  variant: { priceCents?: number; compareAtCents?: number | null; taxable?: boolean };
  /** ERP stock per Shopify location name (written as Shopify's on-hand quantity). */
  inventory: Record<string, number>;
  metafields: Record<string, string>;
  /** Fields only used when the product is created (new products start as draft). */
  create: { barcode?: string; tracked?: boolean; requiresShipping?: boolean; giftCard?: boolean };
};

/** Tag on products created by the sync. While it is present the ERP never changes the status. */
export const NEW_PRODUCT_TAG = 'erp-nieuw';
/** Extra tag on a new draft whose title already exists (in Shopify or on another ERP article). */
export const DUPLICATE_TITLE_TAG = 'controle-dubbele-titel';

/** Title key for duplicate detection: exact text, ignoring case and repeated spaces. */
export const titleKey = (title: string) => title.trim().replace(/\s+/g, ' ').toLowerCase();

export type DuplicateTitleArticle = { sku: string; title: string; priceCents: number | null; status: string | null; inventory: Record<string, number>; productId?: string };

/** ERP articles whose title occurs more than once in the ERP file, grouped and sorted by title. */
export function duplicateTitles(desired: DesiredState[], current: CurrentState[]): DuplicateTitleArticle[] {
  const productBySku = new Map(current.map(c => [c.sku, c.productId]));
  const groups = new Map<string, DesiredState[]>();
  for (const d of desired) {
    if (!d.product.title) continue;
    const k = titleKey(d.product.title);
    groups.set(k, [...(groups.get(k) ?? []), d]);
  }
  return [...groups.entries()].filter(([, g]) => g.length > 1).sort(([a], [b]) => a.localeCompare(b)).flatMap(([, g]) => g.map(d => ({
    sku: d.sku, title: d.product.title ?? '', priceCents: d.variant.priceCents ?? null, status: d.product.status ?? null,
    inventory: { ...d.inventory }, ...(productBySku.get(d.sku) ? { productId: productBySku.get(d.sku) } : {}),
  })));
}

export type CurrentState = {
  sku: string;
  productId: string;
  variantId: string;
  inventoryItemId: string;
  title: string;
  vendor: string;
  productType: string;
  status: ProductStatus;
  priceCents: number;
  compareAtCents: number | null;
  taxable: boolean;
  /** Shopify's inventory policy (CONTINUE = keeps selling at 0). Absent when not read. */
  inventoryPolicy?: 'DENY' | 'CONTINUE';
  /** Available quantity per location name (only locations where the item is stocked). */
  inventory: Record<string, number>;
  /** On-hand quantity per location (available + units committed to open orders). Absent: same as available. */
  onHand?: Record<string, number>;
  /** Saved state of online sales not yet booked in the ERP (JSON, see pending.ts). */
  pending?: string | null;
  metafields: Record<string, string | null>;
  tags: string[];
};

/** Shopify's on-hand quantity at a location (the quantity the sync writes). */
export const onHandAt = (c: CurrentState, location: string) => c.onHand?.[location] ?? c.inventory[location] ?? 0;
/** Units at a location that are committed to open orders (on hand but not available). */
export const committedAt = (c: CurrentState, location: string) => Math.max(0, onHandAt(c, location) - (c.inventory[location] ?? 0));

export type Change = {
  sku: string;
  scope: 'product' | 'variant' | 'inventory' | 'metafield';
  field: string;
  oldValue: string | null;
  newValue: string | null;
};

export type UnmatchedSku = { sku: string; title: string; productId?: string; inventory: Record<string, number>; status?: ProductStatus };
export type Plan = {
  changes: Change[];
  /** Products whose ERP variants disagree on product fields; left untouched (and never auto-published). */
  conflictedProducts: string[];
  /** SKUs that are not synced, so they can be listed and filtered in the admin page. */
  /** shopifyOnly excludes archived products; those are in shopifyOnlyArchived. */
  unmatched: { erpOnly: UnmatchedSku[]; shopifyOnly: UnmatchedSku[]; shopifyOnlyArchived: UnmatchedSku[]; duplicate: UnmatchedSku[] };
  /** Desired state of the ERP-only SKUs, for creating them as draft products. */
  newCandidates: DesiredState[];
  productUpdates: { id: string; title?: string; vendor?: string; productType?: string; status?: ProductStatus; seo?: { title: string; description: string } }[];
  variantUpdates: { productId: string; variants: { id: string; price?: string; compareAtPrice?: string | null; taxable?: boolean; inventoryPolicy?: 'DENY' }[] }[];
  inventory: { inventoryItemId: string; locationId: string; quantity: number }[];
  metafields: { ownerId: string; namespace: string; key: string; type: string; value: string }[];
  /** Metafields to remove (the store list of a product that is in no store any more). */
  metafieldDeletes: { ownerId: string; namespace: string; key: string }[];
  /** Tags to add to or remove from a product (the Hulk battery-choice tag, see addBatteryTags). */
  tagsAdd: { id: string; tags: string[] }[];
  tagsRemove: { id: string; tags: string[] }[];
  /**
   * Refurbished products the ERP put on draft that only still have stock in Shopify because this run has not written
   * the new stock yet. They become UNLISTED (reachable, not for sale) right after their stock writes succeed, in the
   * same run, instead of going to DRAFT (a 404) for one run. When a stock write fails they go to DRAFT instead.
   */
  unlistAfterStock?: { productId: string; sku: string; from: ProductStatus; inventoryItemIds: string[] }[];
  counts: {
    erpRows: number;
    matched: number;
    unchanged: number;
    erpOnly: number;
    shopifyOnly: number;
    shopifyOnlyArchived: number;
    duplicateSkus: number;
    unknownLocations: string[];
    notStocked: number;
    productConflicts: number;
    invalidRows: number;
    /** Status changes skipped because the product still carries the erp-nieuw tag. */
    statusLocked: number;
    /** Drafts that should become UNLISTED but wait for a next run (MAX_UNLIST_PER_RUN). */
    unlistDeferred: number;
    /** Drafts made UNLISTED in this run (counts against MAX_UNLIST_PER_RUN). */
    unlistedFromDraft: number;
    /** Products whose store list is out of date but waits for a next run (MAX_STORE_UPDATES_PER_RUN). */
    storesDeferred: number;
    /** Products whose battery-choice tag is out of date but waits for a next run (MAX_TAG_UPDATES_PER_RUN). */
    tagsDeferred: number;
  };
};

// ---------- value parsing ----------

/** Parses "19.95", "19,95", 19.95 or "1.299,00" into cents; null when empty or invalid. */
export function parseMoneyCents(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? Math.round(raw * 100) : null;
  let value = String(raw).trim().replace(/\s|€/g, '');
  if (!value) return null;
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(value)) value = value.replace(/\./g, '').replace(',', '.');
  else value = value.replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(value)) return null;
  return Math.round(Number(value) * 100);
}

export const formatMoney = (cents: number) => (cents / 100).toFixed(2);

export function parseBool(raw: unknown): boolean | null {
  if (typeof raw === 'boolean') return raw;
  const v = String(raw ?? '').trim().toLowerCase();
  if (['true', '1', 'yes', 'ja', 'waar'].includes(v)) return true;
  if (['false', '0', 'no', 'nee', 'onwaar'].includes(v)) return false;
  return null;
}

export function parseQuantity(raw: unknown): number | null {
  if (raw === null || raw === undefined || String(raw).trim() === '') return null;
  const n = typeof raw === 'number' ? raw : Number(String(raw).trim().replace(',', '.'));
  if (!Number.isFinite(n)) return null;
  return Math.max(-1_000_000, Math.min(1_000_000, Math.round(n)));
}

function parseStatus(raw: unknown): ProductStatus | undefined {
  const v = String(raw ?? '').trim().toUpperCase();
  return v === 'ACTIVE' || v === 'DRAFT' || v === 'ARCHIVED' ? v : undefined;
}

// Only trim: inner whitespace (e.g. double spaces in ERP titles) is kept exactly as Matrixify did,
// otherwise every such title would show up as a change.
const text = (raw: unknown, max: number) => {
  const v = String(raw ?? '').trim();
  return v ? v.slice(0, max) : undefined;
};

/** Normalises a metafield value to the form Shopify stores, so unchanged values compare equal. */
export function normalizeMetafield(type: string, raw: unknown): string | null {
  if (raw === null || raw === undefined || String(raw).trim() === '') return null;
  if (type === 'boolean') {
    const b = parseBool(raw);
    return b === null ? null : String(b);
  }
  if (type === 'number_decimal') {
    const cents = parseMoneyCents(raw);
    if (cents === null) return null;
    // Shopify keeps the decimal as given; compare numerically by using a canonical form.
    return String(Number((cents / 100).toFixed(2)));
  }
  return String(raw).trim().slice(0, 255);
}

/** Turns one ERP CSV row (as stored in erp_articles.raw_erp_row) into the desired Shopify state. */
export function desiredFromRow(row: Record<string, unknown>): DesiredState | null {
  const sku = String(row['Variant SKU [ID]'] ?? '').trim();
  if (!sku) return null;
  const desired: DesiredState = { sku, product: {}, variant: {}, inventory: {}, metafields: {}, create: {} };
  const barcode = text(row['Variant Barcode'], 255);
  if (barcode) desired.create.barcode = barcode;
  const tracker = String(row['Variant Inventory Tracker'] ?? '').trim().toLowerCase();
  if (tracker) desired.create.tracked = tracker === 'shopify';
  const shipping = parseBool(row['Variant Requires Shipping']);
  if (shipping !== null) desired.create.requiresShipping = shipping;
  const giftCard = parseBool(row['Gift Card']);
  if (giftCard !== null) desired.create.giftCard = giftCard;

  const title = text(row['Title'], 255);
  if (title) desired.product.title = title;
  const vendor = text(row['Vendor'], 255);
  if (vendor) desired.product.vendor = vendor;
  const type = text(row['Type'], 255);
  if (type) desired.product.productType = type;
  const status = parseStatus(row['Status']);
  if (status) desired.product.status = status;

  const price = parseMoneyCents(row['Variant Price']);
  if (price !== null && price >= 0) desired.variant.priceCents = price;
  if ('Variant Compare At Price' in row) {
    const compare = parseMoneyCents(row['Variant Compare At Price']);
    desired.variant.compareAtCents = compare !== null && compare > 0 ? compare : null;
  }
  const taxable = parseBool(row['Variant Taxable']);
  if (taxable !== null) desired.variant.taxable = taxable;

  for (const [column, value] of Object.entries(row)) {
    if (!column.startsWith(INVENTORY_PREFIX)) continue;
    const location = column.slice(INVENTORY_PREFIX.length).trim();
    const qty = parseQuantity(value);
    if (location && qty !== null) desired.inventory[location] = qty;
  }

  for (const spec of SYNCED_METAFIELDS) {
    if (!(spec.column in row)) continue;
    const value = normalizeMetafield(spec.type, row[spec.column]);
    if (value !== null) desired.metafields[metafieldId(spec)] = value;
  }
  return desired;
}

const sameCompare = (a: number | null | undefined, b: number | null | undefined) => (a ?? 0) === (b ?? 0);

/**
 * Compares the desired ERP state with the current Shopify state and plans batched mutations.
 * Only SKUs present on both sides are updated; nothing is deleted. Creating new products is planned
 * separately by planCreates.
 */
export function planSync(input: {
  desired: DesiredState[];
  current: CurrentState[];
  locations: Record<string, string>; // Shopify location name -> location id
  invalidRows?: number;
  maxUnlist?: number;
  maxStoreUpdates?: number;
  /**
   * Store-list updates only fill the room up to this number of changes (counting the changes planned before them),
   * so a low max_changes never makes the catch-up trip the emergency brake. No limit when absent.
   */
  storeChangeBudget?: number;
  /** Leave the store lists out; the caller adds them with addStoreLists once every stock write is planned. */
  deferStores?: boolean;
}): Plan {
  const plan: Plan = {
    changes: [], conflictedProducts: [], unmatched: { erpOnly: [], shopifyOnly: [], shopifyOnlyArchived: [], duplicate: [] }, newCandidates: [], productUpdates: [], variantUpdates: [], inventory: [], metafields: [], metafieldDeletes: [], tagsAdd: [], tagsRemove: [], unlistAfterStock: [],
    counts: { erpRows: input.desired.length + (input.invalidRows ?? 0), matched: 0, unchanged: 0, erpOnly: 0, shopifyOnly: 0, shopifyOnlyArchived: 0, duplicateSkus: 0, unknownLocations: [], notStocked: 0, productConflicts: 0, invalidRows: input.invalidRows ?? 0, statusLocked: 0, unlistDeferred: 0, unlistedFromDraft: 0, storesDeferred: 0, tagsDeferred: 0 },
  };

  // Shopify SKUs that occur on more than one variant are ambiguous and never touched.
  const bySku = new Map<string, CurrentState>();
  const duplicate = new Set<string>();
  for (const c of input.current) {
    if (!c.sku) continue;
    if (bySku.has(c.sku)) duplicate.add(c.sku);
    else bySku.set(c.sku, c);
  }
  for (const sku of duplicate) {
    const c = bySku.get(sku)!;
    plan.unmatched.duplicate.push({ sku, title: c.title, productId: c.productId, inventory: { ...c.inventory } });
    bySku.delete(sku);
  }
  plan.counts.duplicateSkus = duplicate.size;

  const desiredSkus = new Set(input.desired.map(d => d.sku));
  for (const [sku, c] of bySku) {
    if (desiredSkus.has(sku)) continue;
    const entry = { sku, title: c.title, productId: c.productId, inventory: { ...c.inventory }, status: c.status };
    (c.status === 'ARCHIVED' ? plan.unmatched.shopifyOnlyArchived : plan.unmatched.shopifyOnly).push(entry);
  }
  plan.counts.shopifyOnly = plan.unmatched.shopifyOnly.length;
  plan.counts.shopifyOnlyArchived = plan.unmatched.shopifyOnlyArchived.length;

  const unknownLocations = new Set<string>();
  const productFields = new Map<string, { sku: string; update: Plan['productUpdates'][number]; desired: DesiredState['product'] }>();
  const conflicted = new Set<string>();
  const variantsByProduct = new Map<string, Plan['variantUpdates'][number]['variants']>();
  let policyFixes = 0;
  const add = (c: Change) => plan.changes.push(c);
  const maxUnlist = input.maxUnlist ?? MAX_UNLIST_PER_RUN;
  let unlisted = 0;
  // Stock per product after this run, for the sold-out rule: every Shopify variant of the product (also
  // one that is not in the ERP), per location the ERP quantity, or Shopify's own when the ERP does not
  // give one (a missing or blank column is never read as 0).
  const desiredBySku = new Map<string, DesiredState>();
  for (const d of input.desired) if (!duplicate.has(d.sku) && !desiredBySku.has(d.sku)) desiredBySku.set(d.sku, d);
  // Shopify's current stock counts too: UNLISTED only once Shopify itself is at 0, so a failed or skipped
  // stock write never leaves a reachable page that can still be bought. Until then the ERP draft applies;
  // the next run (stock written) makes it UNLISTED.
  const productStock = new Map<string, number>();
  // Stock for sale once this run's writes are done (ERP minus open orders), without Shopify's current quantity.
  const productStockAfter = new Map<string, number>();
  const productItems = new Map<string, string[]>();
  for (const c of input.current) {
    const erpAfter = c.sku && !duplicate.has(c.sku) ? desiredBySku.get(c.sku)?.inventory ?? {} : {};
    let after = 0;
    for (const location of new Set([...Object.keys(c.inventory), ...Object.keys(erpAfter)])) after += Math.max(0, (erpAfter[location] ?? onHandAt(c, location)) - committedAt(c, location));
    productStockAfter.set(c.productId, (productStockAfter.get(c.productId) ?? 0) + after);
    productItems.set(c.productId, [...(productItems.get(c.productId) ?? []), c.inventoryItemId]);
  }
  for (const c of input.current) {
    const erp = c.sku && !duplicate.has(c.sku) ? desiredBySku.get(c.sku)?.inventory ?? {} : {};
    let stock = 0;
    // The ERP quantity is written as on hand; what stays for sale is that minus the units of open orders.
    for (const location of new Set([...Object.keys(c.inventory), ...Object.keys(erp)])) stock += Math.max(0, (erp[location] ?? onHandAt(c, location)) - committedAt(c, location)) + Math.max(0, c.inventory[location] ?? 0);
    productStock.set(c.productId, (productStock.get(c.productId) ?? 0) + stock);
  }

  for (const d of input.desired) {
    if (duplicate.has(d.sku)) continue;
    const c = bySku.get(d.sku);
    if (!c) { plan.counts.erpOnly++; plan.unmatched.erpOnly.push({ sku: d.sku, title: d.product.title ?? '', inventory: { ...d.inventory } }); plan.newCandidates.push(d); continue; }
    plan.counts.matched++;
    const before = plan.changes.length;

    // Product fields: one product can carry several variants; they must agree.
    const seen = productFields.get(c.productId);
    if (seen) {
      const a = seen.desired, b = d.product;
      if (a.title !== b.title || a.vendor !== b.vendor || a.productType !== b.productType || a.status !== b.status) conflicted.add(c.productId);
    } else {
      const update: Plan['productUpdates'][number] = { id: c.productId };
      if (d.product.title !== undefined && d.product.title !== c.title) { update.title = d.product.title; add({ sku: d.sku, scope: 'product', field: 'title', oldValue: c.title, newValue: d.product.title }); }
      if (d.product.vendor !== undefined && d.product.vendor !== c.vendor) { update.vendor = d.product.vendor; add({ sku: d.sku, scope: 'product', field: 'vendor', oldValue: c.vendor, newValue: d.product.vendor }); }
      if (d.product.productType !== undefined && d.product.productType !== c.productType) { update.productType = d.product.productType; add({ sku: d.sku, scope: 'product', field: 'productType', oldValue: c.productType, newValue: d.product.productType }); }
      const refurbished = isRefurbished(d.metafields[REFURBISHED_METAFIELD] ?? c.metafields[REFURBISHED_METAFIELD], d.product.title ?? c.title);
      let wanted = targetStatus(d.product.status, refurbished, productStock.get(c.productId) ?? 0);
      // Only Shopify's current stock still holds it back: UNLISTED right after the stock writes (see unlistAfterStock).
      const deferUnlist = wanted !== 'UNLISTED' && c.status !== 'UNLISTED' && !c.tags.includes(NEW_PRODUCT_TAG)
        && targetStatus(d.product.status, refurbished, productStockAfter.get(c.productId) ?? 0) === 'UNLISTED'
        && !(c.status === 'DRAFT' && unlisted >= maxUnlist);
      if (deferUnlist) {
        if (c.status === 'DRAFT') { unlisted++; plan.counts.unlistedFromDraft++; }
        plan.unlistAfterStock!.push({ productId: c.productId, sku: d.sku, from: c.status, inventoryItemIds: productItems.get(c.productId) ?? [c.inventoryItemId] });
        add({ sku: d.sku, scope: 'product', field: 'status', oldValue: c.status, newValue: 'UNLISTED' });
        wanted = undefined;
      }
      if (wanted !== undefined && wanted !== c.status) {
        // A product created as draft by the sync keeps its status until someone removes the erp-nieuw tag.
        if (c.tags.includes(NEW_PRODUCT_TAG)) plan.counts.statusLocked++;
        // Old drafts move to UNLISTED a batch at a time; a product selling out now (ACTIVE) goes right away.
        else if (c.status === 'DRAFT' && wanted === 'UNLISTED' && unlisted >= maxUnlist) plan.counts.unlistDeferred++;
        else {
          if (c.status === 'DRAFT' && wanted === 'UNLISTED') { unlisted++; plan.counts.unlistedFromDraft++; }
          update.status = wanted; add({ sku: d.sku, scope: 'product', field: 'status', oldValue: c.status, newValue: wanted });
        }
      }
      productFields.set(c.productId, { sku: d.sku, update, desired: d.product });
    }

    // Variant fields.
    const v: Plan['variantUpdates'][number]['variants'][number] = { id: c.variantId };
    let variantChanged = false;
    if (d.variant.priceCents !== undefined && d.variant.priceCents !== c.priceCents) {
      v.price = formatMoney(d.variant.priceCents); variantChanged = true;
      add({ sku: d.sku, scope: 'variant', field: 'price', oldValue: formatMoney(c.priceCents), newValue: v.price });
    }
    if (d.variant.compareAtCents !== undefined && !sameCompare(d.variant.compareAtCents, c.compareAtCents)) {
      v.compareAtPrice = d.variant.compareAtCents ? formatMoney(d.variant.compareAtCents) : null; variantChanged = true;
      add({ sku: d.sku, scope: 'variant', field: 'compareAtPrice', oldValue: c.compareAtCents ? formatMoney(c.compareAtCents) : null, newValue: v.compareAtPrice });
    }
    if (d.variant.taxable !== undefined && d.variant.taxable !== c.taxable) {
      v.taxable = d.variant.taxable; variantChanged = true;
      add({ sku: d.sku, scope: 'variant', field: 'taxable', oldValue: String(c.taxable), newValue: String(d.variant.taxable) });
    }
    // A refurbished device is one unique unit: it must never be sold at 0 (Olivier, 25/11). Accessories keep their policy.
    if (c.inventoryPolicy === 'CONTINUE' && policyFixes < MAX_POLICY_FIXES_PER_RUN && isRefurbished(d.metafields[REFURBISHED_METAFIELD] ?? c.metafields[REFURBISHED_METAFIELD], d.product.title ?? c.title)) {
      v.inventoryPolicy = 'DENY'; variantChanged = true; policyFixes++;
      add({ sku: d.sku, scope: 'variant', field: 'inventoryPolicy', oldValue: 'CONTINUE', newValue: 'DENY' });
    }
    if (variantChanged) {
      const list = variantsByProduct.get(c.productId) ?? [];
      list.push(v);
      variantsByProduct.set(c.productId, list);
    }

    // Inventory per location.
    for (const [location, qty] of Object.entries(d.inventory)) {
      const locationId = input.locations[location];
      if (!locationId) { unknownLocations.add(location); continue; }
      if (!(location in c.inventory)) { plan.counts.notStocked++; continue; }
      // The ERP stock is Shopify's on-hand quantity: Shopify keeps the units of open orders apart itself.
      const have = onHandAt(c, location);
      if (have === qty) continue;
      plan.inventory.push({ inventoryItemId: c.inventoryItemId, locationId, quantity: qty });
      add({ sku: d.sku, scope: 'inventory', field: location, oldValue: String(have), newValue: String(qty) });
    }

    // Metafields (product level).
    for (const spec of SYNCED_METAFIELDS) {
      const id = metafieldId(spec);
      const want = d.metafields[id];
      if (want === undefined) continue;
      const have = c.metafields[id] ?? null;
      const haveNorm = have === null ? null : normalizeMetafield(spec.type, have);
      if (haveNorm === want) continue;
      if (seen) continue; // product-level: only from the first variant of the product
      plan.metafields.push({ ownerId: c.productId, namespace: spec.namespace, key: spec.key, type: spec.type, value: want });
      add({ sku: d.sku, scope: 'metafield', field: id, oldValue: have, newValue: want });
    }

    if (plan.changes.length === before) plan.counts.unchanged++;
  }

  if (!input.deferStores) addStoreLists(plan, { current: input.current, erpSkus: desiredSkus, locations: input.locations, maxStoreUpdates: input.maxStoreUpdates, storeChangeBudget: input.storeChangeBudget });

  // Products whose variants disagree on product fields are left untouched (and reported).
  plan.counts.productConflicts = conflicted.size;
  plan.conflictedProducts = [...conflicted];
  for (const [productId, { update, sku }] of productFields) {
    if (conflicted.has(productId)) {
      plan.changes = plan.changes.filter(c => !(c.scope === 'product' && c.sku === sku));
      continue;
    }
    if (Object.keys(update).length > 1) plan.productUpdates.push(update);
  }
  for (const [productId, variants] of variantsByProduct) plan.variantUpdates.push({ productId, variants });
  plan.counts.unknownLocations = [...unknownLocations].sort();
  return plan;
}

/**
 * Adds the store lists (custom.stock_per_location_1) of every product with an ERP SKU to the plan, from the stock
 * per store after the run: Shopify's current quantity, or the quantity this plan writes at that location (ERP
 * stock, and stock zeroed for SKUs that left the ERP). Only locations where the item is stocked count. Every
 * variant of the product counts. Call it after every stock write is in the plan. At most maxStoreUpdates
 * updates, and never more than fits in storeChangeBudget together with the changes already planned.
 */
export function addStoreLists(plan: Plan, input: { current: CurrentState[]; erpSkus: Set<string>; locations: Record<string, string>; maxStoreUpdates?: number; storeChangeBudget?: number }): void {
  const skuCount = new Map<string, number>();
  for (const c of input.current) if (c.sku) skuCount.set(c.sku, (skuCount.get(c.sku) ?? 0) + 1);
  const matchedSku = new Map<string, string>(); // productId -> first ERP SKU of the product (for the change log)
  for (const c of input.current) if (c.sku && skuCount.get(c.sku) === 1 && input.erpSkus.has(c.sku) && !matchedSku.has(c.productId)) matchedSku.set(c.productId, c.sku);
  const planned = new Map(plan.inventory.map(q => [`${q.inventoryItemId} ${q.locationId}`, q.quantity]));
  const storeStock = new Map<string, Record<string, number>>();
  const storeHave = new Map<string, string | null>();
  for (const c of input.current) {
    if (!matchedSku.has(c.productId)) continue;
    if (!storeHave.has(c.productId)) storeHave.set(c.productId, c.metafields[metafieldId(STORE_METAFIELD)] ?? null);
    const stock = storeStock.get(c.productId) ?? {};
    for (const [location] of STORE_LOCATIONS) {
      const locationId = input.locations[location];
      const write = planned.get(`${c.inventoryItemId} ${locationId}`);
      // Planned writes are on-hand quantities; what a store can sell is that minus the units of open orders.
      const qty = location in c.inventory ? (write !== undefined ? write - committedAt(c, location) : c.inventory[location]) : 0;
      stock[location] = (stock[location] ?? 0) + Math.max(0, qty);
    }
    storeStock.set(c.productId, stock);
  }
  const max = Math.min(input.maxStoreUpdates ?? MAX_STORE_UPDATES_PER_RUN,
    input.storeChangeBudget === undefined ? Infinity : Math.max(0, input.storeChangeBudget - plan.changes.length));
  let updates = 0;
  for (const [productId, stock] of storeStock) {
    const want = storesValue(stock);
    const have = storeHave.get(productId) ?? null;
    if (sameStores(have, want)) continue;
    if (updates >= max) { plan.counts.storesDeferred++; continue; }
    updates++;
    if (want) plan.metafields.push({ ownerId: productId, ...STORE_METAFIELD, value: want });
    else plan.metafieldDeletes.push({ ownerId: productId, namespace: STORE_METAFIELD.namespace, key: STORE_METAFIELD.key });
    plan.changes.push({ sku: matchedSku.get(productId)!, scope: 'metafield', field: metafieldId(STORE_METAFIELD), oldValue: have, newValue: want });
  }
}

/**
 * Battery choice on MacBooks (Hulk Product Options). Hulk can only assign an option set by vendor, product type or
 * tag, and refurbished and "Nieuw in Box" MacBooks share all three. Every refurbished MacBook therefore carries
 * this tag; the Hulk option set with the battery choice is assigned to it. A new MacBook ("Nieuw in Box") always has
 * a new battery and never gets the tag. Read-only: the condition (magento.conditie) is never written by the sync.
 */
export const BATTERY_CHOICE_TAG = 'mf_batterij';
export const CONDITION_METAFIELD = { namespace: 'magento', key: 'conditie' } as const;
/** Tag updates per run, so the first catch-up never trips the emergency brake. */
export const MAX_TAG_UPDATES_PER_RUN = 150;

/**
 * True for a new device: condition "Nieuw", "5* Nieuw" or "Nieuw in Box" (starts with "nieuw" once a leading star
 * grade is removed), not "5* Als Nieuw". Without a condition the title decides ("(Nieuw in Box)", "Nieuw Qwerty").
 */
export function isNewDevice(title: string, condition: string | null): boolean {
  const c = (condition ?? '').toLowerCase().replace(/^\s*\d\s*\*\s*/, '').trim();
  if (c) return c.startsWith('nieuw');
  return /\bnieuw\b/i.test(title) && !/\bals nieuw\b/i.test(title);
}

/** True when the product should show the MacBook battery choice: a MacBook Air/Pro device that is not new. */
export function wantsBatteryChoice(title: string, condition: string | null): boolean {
  return /^\s*macbook\s+(air|pro)\b/i.test(title) && !isNewDevice(title, condition);
}

/**
 * Adds or removes the battery-choice tag (BATTERY_CHOICE_TAG) on every product that is not archived, so it matches
 * wantsBatteryChoice. Other tags are never touched. At most maxTagUpdates updates, and never more than fits in
 * tagChangeBudget together with the changes already planned; the rest follows in a next run.
 */
export function addBatteryTags(plan: Plan, input: { current: CurrentState[]; maxTagUpdates?: number; tagChangeBudget?: number }): void {
  const max = Math.min(input.maxTagUpdates ?? MAX_TAG_UPDATES_PER_RUN,
    input.tagChangeBudget === undefined ? Infinity : Math.max(0, input.tagChangeBudget - plan.changes.length));
  const seen = new Set<string>();
  let updates = 0;
  for (const c of input.current) {
    if (seen.has(c.productId) || c.status === 'ARCHIVED') continue;
    seen.add(c.productId);
    const want = wantsBatteryChoice(c.title, c.metafields[metafieldId(CONDITION_METAFIELD)] ?? null);
    const have = c.tags.includes(BATTERY_CHOICE_TAG);
    if (want === have) continue;
    if (updates >= max) { plan.counts.tagsDeferred++; continue; }
    updates++;
    (want ? plan.tagsAdd : plan.tagsRemove).push({ id: c.productId, tags: [BATTERY_CHOICE_TAG] });
    plan.changes.push({ sku: c.sku || c.productId, scope: 'product', field: 'tags', oldValue: have ? BATTERY_CHOICE_TAG : null, newValue: want ? BATTERY_CHOICE_TAG : null });
  }
}

export type ProductSetInput = {
  files?: { originalSource: string; contentType: 'IMAGE'; alt: string; duplicateResolutionMode: 'APPEND_UUID' }[];
  title: string; vendor?: string; productType?: string; status: 'DRAFT'; tags: string[]; descriptionHtml?: string;
  seo?: { title: string; description: string };
  productOptions: { name: string; values: { name: string }[] }[];
  metafields: { namespace: string; key: string; type: string; value: string }[];
  variants: {
    optionValues: { optionName: string; name: string }[];
    sku: string; price: string; compareAtPrice?: string | null; taxable?: boolean;
    barcodes?: { value: string }[];
    inventoryItem: { tracked: boolean; requiresShipping?: boolean };
    inventoryQuantities: { locationId: string; name: 'available'; quantity: number }[];
  }[];
};

/**
 * Plans new draft products for ERP-only SKUs (one product with one variant per CSV row, as the
 * ERP file has no handle/option columns). Rows without title or price, gift cards and rows the ERP
 * marks as archived are skipped. Only known locations are stocked; negative stock becomes 0.
 */
export const CATEGORY_REVIEW_TAG = 'controle-categorie';
export const NO_CATEGORY_TAG = 'geen-categorie';
export const NO_IMAGE_TAG = 'geen-afbeelding';
export const NO_DESCRIPTION_TAG = 'geen-beschrijving';

const titleTokens = (t: string) => t.toLowerCase().replace(/[^a-z0-9.+-]+/g, ' ').trim().split(' ').filter(Boolean);
/** Words that name a different model when they follow the shared start of two titles (Olivier 2/12: an iPhone 17 Pro got the iPhone 17 Pro Max category). */
const MODEL_WORDS = new Set(['max', 'plus', 'mini', 'pro', 'ultra', 'air', 'fe', 'e', 'se', 'lite', 'edge', 'flip', 'fold']);
const skuFamily = (sku: string) => sku.trim().padStart(12, '0').slice(0, 3);
const isCategoryTag = (tag: string) => (tag.startsWith('cat_') && tag.length > 4) || (tag.startsWith('attribute_set_code_') && tag.length > 19);

/**
 * Category tags for a new product, copied from the most similar existing Shopify product: same SKU
 * family (first 3 digits, e.g. 207 = MacBook) and the longest common start of the title (the model
 * is at the start), then the largest word overlap. Requires at least two leading words in common.
 */
/** Existing products of the same SKU family, most similar title first (at least 2 leading words in common). */
export function rankSimilar<T extends { sku: string; title: string }>(sku: string, title: string, existing: T[]): (T & { lead: number; score: number })[] {
  const family = skuFamily(sku);
  const words = titleTokens(title);
  const ranked: (T & { lead: number; score: number })[] = [];
  for (const e of existing) {
    if (e.sku === sku || skuFamily(e.sku) !== family) continue;
    const other = titleTokens(e.title);
    let lead = 0;
    while (lead < words.length && lead < other.length && words[lead] === other[lead]) lead++;
    if (lead < 2) continue;
    // A different model variant (iPhone 17 Pro vs iPhone 17 Pro Max) is never "similar": stop when the
    // first differing word on either side is a model word.
    if (MODEL_WORDS.has(words[lead] ?? '') || MODEL_WORDS.has(other[lead] ?? '')) continue;
    const a = new Set(words), b = new Set(other);
    const overlap = [...a].filter(w => b.has(w)).length / new Set([...a, ...b]).size;
    ranked.push({ ...e, lead, score: lead * 10 + overlap });
  }
  return ranked.sort((x, y) => y.score - x.score);
}

/**
 * Category tags for a new product, copied from the most similar existing Shopify product (see
 * rankSimilar) that has at least one category tag.
 */
export function suggestCategoryTags(sku: string, title: string, existing: { sku: string; title: string; tags: string[] }[]): { tags: string[]; fromSku: string } | null {
  for (const e of rankSimilar(sku, title, existing)) {
    const tags = e.tags.filter(isCategoryTag);
    if (tags.some(t => t.startsWith('cat_'))) return { tags: [...new Set(tags)].sort(), fromSku: e.sku };
  }
  return null;
}

export function planCreates(candidates: DesiredState[], locations: Record<string, string>, context: { shopifyTitles?: string[]; erpTitles?: string[]; existing?: { sku: string; title: string; tags: string[] }[] } = {}): { creates: { sku: string; input: ProductSetInput; categoryFrom: string | null }[]; skipped: { sku: string; reason: string }[] } {
  const creates: { sku: string; input: ProductSetInput; categoryFrom: string | null }[] = [];
  const skipped: { sku: string; reason: string }[] = [];
  // A title that already exists in Shopify, or on more than one ERP article, may be an accidental
  // duplicate in the ERP: the draft is still created, but tagged for review.
  const shopifyTitles = new Set((context.shopifyTitles ?? []).map(titleKey));
  const erpTitleCount = new Map<string, number>();
  for (const t of context.erpTitles ?? []) erpTitleCount.set(titleKey(t), (erpTitleCount.get(titleKey(t)) ?? 0) + 1);
  for (const d of candidates) {
    if (!d.product.title) { skipped.push({ sku: d.sku, reason: 'geen titel' }); continue; }
    if (d.variant.priceCents === undefined) { skipped.push({ sku: d.sku, reason: 'geen prijs' }); continue; }
    if (d.create.giftCard) { skipped.push({ sku: d.sku, reason: 'cadeaubon' }); continue; }
    if (d.product.status === 'ARCHIVED') { skipped.push({ sku: d.sku, reason: 'gearchiveerd in ERP' }); continue; }
    const inventoryQuantities = Object.entries(d.inventory)
      .filter(([name]) => locations[name])
      .map(([name, quantity]) => ({ locationId: locations[name], name: 'available' as const, quantity: Math.max(0, quantity) }));
    const metafields = SYNCED_METAFIELDS.flatMap(m => {
      const value = d.metafields[metafieldId(m)];
      return value === undefined ? [] : [{ namespace: m.namespace, key: m.key, type: m.type, value }];
    });
    const category = suggestCategoryTags(d.sku, d.product.title, context.existing ?? []);
    const duplicateTitle = shopifyTitles.has(titleKey(d.product.title)) || (erpTitleCount.get(titleKey(d.product.title)) ?? 0) > 1;
    const tags = [NEW_PRODUCT_TAG, ...(duplicateTitle ? [DUPLICATE_TITLE_TAG] : []),
      ...(category ? [CATEGORY_REVIEW_TAG, ...category.tags] : [NO_CATEGORY_TAG]), `main_sku_${d.sku.replace(/^0+/, '')}`];
    creates.push({
      sku: d.sku,
      categoryFrom: category?.fromSku ?? null,
      input: {
        title: d.product.title,
        ...(d.product.vendor ? { vendor: d.product.vendor } : {}),
        ...(d.product.productType ? { productType: d.product.productType } : {}),
        status: 'DRAFT',
        tags,
        productOptions: [{ name: 'Title', values: [{ name: 'Default Title' }] }],
        metafields,
        variants: [{
          optionValues: [{ optionName: 'Title', name: 'Default Title' }],
          sku: d.sku,
          price: formatMoney(d.variant.priceCents),
          ...(d.variant.compareAtCents ? { compareAtPrice: formatMoney(d.variant.compareAtCents) } : {}),
          ...(d.variant.taxable !== undefined ? { taxable: d.variant.taxable } : {}),
          ...(d.create.barcode ? { barcodes: [{ value: d.create.barcode }] } : {}),
          inventoryItem: { tracked: d.create.tracked ?? true, ...(d.create.requiresShipping !== undefined ? { requiresShipping: d.create.requiresShipping } : {}) },
          inventoryQuantities,
        }],
      },
    });
  }
  return { creates, skipped };
}

/** Tag to keep a Shopify-only product as it is (no stock 0, no archive). */
export const KEEP_TAG = 'erp-negeren';

/**
 * Always on, also when the cleanup setting is off: an ACTIVE product of which no SKU is in the ERP any
 * more may not stay for sale. Once all its variants have been missing for afterHours it goes to draft
 * (a refurbished device to UNLISTED)
 * and its positive stock to 0 (a draft that still holds stock gets the stock reset only). Archiving and
 * deleting stay manual. erp-negeren is respected.
 */
export function planDeactivateMissing(input: {
  missing: CurrentState[]; all: CurrentState[]; erpSkus: Set<string>; firstMissing: Map<string, Date>; now: Date;
  locations: Record<string, string>; afterHours: number; maxUnlist?: number;
}): { inventory: Plan['inventory']; deactivate: { productId: string; title: string; skus: string[]; status: 'DRAFT' | 'UNLISTED' }[]; changes: Change[]; unlistDeferred: number } {
  const inventory: Plan['inventory'] = [];
  const changes: Change[] = [];
  const deactivate: { productId: string; title: string; skus: string[]; status: 'DRAFT' | 'UNLISTED' }[] = [];
  const maxUnlist = input.maxUnlist ?? MAX_UNLIST_PER_RUN;
  let unlisted = 0;
  let unlistDeferred = 0;
  const byProduct = new Map<string, CurrentState[]>();
  for (const v of input.all) byProduct.set(v.productId, [...(byProduct.get(v.productId) ?? []), v]);
  const seen = new Set<string>();
  for (const v of input.missing) {
    if (seen.has(v.productId)) continue;
    seen.add(v.productId);
    if (v.status === 'ARCHIVED' || v.tags.includes(KEEP_TAG)) continue;
    const variants = byProduct.get(v.productId) ?? [v];
    const allGone = variants.every(x => !input.erpSkus.has(x.sku)
      && (input.now.getTime() - (input.firstMissing.get(x.sku)?.getTime() ?? input.now.getTime())) >= input.afterHours * 3_600_000);
    if (!allGone) continue;
    // A draft that still holds stock (an earlier stock write failed, or it was already a draft) only gets
    // the stock reset, so a partial failure always recovers in a later run.
    // A refurbished device stays reachable (UNLISTED, see targetStatus), but only once Shopify's stock is
    // already 0: while stock remains (this run writes the 0) it goes to draft first, and becomes UNLISTED in
    // a next run, a batch at a time like the other old drafts. Anything else goes to draft.
    const shopifyStock = variants.reduce((sum, x) => sum + Object.values(x.inventory).reduce((a, q) => a + Math.max(0, q), 0), 0);
    const unlist = isRefurbished(v.metafields[REFURBISHED_METAFIELD], v.title) && shopifyStock === 0;
    // An UNLISTED page that has stock again (while out of the ERP) goes back to draft until the 0 is written.
    if (v.status === 'ACTIVE' || (v.status === 'DRAFT' && unlist && !v.tags.includes(NEW_PRODUCT_TAG)) || (v.status === 'UNLISTED' && !unlist)) {
      const status = unlist ? 'UNLISTED' as const : 'DRAFT' as const;
      if (v.status === 'DRAFT' && unlisted >= maxUnlist) unlistDeferred++;
      else {
        if (v.status === 'DRAFT') unlisted++;
        deactivate.push({ productId: v.productId, title: v.title, skus: variants.map(x => x.sku), status });
        changes.push({ sku: v.sku, scope: 'product', field: 'status', oldValue: v.status, newValue: status });
      }
    }
    for (const x of variants) {
      for (const [location, quantity] of Object.entries(x.inventory)) {
        const locationId = input.locations[location];
        if (!locationId || quantity <= 0) continue;
        inventory.push({ inventoryItemId: x.inventoryItemId, locationId, quantity: 0 });
        changes.push({ sku: x.sku, scope: 'inventory', field: location, oldValue: String(quantity), newValue: '0' });
      }
    }
  }
  return { inventory, deactivate, changes, unlistDeferred };
}

/**
 * Articles that are no longer in the ERP but still in Shopify (active or draft): stock to 0 at every
 * location right away, and archive the product once all its variants have been missing for
 * archiveAfterHours and no longer have stock. Products with the tag erp-negeren are left alone.
 */
export function planMissing(input: {
  missing: CurrentState[]; all: CurrentState[]; erpSkus: Set<string>; firstMissing: Map<string, Date>; now: Date;
  locations: Record<string, string>; archiveAfterHours: number;
}): { inventory: Plan['inventory']; archive: { productId: string; title: string; skus: string[] }[]; changes: Change[]; kept: number } {
  const inventory: Plan['inventory'] = [];
  const changes: Change[] = [];
  const archive: { productId: string; title: string; skus: string[] }[] = [];
  let kept = 0;
  const byProduct = new Map<string, CurrentState[]>();
  for (const v of input.all) byProduct.set(v.productId, [...(byProduct.get(v.productId) ?? []), v]);
  const seenProducts = new Set<string>();
  for (const v of input.missing) {
    if (v.status === 'ARCHIVED') continue;
    if (v.tags.includes(KEEP_TAG)) { kept++; continue; }
    for (const [location, quantity] of Object.entries(v.inventory)) {
      const locationId = input.locations[location];
      if (!locationId || quantity <= 0) continue;
      inventory.push({ inventoryItemId: v.inventoryItemId, locationId, quantity: 0 });
      changes.push({ sku: v.sku, scope: 'inventory', field: location, oldValue: String(quantity), newValue: '0' });
    }
    if (seenProducts.has(v.productId)) continue;
    seenProducts.add(v.productId);
    const variants = byProduct.get(v.productId) ?? [v];
    // Archive only once the stock is already 0 everywhere (set by an earlier run), so a product is
    // never archived while it still has stock, even if a stock write fails in this run.
    const allGoneLongEnough = variants.every(x => !input.erpSkus.has(x.sku) && Object.values(x.inventory).every(q => q <= 0)
      && (input.now.getTime() - (input.firstMissing.get(x.sku)?.getTime() ?? input.now.getTime())) >= input.archiveAfterHours * 3_600_000);
    if (allGoneLongEnough) {
      archive.push({ productId: v.productId, title: v.title, skus: variants.map(x => x.sku) });
      changes.push({ sku: v.sku, scope: 'product', field: 'status', oldValue: v.status, newValue: 'ARCHIVED' });
    }
  }
  return { inventory, archive, changes, kept };
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Total number of field changes a plan would write; used for the safety brake. */
export const planSize = (plan: Plan) => plan.changes.length;
