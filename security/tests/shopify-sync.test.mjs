import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as nodeCrypto from 'node:crypto';
const plain = v => JSON.parse(JSON.stringify(v));
const read = p => fs.readFileSync(new URL('../../' + p, import.meta.url), 'utf8');

async function loadModules(db = null) {
  const context = vm.createContext({ console, Date, Number, Object, Error, String, Array, RegExp, Set, Map, Math, Promise, JSON, URL, URLSearchParams, setTimeout });
  const modules = new Map();
  const internal = { '@/lib/shopify/enrich': 'lib/shopify/enrich.ts', '@/lib/shopify/seo': 'lib/shopify/seo.ts', '@/lib/shopify/retitle': 'lib/shopify/retitle.ts', '@/lib/shopify/laptop': 'lib/shopify/laptop.ts', '@/lib/shopify/publish': 'lib/shopify/publish.ts', '@/lib/shopify/plan': 'lib/shopify/plan.ts', '@/lib/shopify/state': 'lib/shopify/state.ts', '@/lib/shopify/pending': 'lib/shopify/pending.ts', '@/lib/shopify/client': 'lib/shopify/client.ts', '@/lib/shopify/sync': 'lib/shopify/sync.ts', '@/lib/shopify/redirects': 'lib/shopify/redirects.ts', '@/lib/shopify/redirectTarget': 'lib/shopify/redirectTarget.ts', '@/lib/marketing/merchantFeed': 'lib/marketing/merchantFeed.ts' };
  let n = 0;
  async function load(path) {
    if (modules.has(path)) return modules.get(path);
    const code = ts.transpileModule(read(path), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
    const m = new vm.SourceTextModule(code, { context, identifier: path });
    modules.set(path, m);
    await m.link(async spec => {
      if (internal[spec]) return load(internal[spec]);
      const e = { 'server-only': {}, 'node:crypto': { randomUUID: () => 'key-' + ++n, createHash: nodeCrypto.createHash }, '@/lib/supabaseAdmin': { supabaseAdmin: db } }[spec];
      assert.ok(e, 'unexpected import ' + spec);
      return new vm.SyntheticModule(Object.keys(e), function () { for (const [k, v] of Object.entries(e)) this.setExport(k, v); }, { context });
    });
    if (m.status === 'linked') await m.evaluate();
    return m;
  }
  const ns = async p => (await load(p)).namespace;
  return { retitle: await ns('lib/shopify/retitle.ts'), plan: await ns('lib/shopify/plan.ts'), state: await ns('lib/shopify/state.ts'), pending: await ns('lib/shopify/pending.ts'), client: await ns('lib/shopify/client.ts'), sync: db ? await ns('lib/shopify/sync.ts') : null };
}

const csvRow = (over = {}) => ({
  'Variant SKU [ID]': 'SKU1', Title: 'iPhone 13 128GB', Vendor: 'Apple', Type: 'Smartphone', Status: 'Active',
  'Variant Price': '499,00', 'Variant Compare At Price': '', 'Variant Taxable': 'TRUE',
  'Inventory Available: Microforce Gentbrugge': '2', 'Inventory Available: Microforce Antwerpen': '0',
  'Metafield: custom.refurbished_product': 'TRUE', 'Metafield: magento.tax_bebat [number_decimal]': '0.00', ...over,
});
const current = (over = {}) => ({
  sku: 'SKU1', productId: 'gid://shopify/Product/1', variantId: 'gid://shopify/ProductVariant/11', inventoryItemId: 'gid://shopify/InventoryItem/111',
  title: 'iPhone 13 128GB', vendor: 'Apple', productType: 'Smartphone', status: 'ACTIVE', priceCents: 49900, compareAtCents: null, taxable: true,
  inventory: { 'Microforce Gentbrugge': 2, 'Microforce Antwerpen': 0 }, metafields: { 'custom.refurbished_product': 'true', 'magento.tax_bebat': '0', 'custom.stock_per_location_1': '["Gentbrugge"]' }, tags: [], ...over,
});
const LOCS = { 'Microforce Gentbrugge': 'gid://shopify/Location/1', 'Microforce Antwerpen': 'gid://shopify/Location/2' };

test('money, booleans and decimals are parsed the way the ERP writes them', async () => {
  const { plan } = await loadModules();
  assert.equal(plan.parseMoneyCents('19,95'), 1995);
  assert.equal(plan.parseMoneyCents('1.299,00'), 129900);
  assert.equal(plan.parseMoneyCents('1299.5'), 129950);
  assert.equal(plan.parseMoneyCents(''), null);
  assert.equal(plan.parseBool('TRUE'), true);
  assert.equal(plan.parseBool('false'), false);
  assert.equal(plan.normalizeMetafield('number_decimal', '0.00'), '0');
  assert.equal(plan.normalizeMetafield('number_decimal', '3,5'), plan.normalizeMetafield('number_decimal', '3.50'));
});

test('an identical ERP row and Shopify variant plan no changes', async () => {
  const { plan } = await loadModules();
  const p = plan.planSync({ desired: [plan.desiredFromRow(csvRow())], current: [current()], locations: LOCS });
  assert.equal(p.changes.length, 0);
  assert.equal(p.counts.unchanged, 1);
});

test('titles keep inner double spaces from the ERP, so they match Shopify', async () => {
  const { plan } = await loadModules();
  const t = 'Office Home & Business 2024  PC/MAC';
  const p = plan.planSync({ desired: [plan.desiredFromRow(csvRow({ Title: ' ' + t + ' ' }))], current: [current({ title: t })], locations: LOCS });
  assert.equal(p.changes.length, 0);
});

test('price, stock, status and metafield differences become batched mutations', async () => {
  const { plan } = await loadModules();
  const desired = plan.desiredFromRow(csvRow({ 'Variant Price': '449,00', 'Variant Compare At Price': '499,00', Status: 'Draft', 'Inventory Available: Microforce Antwerpen': '3', 'Metafield: custom.refurbished_product': 'FALSE' }));
  const p = plain(plan.planSync({ desired: [desired], current: [current()], locations: LOCS }));
  assert.deepEqual(p.productUpdates, [{ id: 'gid://shopify/Product/1', status: 'DRAFT' }]);
  assert.deepEqual(p.variantUpdates, [{ productId: 'gid://shopify/Product/1', variants: [{ id: 'gid://shopify/ProductVariant/11', price: '449.00', compareAtPrice: '499.00' }] }]);
  assert.deepEqual(p.inventory, [{ inventoryItemId: 'gid://shopify/InventoryItem/111', locationId: 'gid://shopify/Location/2', quantity: 3 }]);
  // custom.refurbished_product from the CSV, then the store list (Antwerpen now has stock too).
  assert.equal(p.metafields.length, 2);
  assert.equal(p.metafields[0].value, 'false');
  assert.deepEqual(p.metafields[1], { ownerId: 'gid://shopify/Product/1', namespace: 'custom', key: 'stock_per_location_1', type: 'list.single_line_text_field', value: '["Gentbrugge","Antwerpen"]' });
});

test('nothing is created or deleted: one-sided and duplicate SKUs are only counted', async () => {
  const { plan } = await loadModules();
  const p = plan.planSync({
    desired: [plan.desiredFromRow(csvRow({ 'Variant SKU [ID]': 'ONLY-ERP' })), plan.desiredFromRow(csvRow({ 'Variant SKU [ID]': 'DUP', 'Variant Price': '1,00' }))],
    current: [current({ sku: 'ONLY-SHOP' }), current({ sku: 'DUP' }), current({ sku: 'DUP', variantId: 'gid://shopify/ProductVariant/12' })],
    locations: LOCS,
  });
  assert.equal(p.changes.length, 0);
  assert.equal(p.counts.erpOnly, 1);
  assert.equal(p.counts.shopifyOnly, 1);
  assert.equal(p.counts.duplicateSkus, 1);
  assert.deepEqual(plain(p.unmatched.erpOnly.map(u => [u.sku, u.inventory])), [['ONLY-ERP', { 'Microforce Gentbrugge': 2, 'Microforce Antwerpen': 0 }]]);
  assert.deepEqual(plain(p.unmatched.shopifyOnly), [{ sku: 'ONLY-SHOP', title: 'iPhone 13 128GB', productId: 'gid://shopify/Product/1', inventory: { 'Microforce Gentbrugge': 2, 'Microforce Antwerpen': 0 }, status: 'ACTIVE' }]);
  assert.deepEqual(plain(p.unmatched.duplicate.map(u => u.sku)), ['DUP']);
});

test('archived Shopify-only products are counted separately', async () => {
  const { plan } = await loadModules();
  const p = plan.planSync({ desired: [], current: [current({ sku: 'A' }), current({ sku: 'B', status: 'ARCHIVED', variantId: 'gid://shopify/ProductVariant/12' })], locations: LOCS });
  assert.equal(p.counts.shopifyOnly, 1);
  assert.equal(p.counts.shopifyOnlyArchived, 1);
  assert.deepEqual(plain(p.unmatched.shopifyOnlyArchived.map(u => u.sku)), ['B']);
});

test('stock is only set where the item is stocked; unknown locations are reported', async () => {
  const { plan } = await loadModules();
  const p = plan.planSync({
    desired: [plan.desiredFromRow(csvRow({ 'Inventory Available: Microforce Oudenaarde': '4', 'Inventory Available: Microforce Antwerpen': '5' }))],
    current: [current({ inventory: { 'Microforce Gentbrugge': 2 } })],
    locations: LOCS,
  });
  assert.equal(p.inventory.length, 0);
  assert.equal(p.counts.notStocked, 1);
  assert.deepEqual(plain(p.counts.unknownLocations), ['Microforce Oudenaarde']);
});

test('the bulk export is parsed with inventory levels attached to their variant', async () => {
  const { state } = await loadModules();
  const jsonl = [
    JSON.stringify({ id: 'gid://shopify/ProductVariant/11', sku: 'SKU1', price: '499.00', compareAtPrice: null, taxable: true, inventoryItem: { id: 'gid://shopify/InventoryItem/111' }, product: { id: 'gid://shopify/Product/1', title: 'T', vendor: 'Apple', productType: 'X', status: 'ACTIVE', mf_custom_refurbished_product: { value: 'true' }, mf_magento_tax_bebat: null } }),
    JSON.stringify({ __parentId: 'gid://shopify/ProductVariant/11', location: { id: 'gid://shopify/Location/1', name: 'Microforce Gentbrugge' }, quantities: [{ name: 'available', quantity: 7 }] }),
  ].join('\n');
  const parsed = plain(state.parseBulkVariants(jsonl));
  assert.equal(parsed.variants.length, 1);
  assert.equal(parsed.variants[0].priceCents, 49900);
  assert.deepEqual(parsed.variants[0].inventory, { 'Microforce Gentbrugge': 7 });
  assert.equal(parsed.variants[0].metafields['custom.refurbished_product'], 'true');
  assert.deepEqual(parsed.locations, { 'Microforce Gentbrugge': 'gid://shopify/Location/1' });
});

test('configuration only accepts a myshopify.com domain and both credentials', async () => {
  const { client } = await loadModules();
  assert.equal(client.shopifyConfig({}), null);
  assert.throws(() => client.shopifyConfig({ SHOPIFY_STORE_DOMAIN: 'evil.example.com', SHOPIFY_CLIENT_ID: 'a', SHOPIFY_CLIENT_SECRET: 'b' }), /myshopify/);
  assert.throws(() => client.shopifyConfig({ SHOPIFY_STORE_DOMAIN: 'shop.myshopify.com', SHOPIFY_CLIENT_ID: 'a' }), /verplicht/);
  assert.deepEqual(plain(client.shopifyConfig({ SHOPIFY_STORE_DOMAIN: ' Shop.myshopify.com ', SHOPIFY_CLIENT_ID: 'a', SHOPIFY_CLIENT_SECRET: 'b' })), { domain: 'shop.myshopify.com', clientId: 'a', clientSecret: 'b' });
});

test('client reuses its token, retries server errors and refreshes on 401', async () => {
  const { client } = await loadModules();
  const calls = [];
  const replies = [{ status: 500 }, { status: 401 }, { status: 200, body: { data: { ok: 1 } } }];
  let tokens = 0;
  const fetch = async (url, init) => {
    calls.push([String(url), init?.headers?.['X-Shopify-Access-Token']]);
    if (String(url).endsWith('/oauth/access_token')) { tokens++; return { ok: true, status: 200, json: async () => ({ access_token: 'tok' + tokens, expires_in: 86399 }) }; }
    const r = replies.shift();
    return { ok: r.status === 200, status: r.status, json: async () => r.body };
  };
  const c = client.createShopifyClient({ domain: 'shop.myshopify.com', clientId: 'a', clientSecret: 'b' }, { fetch, sleep: async () => {}, now: () => 0 });
  assert.deepEqual(plain(await c.graphql('{ ok }')), { ok: 1 });
  assert.equal(tokens, 2);
  assert.ok(calls.every(([url]) => url.startsWith('https://shop.myshopify.com/admin/')));
  assert.ok(calls.some(([url]) => url.includes('/api/2026-10/graphql.json')));
});

test('bulk export refuses a non-https download link', async () => {
  const { client } = await loadModules();
  const replies = [{ bulkOperationRunQuery: { bulkOperation: { id: 'b1' }, userErrors: [] } }, { bulkOperation: { status: 'COMPLETED', errorCode: null, url: 'http://insecure.example/x' } }];
  const fetch = async url => String(url).endsWith('/oauth/access_token')
    ? { ok: true, status: 200, json: async () => ({ access_token: 't', expires_in: 86399 }) }
    : { ok: true, status: 200, json: async () => ({ data: replies.shift() }) };
  const c = client.createShopifyClient({ domain: 'shop.myshopify.com', clientId: 'a', clientSecret: 'b' }, { fetch, sleep: async () => {}, now: () => 0 });
  await assert.rejects(c.bulkQuery('{ x }'), /Onveilige/);
});

// ---------- sync run ----------
function fakeDb({ mode = 'shadow', maxChanges = 1500, rows = [csvRow()], running = false, modeAfter = null, createDrafts = false, handleMissing = false, missing = [], staleSkus = [], failRemovalLog = false } = {}) {
  const log = [];
  let settingsReads = 0;
  function from(table) {
    const q = { table, ops: [] };
    const result = () => {
      const write = q.ops.find(o => ['insert', 'upsert', 'update', 'delete'].includes(o[0]));
      if (write) log.push({ table, op: write[0], row: write[1], filters: q.ops.filter(o => ['eq', 'lt', 'not', 'neq'].includes(o[0])) });
      if (table === 'shopify_sync_settings') { settingsReads++; return { data: { mode: settingsReads > 1 && modeAfter ? modeAfter : mode, max_changes: maxChanges, create_drafts: createDrafts, handle_missing: handleMissing }, error: null }; }
      if (table === 'erp_articles') return { data: rows.map(r => ({ sku: r['Variant SKU [ID]'], raw_erp_row: r, updated_at: staleSkus.includes(r['Variant SKU [ID]']) ? '2026-01-01T00:00:00Z' : new Date().toISOString() })), error: null };
      if (table === 'shopify_sku_missing' && !write) return { data: missing, error: null };
      if (table === 'shopify_product_removals' && write?.[0] === 'insert' && failRemovalLog) return { data: null, error: { message: 'db' } };
      if (table === 'shopify_sync_runs' && write?.[0] === 'insert') return running ? { data: null, error: { code: '23505' } } : { data: { id: 'run-1' }, error: null };
      return { data: null, error: null };
    };
    const builder = new Proxy({}, { get(_, k) {
      if (k === 'then') return (yes, no) => Promise.resolve(result()).then(yes, no);
      if (k === 'single' || k === 'maybeSingle') return async () => result();
      return (...args) => { q.ops.push([k, ...args]); return builder; };
    } });
    return builder;
  }
  return { db: { from }, log };
}
function fakeClient(variants, { failInventory = false, failVariantIndex = null, refMetafields = {}, refImages = {}, refDescriptions = {}, orders = [] } = {}) {
  const mutations = [];
  return {
    mutations,
    client: {
      bulkQuery: async () => variants.map(v => JSON.stringify({ id: v.variantId, sku: v.sku, price: (v.priceCents / 100).toFixed(2), compareAtPrice: null, taxable: v.taxable, inventoryPolicy: v.inventoryPolicy, inventoryItem: { id: v.inventoryItemId }, pending: v.pending ? { value: v.pending } : null, product: { id: v.productId, title: v.title, vendor: v.vendor, productType: v.productType, status: v.status, tags: v.tags, mf_custom_refurbished_product: { value: 'true' }, mf_magento_tax_bebat: { value: '0' }, mf_custom_stock_per_location_1: v.metafields['custom.stock_per_location_1'] === undefined ? null : { value: v.metafields['custom.stock_per_location_1'] } } })
        + '\n' + Object.entries(v.inventory).map(([name, q]) => JSON.stringify({ __parentId: v.variantId, location: { id: LOCS[name], name }, quantities: [{ name: 'available', quantity: q }, ...(v.onHand?.[name] !== undefined ? [{ name: 'on_hand', quantity: v.onHand[name] }] : [])] })).join('\n')).join('\n'),
      locations: async () => LOCS,
      graphql: async (query, vars, options) => {
        if (/^query /.test(query.trim()) && query.includes('orders(')) return { orders: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: orders } };
        if (/^query /.test(query.trim())) { if (query.includes('nodes(ids')) return { nodes: (vars.ids ?? []).map(id => ({ id, descriptionHtml: refDescriptions[id] ?? '', metafields: { nodes: refMetafields[id] ?? [] }, media: { nodes: (refImages[id] ?? []).map(image => ({ image })) } })) }; }
        mutations.push([query.match(/mutation (\w+)/)?.[1], plain(vars), options && plain(options)]);
        let userErrors = failInventory && query.includes('inventorySetQuantities') ? [{ message: 'Niet toegestaan' }] : [];
        if (failVariantIndex !== null && query.includes('productVariantsBulkUpdate')) userErrors = [{ field: ['variants', String(failVariantIndex), 'price'], message: 'Ongeldige prijs' }];
        const field = query.match(/\{\s*(\w+)\(/)[1];
        if (field === 'productSet') return { productSet: { product: { id: 'gid://shopify/Product/999' }, userErrors } };
        if (field === 'nodes') return { nodes: (vars.ids ?? []).map(id => ({ id, metafields: { nodes: [] } })) };
        return { [field]: { userErrors } };
      },
    },
  };
}

test('mode off does nothing at all', async () => {
  const { db, log } = fakeDb({ mode: 'off' });
  const { sync } = await loadModules(db);
  const result = await sync.runShopifySync({ trigger: 'cron', actor: 'cron' }, { client: fakeClient([current()]).client });
  assert.deepEqual(plain(result), { status: 'skipped', reason: 'off' });
  assert.equal(log.length, 0);
});

test('missing configuration skips without creating a run', async () => {
  const { db, log } = fakeDb();
  const { sync } = await loadModules(db);
  assert.deepEqual(plain(await sync.runShopifySync({ trigger: 'cron', actor: 'cron' }, { client: null })), { status: 'skipped', reason: 'not_configured' });
  assert.ok(!log.some(l => l.op === 'insert'));
});

test('a second concurrent run is refused by the database', async () => {
  const { db } = fakeDb({ running: true });
  const { sync } = await loadModules(db);
  assert.deepEqual(plain(await sync.runShopifySync({ trigger: 'manual', actor: 'x' }, { client: fakeClient([current()]).client })), { status: 'skipped', reason: 'running' });
});

test('shadow mode records the changes but never writes to Shopify', async () => {
  const { db, log } = fakeDb({ rows: [csvRow({ 'Variant Price': '399,00' })] });
  const { sync } = await loadModules(db);
  const fake = fakeClient([current()]);
  const result = plain(await sync.runShopifySync({ trigger: 'cron', actor: 'cron' }, { client: fake.client }));
  assert.equal(result.status, 'succeeded');
  assert.equal(result.mode, 'shadow');
  assert.equal(fake.mutations.length, 0);
  const recorded = log.find(l => l.table === 'shopify_sync_changes' && l.op === 'insert');
  assert.deepEqual(plain(result.counts.shopifyOnlySkus), []);
  assert.deepEqual(plain(result.counts.erpOnlySkus), []);
  assert.deepEqual(plain(recorded.row).map(r => [r.sku, r.field, r.old_value, r.new_value]), [['SKU1', 'price', '499.00', '399.00']]);
});

test('live mode stops at the safety brake without writing anything', async () => {
  const { db, log } = fakeDb({ mode: 'live', maxChanges: 1, rows: [csvRow({ 'Variant Price': '399,00', Status: 'Draft' })] });
  const { sync } = await loadModules(db);
  const fake = fakeClient([current()]);
  const result = plain(await sync.runShopifySync({ trigger: 'cron', actor: 'cron' }, { client: fake.client }));
  assert.equal(result.status, 'stopped');
  assert.match(result.error, /Noodrem/);
  assert.equal(fake.mutations.length, 0);
  assert.ok(log.some(l => l.table === 'shopify_sync_runs' && l.op === 'update' && l.row.status === 'stopped'));
});

test('live mode writes the changes and records per-SKU errors', async () => {
  const { db, log } = fakeDb({ mode: 'live', rows: [csvRow({ 'Variant Price': '399,00', 'Inventory Available: Microforce Antwerpen': '1' })] });
  const { sync } = await loadModules(db);
  const fake = fakeClient([current()], { failInventory: true });
  const result = plain(await sync.runShopifySync({ trigger: 'cron', actor: 'cron' }, { client: fake.client, idempotencyKey: () => 'k1' }));
  // Antwerpen would get stock, but that stock write fails: the store list is not written either.
  assert.deepEqual(fake.mutations.map(m => m[0]), ['SyncVariants', 'SyncInventory']);
  const inv = fake.mutations[1][1];
  assert.equal(inv.key, 'k1');
  assert.equal(inv.input.quantities[0].changeFromQuantity, null);
  assert.equal(result.status, 'failed');
  assert.equal(result.counts.failedSkus, 1);
  const errorUpdates = log.filter(l => l.table === 'shopify_sync_changes' && l.op === 'update' && l.row.error);
  assert.equal(errorUpdates.length, 2);
  assert.equal(errorUpdates[0].row.error, 'Niet toegestaan');
  // Only the inventory change of SKU1 and the store list that depends on it are marked failed; the price change stays applied.
  assert.deepEqual(plain(errorUpdates[0].filters.filter(f => f[0] === 'eq').map(f => [f[1], f[2]])), [['run_id', 'run-1'], ['sku', 'SKU1'], ['scope', 'inventory'], ['field', 'Microforce Antwerpen']]);
  assert.deepEqual(plain(errorUpdates[1].filters.filter(f => f[0] === 'eq').map(f => [f[1], f[2]])), [['run_id', 'run-1'], ['sku', 'SKU1'], ['scope', 'metafield'], ['field', 'custom.stock_per_location_1']]);
});

test('variant updates are sent in batches of at most 250', async () => {
  const many = Array.from({ length: 251 }, (_, i) => current({ sku: 'V' + i, variantId: 'gid://shopify/ProductVariant/' + (1000 + i), inventoryItemId: 'gid://shopify/InventoryItem/' + (5000 + i) }));
  const { db } = fakeDb({ mode: 'live', rows: many.map(v => csvRow({ 'Variant SKU [ID]': v.sku, 'Variant Price': '1,00' })) });
  const { sync } = await loadModules(db);
  const fake = fakeClient(many);
  const result = plain(await sync.runShopifySync({ trigger: 'cron', actor: 'cron' }, { client: fake.client }));
  assert.equal(result.status, 'succeeded');
  const sizes = fake.mutations.filter(m => m[0] === 'SyncVariants').map(m => m[1].variants.length);
  assert.deepEqual(sizes, [250, 1]);
});

test('a rejected variant only marks that SKU as failed', async () => {
  const two = [current(), current({ sku: 'SKU2', variantId: 'gid://shopify/ProductVariant/12', inventoryItemId: 'gid://shopify/InventoryItem/112' })];
  const { db, log } = fakeDb({ mode: 'live', rows: two.map(v => csvRow({ 'Variant SKU [ID]': v.sku, 'Variant Price': '1,00' })) });
  const { sync } = await loadModules(db);
  const result = plain(await sync.runShopifySync({ trigger: 'cron', actor: 'cron' }, { client: fakeClient(two, { failVariantIndex: 1 }).client }));
  assert.equal(result.counts.failedSkus, 1);
  const errs = log.filter(l => l.table === 'shopify_sync_changes' && l.op === 'update' && l.row.error);
  assert.deepEqual(plain(errs.map(e => [e.filters.find(f => f[1] === 'sku')[2], e.row.error])), [['SKU2', 'Ongeldige prijs']]);
});

test('a rejected metafield batch marks every metafield change in it as failed (atomic mutation)', async () => {
  const two = [current(), current({ sku: 'SKU2', productId: 'gid://shopify/Product/2', variantId: 'gid://shopify/ProductVariant/12', inventoryItemId: 'gid://shopify/InventoryItem/112' })];
  const { db, log } = fakeDb({ mode: 'live', rows: two.map(v => csvRow({ 'Variant SKU [ID]': v.sku, 'Metafield: custom.refurbished_product': 'FALSE' })) });
  const { sync } = await loadModules(db);
  const fake = fakeClient(two);
  const original = fake.client.graphql;
  fake.client.graphql = async (q, v) => q.includes('metafieldsSet') ? { metafieldsSet: { userErrors: [{ field: ['metafields', '1', 'value'], message: 'Ongeldig' }] } } : original(q, v);
  const result = plain(await sync.runShopifySync({ trigger: 'cron', actor: 'cron' }, { client: fake.client }));
  assert.equal(result.counts.failedSkus, 2);
  const errs = log.filter(l => l.table === 'shopify_sync_changes' && l.op === 'update' && l.row.error);
  assert.deepEqual(plain(errs.map(e => e.filters.find(f => f[1] === 'sku')[2]).sort()), ['SKU1', 'SKU2']);
  assert.ok(errs.every(e => e.filters.some(f => f[1] === 'field' && f[2] === 'custom.refurbished_product')));
});

test('the emergency stop halts a live run before the next write', async () => {
  const { db, log } = fakeDb({ mode: 'live', modeAfter: 'off', rows: [csvRow({ 'Variant Price': '399,00', Status: 'Draft' })] });
  const { sync } = await loadModules(db);
  const fake = fakeClient([current()]);
  const result = plain(await sync.runShopifySync({ trigger: 'cron', actor: 'cron' }, { client: fake.client }));
  assert.equal(result.status, 'stopped');
  assert.match(result.error, /Noodstop/);
  assert.equal(fake.mutations.length, 0);
  assert.ok(!log.some(l => l.table === 'shopify_sync_changes' && l.op === 'update' && l.row.applied === true));
});

test('new ERP articles are planned as single-variant draft products tagged erp-nieuw', async () => {
  const { plan } = await loadModules();
  const ok = plan.desiredFromRow(csvRow({ 'Variant SKU [ID]': 'NEW1', Status: 'Active', 'Variant Compare At Price': '599,00', 'Variant Barcode': '1234567890123', 'Variant Inventory Tracker': 'shopify', 'Variant Requires Shipping': 'TRUE', 'Gift Card': 'FALSE', 'Inventory Available: Microforce Antwerpen': '-2', 'Inventory Available: Onbekend': '5' }));
  const archived = plan.desiredFromRow(csvRow({ 'Variant SKU [ID]': 'OLD', Status: 'Archived' }));
  const noPrice = plan.desiredFromRow(csvRow({ 'Variant SKU [ID]': 'NOPRICE', 'Variant Price': '' }));
  const gift = plan.desiredFromRow(csvRow({ 'Variant SKU [ID]': 'GIFT', 'Gift Card': 'TRUE' }));
  const r = plain(plan.planCreates([ok, archived, noPrice, gift], LOCS));
  assert.deepEqual(r.skipped, [{ sku: 'OLD', reason: 'gearchiveerd in ERP' }, { sku: 'NOPRICE', reason: 'geen prijs' }, { sku: 'GIFT', reason: 'cadeaubon' }]);
  assert.equal(r.creates.length, 1);
  const input = r.creates[0].input;
  assert.equal(input.status, 'DRAFT');
  assert.deepEqual(input.tags, ['erp-nieuw', 'geen-categorie', 'main_sku_NEW1']);
  assert.equal(input.title, 'iPhone 13 128GB');
  assert.deepEqual(input.variants[0].optionValues, [{ optionName: 'Title', name: 'Default Title' }]);
  assert.equal(input.variants[0].sku, 'NEW1');
  assert.equal(input.variants[0].price, '499.00');
  assert.equal(input.variants[0].compareAtPrice, '599.00');
  assert.deepEqual(input.variants[0].barcodes, [{ value: '1234567890123' }]);
  assert.deepEqual(input.variants[0].inventoryItem, { tracked: true, requiresShipping: true });
  assert.deepEqual(input.variants[0].inventoryQuantities, [
    { locationId: 'gid://shopify/Location/1', name: 'available', quantity: 2 },
    { locationId: 'gid://shopify/Location/2', name: 'available', quantity: 0 },
  ]);
  assert.deepEqual(input.metafields.map(m => [m.namespace + '.' + m.key, m.value]), [['custom.refurbished_product', 'true'], ['magento.tax_bebat', '0']]);
});

test('the ERP never changes the status of a product still tagged erp-nieuw', async () => {
  const { plan } = await loadModules();
  const p = plan.planSync({ desired: [plan.desiredFromRow(csvRow({ Status: 'Active' }))], current: [current({ status: 'DRAFT', tags: ['erp-nieuw'] })], locations: LOCS });
  assert.equal(p.changes.length, 0);
  assert.equal(p.counts.statusLocked, 1);
  const untagged = plan.planSync({ desired: [plan.desiredFromRow(csvRow({ Status: 'Active' }))], current: [current({ status: 'DRAFT' })], locations: LOCS });
  assert.deepEqual(plain(untagged.productUpdates), [{ id: 'gid://shopify/Product/1', status: 'ACTIVE' }]);
});

test('draft creation is off unless enabled', async () => {
  const { db } = fakeDb({ mode: 'live', rows: [csvRow(), csvRow({ 'Variant SKU [ID]': 'NEW1' })] });
  const { sync } = await loadModules(db);
  const fake = fakeClient([current()]);
  const result = plain(await sync.runShopifySync({ trigger: 'cron', actor: 'cron' }, { client: fake.client }));
  assert.equal(fake.mutations.length, 0);
  assert.equal(result.counts.newDrafts, undefined);
});

test('shadow mode only records planned drafts; live mode creates them without server-error retries', async () => {
  for (const mode of ['shadow', 'live']) {
    const { db, log } = fakeDb({ mode, createDrafts: true, rows: [csvRow(), csvRow({ 'Variant SKU [ID]': 'NEW1' })] });
    const { sync } = await loadModules(db);
    const fake = fakeClient([current()]);
    const result = plain(await sync.runShopifySync({ trigger: 'cron', actor: 'cron' }, { client: fake.client }));
    assert.equal(result.status, 'succeeded');
    assert.equal(result.counts.newDrafts, 1);
    const recorded = plain(log.find(l => l.table === 'shopify_sync_changes' && l.op === 'insert').row);
    assert.deepEqual(recorded.map(r => [r.sku, r.scope, r.field, r.new_value]), [['NEW1', 'product', 'nieuw artikel (draft)', "iPhone 13 128GB — geen categorie gevonden — 0 eigenschappen ingevuld — 0 foto's — geen beschrijving"]]);
    if (mode === 'shadow') assert.equal(fake.mutations.length, 0);
    else {
      assert.deepEqual(fake.mutations.map(m => m[0]), ['CreateDraftProduct']);
      assert.deepEqual(fake.mutations[0][2], { retryServerErrors: false });
      assert.equal(fake.mutations[0][1].input.status, 'DRAFT');
    }
  }
});

test('a suspicious number of new articles creates nothing', async () => {
  const rows = Array.from({ length: 201 }, (_, i) => csvRow({ 'Variant SKU [ID]': 'X' + i }));
  const { db } = fakeDb({ mode: 'live', createDrafts: true, rows });
  const { sync } = await loadModules(db);
  const fake = fakeClient([]);
  const result = plain(await sync.runShopifySync({ trigger: 'cron', actor: 'cron' }, { client: fake.client }));
  assert.match(result.counts.createBlocked, /verdacht veel/);
  assert.equal(fake.mutations.length, 0);
});

test('at most 50 drafts are created per run', async () => {
  const rows = Array.from({ length: 60 }, (_, i) => csvRow({ 'Variant SKU [ID]': 'N' + i }));
  const { db } = fakeDb({ mode: 'live', createDrafts: true, rows });
  const { sync } = await loadModules(db);
  const fake = fakeClient([]);
  const result = plain(await sync.runShopifySync({ trigger: 'cron', actor: 'cron' }, { client: fake.client }));
  assert.equal(fake.mutations.length, 50);
  assert.equal(result.counts.newDraftsPending, 10);
});

test('client does not retry server errors when asked (non-idempotent create)', async () => {
  const { client } = await loadModules();
  let calls = 0;
  const fetch = async url => String(url).endsWith('/oauth/access_token')
    ? { ok: true, status: 200, json: async () => ({ access_token: 't', expires_in: 86399 }) }
    : (calls++, { ok: false, status: 502, json: async () => ({}) });
  const c = client.createShopifyClient({ domain: 'shop.myshopify.com', clientId: 'a', clientSecret: 'b' }, { fetch, sleep: async () => {}, now: () => 0 });
  await assert.rejects(c.graphql('mutation X { x }', {}, { retryServerErrors: false }), /HTTP 502/);
  assert.equal(calls, 1);
});

test('duplicate ERP titles are listed per article, case and spacing ignored', async () => {
  const { plan } = await loadModules();
  const d = [
    plan.desiredFromRow(csvRow({ 'Variant SKU [ID]': 'A', Title: 'iPhone 16  Black', 'Variant Price': '549,00' })),
    plan.desiredFromRow(csvRow({ 'Variant SKU [ID]': 'B', Title: 'iphone 16 black', 'Variant Price': '529,00', Status: 'Draft' })),
    plan.desiredFromRow(csvRow({ 'Variant SKU [ID]': 'C', Title: 'Uniek' })),
  ];
  const list = plain(plan.duplicateTitles(d, [current({ sku: 'A' })]));
  assert.deepEqual(list.map(x => [x.sku, x.priceCents, x.status, x.productId ?? null]), [['A', 54900, 'ACTIVE', 'gid://shopify/Product/1'], ['B', 52900, 'DRAFT', null]]);
});

test('a new draft whose title already exists is still created but tagged for review', async () => {
  const { plan } = await loadModules();
  const dup = plan.desiredFromRow(csvRow({ 'Variant SKU [ID]': 'NEW1', Title: 'iPhone 13 128GB' }));
  const other = plan.desiredFromRow(csvRow({ 'Variant SKU [ID]': 'NEW2', Title: 'Ander toestel' }));
  const twin = plan.desiredFromRow(csvRow({ 'Variant SKU [ID]': 'NEW3', Title: 'Tweeling' }));
  const r = plain(plan.planCreates([dup, other, twin], LOCS, { shopifyTitles: ['iPhone 13  128GB'], erpTitles: ['iPhone 13 128GB', 'Ander toestel', 'Tweeling', 'tweeling'] }));
  assert.deepEqual(r.creates.map(c => [c.sku, c.input.tags.includes('controle-dubbele-titel')]), [['NEW1', true], ['NEW2', false], ['NEW3', true]]);
});

test('quiet runs are pruned after 24 hours, other runs after 30 days', async () => {
  const { db, log } = fakeDb();
  const { sync } = await loadModules(db);
  await sync.runShopifySync({ trigger: 'cron', actor: 'cron' }, { client: fakeClient([current()]).client });
  const deletes = plain(log.filter(l => l.table === 'shopify_sync_runs' && l.op === 'delete'));
  assert.equal(deletes.length, 2);
  const quiet = deletes.find(d => d.filters.some(f => f[1] === 'counts->>changes'));
  assert.deepEqual(quiet.filters.filter(f => f[0] === 'eq').map(f => [f[1], f[2]]), [['status', 'succeeded'], ['counts->>changes', '0']]);
  const hours = (Date.now() - new Date(quiet.filters.find(f => f[0] === 'lt')[2]).getTime()) / 3_600_000;
  assert.ok(hours > 23.9 && hours < 24.1);
});

test('a different model variant is never used as the most similar product', async () => {
  const { plan } = await loadModules();
  const existing = [
    { sku: '211000041000', title: 'iPhone 17 Pro Max 512GB Orange Refurbished 5* M', tags: ['cat_iPhone', 'cat_iPhone 17 Pro Max'] },
    { sku: '211000041001', title: 'iPhone 17 Pro 256GB Silver Refurbished 4*', tags: ['cat_iPhone', 'cat_iPhone 17 Pro'] },
    { sku: '211000041002', title: 'iPhone 17 512GB Orange Refurbished 5* M', tags: ['cat_iPhone', 'cat_iPhone 17'] },
  ];
  assert.equal(plain(plan.suggestCategoryTags('211000042231', 'iPhone 17 Pro 512GB Orange Refurbished 5* M', existing)).fromSku, '211000041001');
  assert.equal(plain(plan.suggestCategoryTags('211000042232', 'iPhone 17 256GB Mist Blue Refurbished 5*', existing)).fromSku, '211000041002');
  assert.equal(plan.suggestCategoryTags('211000042233', 'iPhone 17 Pro Max 1TB Blue', existing.slice(1)), null);
});

test('category tags are copied from the most similar product in the same SKU family', async () => {
  const { plan } = await loadModules();
  const existing = [
    { sku: '211000037140', title: 'iPhone 13 128GB Blue Refurbished 4*', tags: ['attribute_set_code_Refurbished iPhones', 'cat_iPhone', 'cat_iPhone 13', 'cat_microforce', 'main_sku_211000037140', 'erp-nieuw'] },
    { sku: '211000037999', title: 'iPhone 13 Mini 128GB Red Refurbished 4*', tags: ['attribute_set_code_Refurbished iPhones', 'cat_iPhone', 'cat_iPhone 13 Mini', 'cat_microforce'] },
    { sku: '207000037217', title: 'iPhone 13 Mini 128GB Red sleeve', tags: ['cat_Accessoires'] },
    { sku: '211000030000', title: 'iPhone 13 Mini kapot', tags: ['cat_'] },
  ];
  const s = plain(plan.suggestCategoryTags('211000040892', 'iPhone 13 Mini 128GB Red Refurbished 5*', existing));
  assert.deepEqual(s, { tags: ['attribute_set_code_Refurbished iPhones', 'cat_iPhone', 'cat_iPhone 13 Mini', 'cat_microforce'], fromSku: '211000037999' });
  assert.equal(plan.suggestCategoryTags('211000040000', 'Samsung A55 5G', existing), null);
  assert.equal(plan.suggestCategoryTags('216000040000', 'iPhone 13 Mini 128GB', existing), null);
});

test('a new draft gets the copied category tags, a review tag and its own main_sku tag', async () => {
  const { plan } = await loadModules();
  const d = plan.desiredFromRow(csvRow({ 'Variant SKU [ID]': '211000040892', Title: 'iPhone 13 Mini 128GB Red Refurbished 5*' }));
  const r = plain(plan.planCreates([d], LOCS, { existing: [{ sku: '211000037999', title: 'iPhone 13 Mini 128GB Red Refurbished 4*', tags: ['cat_iPhone', 'cat_iPhone 13 Mini', 'main_sku_211000037999'] }] }));
  assert.deepEqual(r.creates[0].input.tags, ['erp-nieuw', 'controle-categorie', 'cat_iPhone', 'cat_iPhone 13 Mini', 'main_sku_211000040892']);
  assert.equal(r.creates[0].categoryFrom, '211000037999');
});

test('an article no longer in the ERP gets stock 0 first; after 24 hours without stock its product is archived', async () => {
  const mk = stock => current({ sku: 'GONE', productId: 'gid://shopify/Product/7', variantId: 'gid://shopify/ProductVariant/77', inventoryItemId: 'gid://shopify/InventoryItem/777', inventory: { 'Microforce Gentbrugge': stock, 'Microforce Antwerpen': 0 } });
  for (const [hours, stock, zeroed, archived] of [[2, 1, true, false], [25, 1, true, false], [25, 0, false, true]]) {
    const { db, log } = fakeDb({ mode: 'live', handleMissing: true, missing: [{ sku: 'GONE', first_missing_at: new Date(Date.now() - hours * 3_600_000).toISOString() }] });
    const { sync } = await loadModules(db);
    const fake = fakeClient([current(), mk(stock)]);
    await sync.runShopifySync({ trigger: 'cron', actor: 'cron' }, { client: fake.client });
    const inv = fake.mutations.find(m => m[0] === 'SyncInventory');
    assert.equal(!!inv, zeroed);
    if (zeroed) assert.deepEqual(inv[1].input.quantities.map(q => [q.inventoryItemId, q.quantity]), [['gid://shopify/InventoryItem/777', 0]]);
    const productUpdates = fake.mutations.filter(m => m[0] === 'SyncProduct').map(m => m[1].product);
    assert.deepEqual(productUpdates, archived ? [{ id: 'gid://shopify/Product/7', status: 'ARCHIVED' }] : []);
    const removalLog = log.find(l => l.table === 'shopify_product_removals' && l.op === 'insert');
    assert.equal(!!removalLog, archived);
    if (archived) assert.equal(plain(removalLog.row).actor, 'synchronisatie');
  }
});

test('an automatic archive gets its 301 right away when the app may write redirects', async () => {
  const gone = current({ sku: 'GONE', productId: 'gid://shopify/Product/7', variantId: 'gid://shopify/ProductVariant/77', inventoryItemId: 'gid://shopify/InventoryItem/777', inventory: { 'Microforce Gentbrugge': 0 } });
  const { db, log } = fakeDb({ mode: 'live', handleMissing: true, missing: [{ sku: 'GONE', first_missing_at: new Date(Date.now() - 25 * 3_600_000).toISOString() }] });
  const { sync } = await loadModules(db);
  const fake = fakeClient([current(), gone]);
  const base = fake.client.graphql;
  const created = [];
  fake.client.graphql = async (query, vars, options) => {
    const name = query.match(/(?:query|mutation) (\w+)/)?.[1];
    if (name === 'AppScopes') return { currentAppInstallation: { accessScopes: [{ handle: 'write_online_store_navigation' }] } };
    if (name === 'ProductInfo') return { product: { id: vars.id, title: 'Oud toestel', handle: 'oud-toestel', collections: { nodes: [{ handle: 'iphone' }] } } };
    if (name === 'Siblings') return { products: { nodes: [] } };
    if (name === 'RedirectByPath' || name === 'RedirectsByTarget') return { urlRedirects: { nodes: [] } };
    if (name === 'RedirectCreate') { created.push(plain(vars)); return { urlRedirectCreate: { userErrors: [] } }; }
    return base(query, vars, options);
  };
  const r = plain(await sync.runShopifySync({ trigger: 'cron', actor: 'cron' }, { client: fake.client }));
  assert.equal(r.status, 'succeeded');
  assert.deepEqual(created, [{ path: '/products/oud-toestel', target: '/collections/iphone' }]);
  const row = plain(log.find(l => l.table === 'shopify_product_removals' && l.op === 'insert').row);
  assert.equal(row.redirect, '/products/oud-toestel → /collections/iphone');
  assert.equal(row.detail, 'automatisch: niet meer in het ERP');
});

test('missing articles are only tracked, not changed, while the setting is off; erp-negeren is respected', async () => {
  const gone = current({ sku: 'GONE', productId: 'gid://shopify/Product/7', inventoryItemId: 'gid://shopify/InventoryItem/777', inventory: { 'Microforce Gentbrugge': 3 } });
  const off = fakeDb({ mode: 'live' });
  let { sync } = await loadModules(off.db);
  let fake = fakeClient([current(), gone]);
  await sync.runShopifySync({ trigger: 'cron', actor: 'cron' }, { client: fake.client });
  assert.equal(fake.mutations.length, 0);
  assert.ok(off.log.some(l => l.table === 'shopify_sku_missing' && l.op === 'upsert'));
  const kept = fakeDb({ mode: 'live', handleMissing: true, missing: [{ sku: 'GONE', first_missing_at: '2026-01-01T00:00:00Z' }] });
  ({ sync } = await loadModules(kept.db));
  fake = fakeClient([current(), { ...gone, tags: ['erp-negeren'] }]);
  const r = plain(await sync.runShopifySync({ trigger: 'cron', actor: 'cron' }, { client: fake.client }));
  assert.equal(fake.mutations.length, 0);
  assert.equal(r.counts.missingKept, 1);
});

test('a product is not archived while another of its variants is still in the ERP', async () => {
  const { plan } = await loadModules();
  const a = current({ sku: 'A', productId: 'P', inventory: {} });
  const b = current({ sku: 'B', productId: 'P', variantId: 'v2', inventory: {} });
  const m = plain(plan.planMissing({ missing: [b], all: [a, b], erpSkus: new Set(['A']), firstMissing: new Map([['B', new Date('2026-01-01')]]), now: new Date('2026-02-01'), locations: LOCS, archiveAfterHours: 24 }));
  assert.equal(m.archive.length, 0);
});

test('rows not refreshed by the recent ERP imports no longer count as ERP articles', async () => {
  const { db } = fakeDb({ rows: [csvRow(), csvRow({ 'Variant SKU [ID]': 'OLD' })], staleSkus: ['OLD'] });
  const { sync } = await loadModules(db);
  const r = plain(await sync.runShopifySync({ trigger: 'cron', actor: 'cron' }, { client: fakeClient([current(), current({ sku: 'OLD', variantId: 'v9' })]).client }));
  assert.equal(r.counts.notInExport, 1);
  assert.equal(r.counts.shopifyOnly, 1);
});

test('more than 100 articles disappearing at once are held, also after the first hour', async () => {
  const many = Array.from({ length: 101 }, (_, i) => current({ sku: 'G' + i, productId: 'gid://shopify/Product/' + (100 + i), variantId: 'v' + i, inventoryItemId: 'i' + i, inventory: { 'Microforce Gentbrugge': 1 } }));
  const first = fakeDb({ mode: 'live', handleMissing: true });
  let { sync } = await loadModules(first.db);
  let fake = fakeClient([current(), ...many]);
  let r = plain(await sync.runShopifySync({ trigger: 'cron', actor: 'cron' }, { client: fake.client }));
  assert.match(r.counts.missingBlocked, /verdacht veel/);
  assert.equal(fake.mutations.length, 0);
  assert.ok(first.log.some(l => l.table === 'shopify_sku_missing' && l.op === 'update' && l.row.held === true));
  // Two hours later the batch is still on hold.
  const later = fakeDb({ mode: 'live', handleMissing: true, missing: many.map(v => ({ sku: v.sku, first_missing_at: new Date(Date.now() - 2 * 3_600_000).toISOString(), held: true })) });
  ({ sync } = await loadModules(later.db));
  fake = fakeClient([current(), ...many]);
  r = plain(await sync.runShopifySync({ trigger: 'cron', actor: 'cron' }, { client: fake.client }));
  assert.equal(fake.mutations.length, 0);
  assert.equal(r.counts.missingHeld, 101);
});

test('releasing held articles is admin-only and needs confirmation', () => {
  const actions = read('app/admin/erp/shopify/actions.ts');
  assert.match(actions, /export async function releaseMissingAction\(formData: FormData\) \{\n  await requireAccess\('erp', 'write', true\);\n  if \(formData\.get\('confirm'\) !== 'on'\)/);
});

test('an automatic archive is logged right after it succeeds; a log failure stops the run', async () => {
  const gone = current({ sku: 'GONE', productId: 'gid://shopify/Product/7', variantId: 'gid://shopify/ProductVariant/77', inventoryItemId: 'gid://shopify/InventoryItem/777', inventory: { 'Microforce Gentbrugge': 0 } });
  const { db } = fakeDb({ mode: 'live', handleMissing: true, missing: [{ sku: 'GONE', first_missing_at: '2026-01-01T00:00:00Z' }], failRemovalLog: true });
  const { sync } = await loadModules(db);
  const r = plain(await sync.runShopifySync({ trigger: 'cron', actor: 'cron' }, { client: fakeClient([current(), gone]).client }));
  assert.equal(r.status, 'failed');
  assert.match(r.error, /kon niet in het opruimlogboek/);
});

test('cron route requires the cron secret and the job runs after the ERP import', () => {
  const route = read('app/api/shopify-sync/route.ts');
  assert.match(route, /bearerMatches\(request\.headers\.get\('authorization'\), process\.env\.CRON_SECRET\)/);
  const crons = JSON.parse(read('vercel.json')).crons;
  assert.deepEqual(crons.find(c => c.path === '/api/shopify-sync'), { path: '/api/shopify-sync', schedule: '5-59/15 * * * *' });
});

test('admin page guards: mode and manual run are admin-only, the stop button needs ERP write', () => {
  const page = read('app/admin/erp/shopify/actions.ts');
  assert.match(page, /async function saveSettingsAction[\s\S]*?requireAccess\('erp', 'write', true\)/);
  assert.match(page, /async function runNowAction[\s\S]*?requireAccess\('erp', 'write', true\)/);
  assert.match(page, /async function stopAction[\s\S]*?requireAccess\('erp', 'write', false\)/);
  assert.match(page, /\.eq\('id', true\)\.eq\('version', current\.version\)\.select\('mode'\)/);
  assert.match(page, /if \(!stopped\) redirect\(back\(\{ error: 'Noodstop mislukt/);
  assert.match(read('app/admin/erp/shopify/page.tsx'), /requirePageAccess\('erp'\)/);
  assert.match(page, /\.eq\('version', version\)/);
});

test('the ERP import keeps the complete CSV row for the Shopify sync', () => {
  assert.match(read('lib/erpSync.ts'), /raw_erp_row: row,/);
});

// ---------- properties of new drafts ----------
async function loadEnrich() {
  const context = vm.createContext({ Set, Map, Object, Array, String, RegExp, Number, JSON });
  const code = ts.transpileModule(read('lib/shopify/enrich.ts'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
  const m = new vm.SourceTextModule(code, { context });
  await m.link(() => { throw new Error('no imports'); });
  await m.evaluate();
  return m.namespace;
}
const mf = (k, value, type = 'single_line_text_field') => { const [namespace, key] = k.split('.'); return { namespace, key, type, value }; };

test('title parsing: stars, capacities and colour codes', async () => {
  const e = await loadEnrich();
  assert.equal(e.starsOf('iPhone 16 256GB Black Refurbished 5* M'), '5');
  assert.equal(e.capacitiesOf('MacBook Pro 16" L21 M1 Max 32GB 1TB SSD SG'), '1tb,32gb');
  assert.equal(e.capacitiesOf('HP ZBook Power G9 I7 32GB 512SSD 15"'), '32gb,512gb');
  assert.equal(e.sameColour('MacBook Pro 14" M1-Pro 16GB 512SSD SG Refurbished 4*', 'Space Grey'), true);
  assert.equal(e.sameColour('iPhone 13 Mini 128GB Red Refurbished 5*', 'Blue'), false);
});

test('a new draft gets condition from its stars and other properties only from matching references', async () => {
  const e = await loadEnrich();
  const refs = [
    { sku: 'A', title: 'MacBook Pro 16" L21 M1 Pro 32GB 1TB SSD SL Refurbished 4*', lead: 6, metafields: [
      mf('magento.display_diagonal', '40,64 cm (16")'), mf('magento.processor_family', 'Apple M1 Pro'), mf('magento.conditie', '4* Zeer Goed'),
      mf('magento.colour_of_product', 'Silver'), mf('magento.internal_memory', '32 GB'), mf('custom.wat_mag_je_verwachten_', 'tekst 4 sterren', 'multi_line_text_field')] },
    { sku: 'B', title: 'MacBook Pro 16" M19 I9 32GB 1TB SSD SG Refurbished 5*', lead: 3, metafields: [
      mf('magento.colour_of_product', 'Space Grey'), mf('custom.color_swatch', 'gid://shopify/Metaobject/1', 'metaobject_reference'),
      mf('magento.internal_memory', '32 GB'), mf('custom.wat_mag_je_verwachten_', 'tekst 5 sterren', 'multi_line_text_field'), mf('magento.processor_family', 'Intel Core i9')] },
    { sku: 'C', title: 'MacBook Pro 16" L21 M1 Max 64GB 2TB SSD SL Refurbished 4*', lead: 7, metafields: [
      mf('magento.processor_family', 'Apple M1 Max'), mf('magento.display_diagonal', '40,64 cm (16")'), mf('magento.internal_memory', '64 GB'),
      mf('custom.dealer_price', '1480.0', 'number_decimal'), mf('magento.manufacturer', 'APPLE'), mf('judgeme.badge', '<div>', 'string'), mf('global.title_tag', 'x', 'string')] },
    { sku: 'D', title: 'MacBook Pro 16" L21 M1 Max 32GB 1TB SSD SL Refurbished 4*', lead: 7, metafields: [
      mf('magento.internal_memory', '32 GB'), mf('magento.solid_state_drive_capacity', '1 TB')] },
  ];
  const r = e.enrichMetafields('MacBook Pro 16" L21 M1 Max 32GB 1TB SSD SG Refurbished 5*', [refs[2], refs[3], refs[0], refs[1]]);
  const got = Object.fromEntries(r.metafields.map(m => [m.namespace + '.' + m.key, m.value]));
  assert.deepEqual(got, {
    'magento.conditie': '5* Als Nieuw',
    'magento.colour_of_product': 'Space Grey', 'custom.color_swatch': 'gid://shopify/Metaobject/1',
    'magento.internal_memory': '32 GB', 'magento.solid_state_drive_capacity': '1 TB',
    'custom.wat_mag_je_verwachten_': 'tekst 5 sterren',
    'magento.processor_family': 'Apple M1 Max', 'magento.display_diagonal': '40,64 cm (16")',
  });
  assert.equal(r.sources['magento.processor_family'], 'C');
  assert.equal(r.sources['magento.internal_memory'], 'D');
  assert.equal(r.sources['magento.colour_of_product'], 'B');
  assert.equal(r.sources['magento.conditie'], 'titel');
});

test('the Color Swatch comes from the same colour by title, preferring the same model', async () => {
  const e = await loadEnrich();
  const sw = (id) => mf('custom.color_swatch', 'gid://shopify/Metaobject/' + id, 'metaobject_reference');
  const plus = { sku: 'P', title: 'iPhone 15 Plus 256GB Yellow Refurbished 4* M', lead: 3, metafields: [sw('geel')] };
  const same = { sku: 'S', title: 'iPhone 15 256GB Yellow Refurbished 5* M', lead: 3, metafields: [sw('lichtgeel')] };
  const blue = { sku: 'B', title: 'iPhone 15 128GB Blue Refurbished 5* M', lead: 3, metafields: [sw('blauw')] };
  const swatch = refs => plain(e.enrichMetafields('iPhone 15 128GB Yellow Refurbished 4* M', refs).metafields).find(m => m.key === 'color_swatch')?.value;
  assert.equal(swatch([plus, blue, same]), 'gid://shopify/Metaobject/lichtgeel');
  assert.equal(swatch([blue, plus]), 'gid://shopify/Metaobject/geel');
  assert.equal(swatch([blue]), undefined);
});

test('a different model never gives its hardware or memory, even with equal capacities', async () => {
  const e = await loadEnrich();
  assert.equal(e.modelOf('MacBook Pro 16" L21 M1 Max 32GB 1TB SSD SG Refurbished 5*'), 'macbook pro 16 l21 m1 max');
  assert.equal(e.modelOf('iPhone 13 Mini 128GB Red Refurbished 5*'), 'iphone 13 mini');
  const r = e.enrichMetafields('iPhone 13 Mini 128GB Red Refurbished 5*', [
    { sku: 'P', title: 'iPhone 13 Pro 128GB Graphite Refurbished 5*', lead: 2, metafields: [mf('magento.internal_memory', '6 GB'), mf('magento.internal_storage_capacity', '128 GB'), mf('magento.backcamera', '12 MP x3')] },
  ]);
  // Nothing from the other model; the storage comes from the title itself.
  assert.deepEqual(plain(r.metafields).map(m => m.key), ['conditie', 'internal_storage_capacity']);
  assert.equal(r.sources['magento.internal_storage_capacity'], 'titel');
});

test('Apple Watch: the band colour is no part of the model, and the band is never copied', async () => {
  const e = await loadEnrich();
  const t = 'Apple Watch Series Ultra2 49mm Nat Titanium/Olive GPS 4G 5*M';
  assert.equal(e.modelOf(t), 'apple watch series ultra2 49mm gps 4g');
  assert.equal(e.modelOf('Apple Watch Series Ultra2 49mm Black Titan/Black GPS 4G 5*M'), 'apple watch series ultra2 49mm gps 4g');
  const ref = { sku: '216000041323', title: 'Apple Watch Series Ultra2 49mm Nat Titanium/Black GPS 4G 5*M', lead: 3, metafields: [
    mf('magento.processor_model', 'Apple S9'), mf('magento.modelwatch', 'Series Ultra 2'), mf('magento.smartwatchband', 'Zwart'), mf('magento.smartwatchcolorcase', 'Naturel Titanium')] };
  const got = Object.fromEntries(plain(e.enrichMetafields(t, [ref]).metafields).map(m => [m.key, m.value]));
  assert.equal(got.processor_model, 'Apple S9');
  assert.equal(got.modelwatch, 'Series Ultra 2');
  assert.equal(got.smartwatchband, undefined);
});

test('the most specific colour wins: Rose Gold never gets Gold', async () => {
  const e = await loadEnrich();
  const gold = { sku: 'G', title: 'iPhone 6s 64GB Gold Refurbished 5*', lead: 3, metafields: [mf('magento.colour_of_product', 'Gold')] };
  const rose = { sku: 'R', title: 'iPhone 6s 32GB Rose Gold Refurbished 4*', lead: 2, metafields: [mf('magento.colour_of_product', 'Rose Gold')] };
  const t = 'iPhone 6s 64GB Rose Gold Refurbished 5*';
  assert.equal(plain(e.enrichMetafields(t, [gold, rose]).metafields).find(m => m.key === 'colour_of_product').value, 'Rose Gold');
  assert.equal(plain(e.enrichMetafields(t, [gold]).metafields).find(m => m.key === 'colour_of_product'), undefined);
});

test('a reference from another model line gives no model properties', async () => {
  const e = await loadEnrich();
  const r = e.enrichMetafields('HP ZBook Power G9 I7 32GB 512SSD Refurbished 4*', [{ sku: 'X', title: 'HP ZBook Fury 17 G8', lead: 2, metafields: [mf('magento.processor_family', 'Intel Core i7')] }]);
  // No processor from the other model line; memory and SSD come from the title.
  assert.deepEqual(plain(r.metafields).map(m => m.key + '=' + m.value), ['conditie=4* Zeer Goed', 'internal_memory=32 GB', 'solid_state_drive_capacity=512 GB']);
});

test('memory and storage are read from the title when no reference has the same capacities', async () => {
  const e = await loadEnrich();
  const f = t => plain(e.capacityFieldsFromTitle(t)).map(m => m.key + '=' + m.value);
  assert.deepEqual(f('MacBook Pro 14" L24 M4 16GB 1TB SSD SB Refurbished 5* M'), ['internal_memory=16 GB', 'solid_state_drive_capacity=1 TB']);
  assert.deepEqual(f('MacBook Air 13 M2 16GB 1TBSSD Midnight 5*'), ['internal_memory=16 GB', 'solid_state_drive_capacity=1 TB']);
  assert.deepEqual(f('MacBook Air 13" M1 8GB 256GB SG Refurbished 4* M'), ['internal_memory=8 GB', 'solid_state_drive_capacity=256 GB']);
  assert.deepEqual(f('Dell Latitude 5440 i5-1345U 16GB 512GB SSD 14" W11 Refurbished 4*'), ['internal_memory=16 GB', 'solid_state_drive_capacity=512 GB']);
  assert.deepEqual(f('iPhone 13 128GB Midnight Refurbished 5* M'), ['internal_storage_capacity=128 GB']);
  assert.deepEqual(f('Apple Watch Series 10 46mm GPS Silver Refurbished 5*'), []);
  // A reference of the same model with other capacities gives the processor, not the SSD.
  const ref = { sku: 'R', title: 'MacBook Pro 14" L24 M4 16GB 512SSD Black Refurbished 5* M', lead: 3, metafields: [mf('magento.internal_memory', '16 GB'), mf('magento.solid_state_drive_capacity', '512 GB'), mf('magento.processor_family', 'Apple M4')] };
  const r = e.enrichMetafields('MacBook Pro 14" L24 M4 16GB 1TB SSD SB Refurbished 5* M', [ref]);
  const got = Object.fromEntries(plain(r.metafields).map(m => [m.key, m.value]));
  assert.equal(got.solid_state_drive_capacity, '1 TB');
  assert.equal(got.processor_family, 'Apple M4');
  assert.equal(r.sources['magento.solid_state_drive_capacity'], 'titel');
});

test('live draft creation sends the filled properties with the product', async () => {
  const { db } = fakeDb({ mode: 'live', createDrafts: true, rows: [csvRow(), csvRow({ 'Variant SKU [ID]': 'SKU1NEW', Title: 'iPhone 13 128GB Blue Refurbished 4*' })] });
  const { sync } = await loadModules(db);
  const fake = fakeClient([current({ title: 'iPhone 13 128GB Blue Refurbished 5*' })], { refMetafields: { 'gid://shopify/Product/1': [mf('magento.backcamera', '12 MP'), mf('magento.colour_of_product', 'Blue')] } });
  await sync.runShopifySync({ trigger: 'cron', actor: 'cron' }, { client: fake.client });
  const created = fake.mutations.find(m => m[0] === 'CreateDraftProduct')[1].input.metafields.map(m => `${m.namespace}.${m.key}=${m.value}`);
  assert.ok(created.includes('magento.conditie=4* Zeer Goed'));
  assert.ok(created.includes('magento.backcamera=12 MP'));
  assert.ok(created.includes('magento.colour_of_product=Blue'));
});

// ---------- photos of new drafts ----------
const img = (w, h, n = 1) => ({ url: `https://cdn.shopify.com/files/p${n}-${w}x${h}.jpg`, width: w, height: h, altText: 'MacBook Pro 16" L21 M1 Max 64GB 2TB SSD SG Refurbished 4* - simple kopen bij Microforce | Apple-specialist' });

test('image quality: at least 1000 px long side, 500 px short side, no strips', async () => {
  const e = await loadEnrich();
  assert.equal(e.goodImage(img(1280, 782)), true);
  assert.equal(e.goodImage(img(800, 800)), false);
  assert.equal(e.goodImage(img(1200, 300)), false);
  assert.equal(e.goodImage(img(24, 1368)), false);
  assert.equal(e.goodImage({ url: 'x', width: null, height: null, altText: null }), false);
});

test('photos come only from the same model and colour, only the good ones, with the new title in the alt text', async () => {
  const e = await loadEnrich();
  const title = 'MacBook Pro 16" L21 M1 Max 32GB 1TB SSD SG Refurbished 5*';
  const refs = [
    { sku: 'PRO', title: 'MacBook Pro 16" L21 M1 Pro 32GB 1TB SSD SG Refurbished 5*', lead: 6, metafields: [mf('magento.colour_of_product', 'Space Grey')], images: [img(2000, 2000, 9)] },
    { sku: 'SILVER', title: 'MacBook Pro 16" L21 M1 Max 64GB 2TB SSD SL Refurbished 4*', lead: 7, metafields: [mf('magento.colour_of_product', 'Silver')], images: [img(2000, 2000, 8)] },
    { sku: 'GREY', title: 'MacBook Pro 16" L21 M1 Max 64GB 2TB SSD SG Refurbished 4*', lead: 7, metafields: [mf('magento.colour_of_product', 'Space Grey')], images: [img(1280, 782, 1), img(400, 300, 2), img(1280, 784, 3)] },
  ];
  const r = plain(e.pickImages(title, refs));
  assert.equal(r.fromSku, 'GREY');
  assert.deepEqual(r.files.map(f => f.originalSource), [img(1280, 782, 1).url, img(1280, 784, 3).url]);
  assert.match(r.files[0].alt, /^MacBook Pro 16" L21 M1 Max 32GB 1TB SSD SG Refurbished 5\* - simple kopen bij Microforce/);
  assert.equal(r.files[0].contentType, 'IMAGE');
  assert.equal(e.pickImages(title, [refs[0], refs[1], { ...refs[2], images: [img(500, 500)] }]), null);
});

test('a new draft without usable photos gets the tag geen-afbeelding; with photos they are sent along', async () => {
  for (const [images, expectFiles] of [[[img(400, 400)], false], [[img(1600, 1200)], true]]) {
    const { db } = fakeDb({ mode: 'live', createDrafts: true, rows: [csvRow(), csvRow({ 'Variant SKU [ID]': 'SKU1NEW', Title: 'iPhone 13 128GB Blue Refurbished 4*' })] });
    const { sync } = await loadModules(db);
    const fake = fakeClient([current({ title: 'iPhone 13 128GB Blue Refurbished 5*' })], { refMetafields: { 'gid://shopify/Product/1': [mf('magento.colour_of_product', 'Blue')] }, refImages: { 'gid://shopify/Product/1': images } });
    await sync.runShopifySync({ trigger: 'cron', actor: 'cron' }, { client: fake.client });
    const input = fake.mutations.find(m => m[0] === 'CreateDraftProduct')[1].input;
    assert.equal(Array.isArray(input.files) && input.files.length === 1, expectFiles);
    assert.equal(input.tags.includes('geen-afbeelding'), !expectFiles);
  }
});

test('a new draft takes over the description of the same model, otherwise it is tagged geen-beschrijving', async () => {
  for (const [html, expectDescription] of [['<p>' + 'woord '.repeat(150) + '</p>', true], ['<p>kort</p>', false]]) {
    const { db } = fakeDb({ mode: 'live', createDrafts: true, rows: [csvRow(), csvRow({ 'Variant SKU [ID]': 'SKU1NEW', Title: 'iPhone 13 128GB Blue Refurbished 4*' })] });
    const { sync } = await loadModules(db);
    const fake = fakeClient([current({ title: 'iPhone 13 128GB Blue Refurbished 5*' })], { refDescriptions: { 'gid://shopify/Product/1': html } });
    await sync.runShopifySync({ trigger: 'cron', actor: 'cron' }, { client: fake.client });
    const input = fake.mutations.find(m => m[0] === 'CreateDraftProduct')[1].input;
    assert.equal(input.descriptionHtml === html, expectDescription);
    assert.equal(input.tags.includes('geen-beschrijving'), !expectDescription);
  }
});

test('capacity-free models keep their numeric generation and never borrow hardware across generations', async () => {
  const e = await loadEnrich();
  assert.equal(e.modelOf('Apple Watch Series 8 45mm SG Refurbished 5*'), 'apple watch series 8 45mm');
  assert.equal(e.modelOf('Apple Watch Series 7 45mm SG Refurbished 4*'), 'apple watch series 7 45mm');
  const result = e.enrichMetafields('Apple Watch Series 8 45mm SG Refurbished 5*', [{
    sku: 'REF', title: 'Apple Watch Series 7 45mm SG Refurbished 4*', lead: 3,
    metafields: [mf('magento.processor_family', 'Older generation')],
  }]);
  assert.equal(plain(result.metafields).find(m => m.key === 'processor_family'), undefined);
});

test('photo candidates include a same-model, same-colour product even beyond the top 15 references', async () => {
  const e = await loadEnrich();
  const ranked = [...Array.from({ length: 15 }, (_, i) => ({ title: `iPhone 13 128GB ${['Red', 'Pink', 'Green'][i % 3]} Refurbished 4*`, n: i })), { title: 'iPhone 13 256GB Blue Refurbished 5*', n: 99 }, { title: 'iPhone 13 Mini 128GB Blue Refurbished 5*', n: 100 }];
  const c = plain(e.photoCandidates('iPhone 13 128GB Blue Refurbished 4*', ranked, 3));
  assert.equal(c[0].n, 99);
  assert.ok(!c.some(x => x.n === 100));
});

test('photos for titles without a colour (laptops) and hyphen-insensitive models', async () => {
  const e = await loadEnrich();
  assert.equal(e.modelOf('MacBook Pro 16" L21 M1-Max 32GB 1TB SSD SG Refurbished 4*'), e.modelOf('MacBook Pro 16" L21 M1 Max 32GB 1TB SSD SG Refurbished 5*'));
  const hp = { sku: 'HP', title: 'HP ZBook Power G9 I7 32GB 1TB SSD 15" W11 Refurbished 5*', lead: 6, metafields: [], images: [img(1110, 678)] };
  assert.equal(plain(e.pickImages('HP ZBook Power G9 I7 32GB 512SSD 15" W11 Refurbished 5*', [hp])).fromSku, 'HP');
  // A coloured title never takes photos from a colourless reference, and vice versa.
  assert.equal(e.pickImages('iPhone 13 128GB Blue Refurbished 4*', [{ ...hp, title: 'iPhone 13 256GB Refurbished 5*' }]), null);
  assert.equal(e.pickImages('HP ZBook Power G9 I7 32GB 512SSD Refurbished 5*', [{ ...hp, title: 'HP ZBook Power G9 I7 32GB 1TB SSD Silver Refurbished 5*' }]), null);
  // Colour from the reference title when its colour field is missing.
  const sg = { sku: 'SG', title: 'MacBook Pro 16" L21 M1-Max 32GB 512SSD SG Refurbished 5* M', lead: 7, metafields: [], images: [img(1280, 800)] };
  assert.equal(plain(e.pickImages('MacBook Pro 16" L21 M1 Max 32GB 1TB SSD SG Refurbished 5*', [sg])).fromSku, 'SG');
});

test('colour words never become part of a capacity-free model (Space-Grey = SG)', async () => {
  const e = await loadEnrich();
  assert.equal(e.modelOf('Apple Watch Series 8 45mm Space-Grey Refurbished 4*'), e.modelOf('Apple Watch Series 8 45mm SG Refurbished 5*'));
  assert.equal(e.modelOf('Apple Watch Series 8 45mm Space-Grey Refurbished 4*'), 'apple watch series 8 45mm');
});

test('products whose ERP variants disagree are listed as conflicted', async () => {
  const { plan } = await loadModules();
  const p = plan.planSync({
    desired: [plan.desiredFromRow(csvRow({ Status: 'Draft' })), plan.desiredFromRow(csvRow({ 'Variant SKU [ID]': 'SKU2', Title: 'Other', Status: 'Draft' }))],
    current: [current(), current({ sku: 'SKU2', variantId: 'gid://shopify/ProductVariant/12', inventoryItemId: 'gid://shopify/InventoryItem/112' })],
    locations: LOCS,
  });
  assert.deepEqual([...p.conflictedProducts], ['gid://shopify/Product/1']);
  assert.equal(p.productUpdates.length, 0);
});

test('cleanup setting off: an active product without any SKU in the ERP goes to draft (stock 0) after an hour', async () => {
  const mk = (over = {}) => current({ sku: 'GONE', productId: 'gid://shopify/Product/7', variantId: 'gid://shopify/ProductVariant/77', inventoryItemId: 'gid://shopify/InventoryItem/777', inventory: { 'Microforce Gentbrugge': 4, 'Microforce Antwerpen': 0 }, ...over });
  for (const [hours, over, drafted, zeroed = drafted] of [[0.5, {}, false], [2, {}, true], [2, { status: 'DRAFT' }, false, true], [2, { status: 'ARCHIVED' }, false], [2, { tags: ['erp-negeren'] }, false]]) {
    const { db } = fakeDb({ mode: 'live', missing: [{ sku: 'GONE', first_missing_at: new Date(Date.now() - hours * 3_600_000).toISOString() }] });
    const { sync } = await loadModules(db);
    const fake = fakeClient([current(), mk(over)]);
    await sync.runShopifySync({ trigger: 'cron', actor: 'cron' }, { client: fake.client });
    const productUpdates = fake.mutations.filter(m => m[0] === 'SyncProduct').map(m => m[1].product);
    assert.deepEqual(productUpdates, drafted ? [{ id: 'gid://shopify/Product/7', status: 'DRAFT' }] : [], JSON.stringify([hours, over]));
    const inv = fake.mutations.find(m => m[0] === 'SyncInventory');
    assert.equal(!!inv, zeroed);
    if (zeroed) assert.deepEqual(inv[1].input.quantities.map(q => [q.inventoryItemId, q.quantity]), [['gid://shopify/InventoryItem/777', 0]]);
  }
});

test('a product that still has one SKU in the ERP is never put on draft; held articles are left alone', async () => {
  const keep = current({ sku: 'SKU1', productId: 'gid://shopify/Product/7' });
  const gone = current({ sku: 'GONE', productId: 'gid://shopify/Product/7', variantId: 'gid://shopify/ProductVariant/77', inventoryItemId: 'gid://shopify/InventoryItem/777' });
  const old = new Date(Date.now() - 5 * 3_600_000).toISOString();
  let { db } = fakeDb({ mode: 'live', missing: [{ sku: 'GONE', first_missing_at: old }] });
  let { sync } = await loadModules(db);
  let fake = fakeClient([keep, gone]);
  await sync.runShopifySync({ trigger: 'cron', actor: 'cron' }, { client: fake.client });
  assert.equal(fake.mutations.filter(m => m[0] === 'SyncProduct' && m[1].product.status === 'DRAFT').length, 0);
  ({ db } = fakeDb({ mode: 'live', missing: [{ sku: 'GONE', first_missing_at: old, held: true }] }));
  ({ sync } = await loadModules(db));
  fake = fakeClient([current(), current({ sku: 'GONE', productId: 'gid://shopify/Product/8', variantId: 'gid://shopify/ProductVariant/88', inventoryItemId: 'gid://shopify/InventoryItem/888' })]);
  await sync.runShopifySync({ trigger: 'cron', actor: 'cron' }, { client: fake.client });
  assert.equal(fake.mutations.filter(m => m[0] === 'SyncProduct').length, 0);
});

test('a product put on draft because it left the ERP gets a 301 when the app may write redirects', async () => {
  const gone = current({ sku: 'GONE', productId: 'gid://shopify/Product/7', variantId: 'gid://shopify/ProductVariant/77', inventoryItemId: 'gid://shopify/InventoryItem/777' });
  const { db } = fakeDb({ mode: 'live', missing: [{ sku: 'GONE', first_missing_at: new Date(Date.now() - 2 * 3_600_000).toISOString() }] });
  const { sync } = await loadModules(db);
  const fake = fakeClient([current(), gone]);
  const base = fake.client.graphql;
  const created = [];
  fake.client.graphql = async (query, vars, options) => {
    const name = query.match(/(?:query|mutation) (\w+)/)?.[1];
    if (name === 'AppScopes') return { currentAppInstallation: { accessScopes: [{ handle: 'write_online_store_navigation' }] } };
    if (name === 'ProductInfo') return { product: { id: vars.id, title: 'Oud toestel', handle: 'oud-toestel', collections: { nodes: [] } } };
    if (name === 'Siblings') return { products: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } };
    if (name === 'RedirectByPath' || name === 'RedirectsByTarget') return { urlRedirects: { nodes: [] } };
    if (name === 'RedirectCreate') { created.push(plain(vars)); return { urlRedirectCreate: { userErrors: [] } }; }
    return base(query, vars, options);
  };
  const r = plain(await sync.runShopifySync({ trigger: 'cron', actor: 'cron' }, { client: fake.client }));
  assert.equal(r.status, 'succeeded');
  assert.deepEqual(created, [{ path: '/products/oud-toestel', target: '/collections/all' }]);
});

test('a sold-out refurbished device becomes UNLISTED (reachable by URL), anything else keeps the ERP status', async () => {
  const { plan } = await loadModules();
  const refurb = 'iPhone 13 128GB Blue Refurbished 4*';
  const zero = { 'Inventory Available: Microforce Gentbrugge': '0', 'Inventory Available: Microforce Antwerpen': '0' };
  const empty = { 'Microforce Gentbrugge': 0, 'Microforce Antwerpen': 0 };
  const status = (row, cur) => plain(plan.planSync({ desired: [plan.desiredFromRow(csvRow(row))], current: [current(cur)], locations: LOCS })).productUpdates[0]?.status;
  assert.equal(status({ Title: refurb, Status: 'Draft', ...zero }, { title: refurb, inventory: empty }), 'UNLISTED');
  // Shopify still has stock, the ERP has none: no draft (404) first, UNLISTED in the same run right after the 0 is written.
  const pending = plain(plan.planSync({ desired: [plan.desiredFromRow(csvRow({ Title: refurb, Status: 'Draft', ...zero }))], current: [current({ title: refurb })], locations: LOCS }));
  assert.equal(pending.productUpdates[0]?.status, undefined);
  assert.deepEqual(pending.unlistAfterStock.map(u => [u.productId, u.from]), [['gid://shopify/Product/1', 'ACTIVE']]);
  assert.equal(status({ Title: refurb, Status: 'Draft' }, { title: refurb }), 'DRAFT', 'still stock: the ERP draft stands');
  const kabel = { 'Metafield: custom.refurbished_product': 'FALSE' };
  assert.equal(status({ Title: 'Lightning kabel 2m', Status: 'Draft', ...zero, ...kabel }, { title: 'Lightning kabel 2m', inventory: empty, metafields: { 'custom.refurbished_product': 'false' } }), 'DRAFT');
  // The ERP attribute decides, not the title: "Nieuw in Box" with Refurbished Product = true becomes UNLISTED,
  // a title with "Refurbished" but the attribute false stays draft.
  const nib = 'MacBook Air 15" E26 M5 16GB 1TB SSD Midnight (nieuw in Box)M';
  assert.equal(status({ Title: nib, Status: 'Draft', ...zero }, { title: nib, status: 'DRAFT', inventory: empty }), 'UNLISTED');
  assert.equal(status({ Title: refurb, Status: 'Draft', ...zero, ...kabel }, { title: refurb, inventory: empty, metafields: { 'custom.refurbished_product': 'false' } }), 'DRAFT');
  // Without the attribute (column and metafield absent) the title still decides.
  const noAttr = csvRow({ Title: nib, Status: 'Draft', ...zero }); delete noAttr['Metafield: custom.refurbished_product'];
  assert.equal(plain(plan.planSync({ desired: [plan.desiredFromRow(noAttr)], current: [current({ title: nib, status: 'DRAFT', inventory: empty, metafields: {} })], locations: LOCS })).productUpdates[0]?.status, undefined);
  assert.equal(plan.isRefurbished(null, refurb), true);
  assert.equal(plan.isRefurbished('false', refurb), false);
  assert.equal(plan.isRefurbished('true', nib), true);
  assert.equal(status({ Title: refurb, Status: 'Draft', ...zero }, { title: refurb, status: 'UNLISTED', inventory: empty }), undefined, 'already unlisted: no change');
  assert.equal(status({ Title: refurb, Status: 'Active' }, { title: refurb, status: 'UNLISTED', inventory: empty }), 'ACTIVE', 'back in stock: active again');
  assert.equal(status({ Title: refurb, Status: 'Draft', ...zero }, { title: refurb, inventory: empty, tags: ['erp-nieuw'] }), undefined, 'erp-nieuw keeps its status');
  const noColumns = csvRow({ Title: refurb, Status: 'Draft' });
  delete noColumns['Inventory Available: Microforce Gentbrugge']; delete noColumns['Inventory Available: Microforce Antwerpen'];
  assert.equal(plain(plan.planSync({ desired: [plan.desiredFromRow(noColumns)], current: [current({ title: refurb, inventory: { 'Microforce Gentbrugge': 3, 'Microforce Antwerpen': 0 } })], locations: LOCS })).productUpdates[0]?.status, 'DRAFT', 'no stock column: Shopify stock counts, not 0');
});

test('the sold-out rule looks at every variant of the product, whatever the row order', async () => {
  const { plan } = await loadModules();
  const refurb = 'MacBook Air M1 8GB 256SSD Refurbished 4*';
  const rows = [['A', '0'], ['B', '2']].map(([sku, q]) => plan.desiredFromRow(csvRow({ 'Variant SKU [ID]': sku, Title: refurb, Status: 'Draft', 'Inventory Available: Microforce Gentbrugge': q, 'Inventory Available: Microforce Antwerpen': '0' })));
  const cur = ['A', 'B'].map((sku, i) => current({ sku, variantId: 'gid://shopify/ProductVariant/' + (i + 1), inventoryItemId: 'gid://shopify/InventoryItem/' + (i + 1), title: refurb, inventory: { 'Microforce Gentbrugge': 0, 'Microforce Antwerpen': 0 } }));
  for (const desired of [rows, [...rows].reverse()]) {
    assert.equal(plain(plan.planSync({ desired, current: cur, locations: LOCS })).productUpdates[0]?.status, 'DRAFT');
  }
  // A stocked variant that is not in the ERP counts as well.
  const onlyShopify = current({ sku: 'C', variantId: 'gid://shopify/ProductVariant/9', inventoryItemId: 'gid://shopify/InventoryItem/9', title: refurb, inventory: { 'Microforce Gentbrugge': 1, 'Microforce Antwerpen': 0 } });
  assert.equal(plain(plan.planSync({ desired: [rows[0]], current: [cur[0], onlyShopify], locations: LOCS })).productUpdates[0]?.status, 'DRAFT');
  assert.equal(plain(plan.planSync({ desired: [rows[0]], current: [cur[0]], locations: LOCS })).productUpdates[0]?.status, 'UNLISTED');
});

test('unlisted refurbished devices stay in the publication scope, also after leaving the ERP', () => {
  const sync = read('lib/shopify/sync.ts');
  assert.match(sync, /for \(const a of missingDeactivations\) if \(a\.status === 'UNLISTED'\) managed\.add\(a\.productId\)/);
  assert.match(sync, /if \(v\.status === 'UNLISTED' && isRefurbished\(v\.metafields\[REFURBISHED_METAFIELD\], v\.title\)\) managed\.add\(v\.productId\)/);
  assert.ok(sync.indexOf('managed.add') < sync.indexOf('const ensureOnStore'));
});

test('old drafts move to UNLISTED a batch per run; a device selling out now is never held back', async () => {
  const { plan } = await loadModules();
  const zero = { 'Inventory Available: Microforce Gentbrugge': '0', 'Inventory Available: Microforce Antwerpen': '0' };
  const empty = { 'Microforce Gentbrugge': 0, 'Microforce Antwerpen': 0 };
  const n = [1, 2, 3, 4];
  const desired = n.map(i => plan.desiredFromRow(csvRow({ 'Variant SKU [ID]': 'S' + i, Title: `iPhone 12 64GB Black Refurbished ${i}*`, Status: 'Draft', ...zero })));
  const cur = n.map(i => current({ sku: 'S' + i, productId: 'gid://shopify/Product/' + i, variantId: 'gid://shopify/ProductVariant/' + i, inventoryItemId: 'gid://shopify/InventoryItem/' + i, title: `iPhone 12 64GB Black Refurbished ${i}*`, status: i === 4 ? 'ACTIVE' : 'DRAFT', inventory: empty }));
  const p = plain(plan.planSync({ desired, current: cur, locations: LOCS, maxUnlist: 2 }));
  assert.deepEqual(p.productUpdates.filter(u => u.status).map(u => [u.id.split('/').pop(), u.status]), [['1', 'UNLISTED'], ['2', 'UNLISTED'], ['4', 'UNLISTED']]);
  assert.equal(p.counts.unlistDeferred, 1);
  assert.equal(plan.MAX_UNLIST_PER_RUN, 75);
});

test('a refurbished device that leaves the ERP becomes UNLISTED without a redirect; other products go to draft', async () => {
  const { plan } = await loadModules();
  const old = new Date('2026-01-01T00:00:00Z');
  const now = new Date('2026-01-02T00:00:00Z');
  const a = current({ sku: 'R1', productId: 'gid://shopify/Product/1', title: 'iPad Air 4 64GB Refurbished 5*', inventory: { 'Microforce Gentbrugge': 0, 'Microforce Antwerpen': 0 } });
  const b = current({ sku: 'K1', productId: 'gid://shopify/Product/2', variantId: 'gid://shopify/ProductVariant/22', inventoryItemId: 'gid://shopify/InventoryItem/222', title: 'Lightning kabel 2m', inventory: { 'Microforce Gentbrugge': 0, 'Microforce Antwerpen': 0 }, metafields: { 'custom.refurbished_product': 'false' } });
  const d = plain(plan.planDeactivateMissing({ missing: [a, b], all: [a, b], erpSkus: new Set(), firstMissing: new Map([['R1', old], ['K1', old]]), now, locations: LOCS, afterHours: 1 }));
  assert.deepEqual(d.deactivate.map(x => [x.title, x.status]), [['iPad Air 4 64GB Refurbished 5*', 'UNLISTED'], ['Lightning kabel 2m', 'DRAFT']]);
  // Stock still in Shopify: draft first (the 0 is written in this run); an old draft becomes UNLISTED, a batch per run.
  const stocked = current({ sku: 'R2', productId: 'gid://shopify/Product/3', variantId: 'gid://shopify/ProductVariant/33', inventoryItemId: 'gid://shopify/InventoryItem/333', title: 'iPad Air 4 64GB Refurbished 4*', inventory: { 'Microforce Gentbrugge': 1, 'Microforce Antwerpen': 0 } });
  const drafts = [4, 5].map(i => current({ sku: 'D' + i, productId: 'gid://shopify/Product/' + i, variantId: 'gid://shopify/ProductVariant/' + i, inventoryItemId: 'gid://shopify/InventoryItem/' + i, status: 'DRAFT', title: `iPhone 11 64GB Black Refurbished ${i}*`, inventory: { 'Microforce Gentbrugge': 0, 'Microforce Antwerpen': 0 } }));
  const all = [stocked, ...drafts];
  const e = plain(plan.planDeactivateMissing({ missing: all, all, erpSkus: new Set(), firstMissing: new Map(all.map(x => [x.sku, old])), now, locations: LOCS, afterHours: 1, maxUnlist: 1 }));
  assert.deepEqual(e.deactivate.map(x => [x.title, x.status]), [['iPad Air 4 64GB Refurbished 4*', 'DRAFT'], ['iPhone 11 64GB Black Refurbished 4*', 'UNLISTED']]);
  assert.equal(e.unlistDeferred, 1);
  assert.deepEqual(e.inventory.map(x => x.quantity), [0]);
  const back = current({ sku: 'U1', productId: 'gid://shopify/Product/7', status: 'UNLISTED', title: 'iPhone 11 64GB Red Refurbished 4*', inventory: { 'Microforce Gentbrugge': 2, 'Microforce Antwerpen': 0 } });
  const f = plain(plan.planDeactivateMissing({ missing: [back], all: [back], erpSkus: new Set(), firstMissing: new Map([['U1', old]]), now, locations: LOCS, afterHours: 1 }));
  assert.deepEqual(f.deactivate.map(x => x.status), ['DRAFT'], 'unlisted with stock again: draft until the 0 is written');
  const sync = read('lib/shopify/sync.ts');
  assert.match(sync, /missingDeactivations\.filter\(a => a\.status === 'DRAFT'\)/);
  assert.match(sync, /maxUnlist: Math\.max\(0, MAX_UNLIST_PER_RUN - plan\.counts\.unlistedFromDraft\)/);
  assert.match(sync, /status === 'ACTIVE' \|\| status === 'UNLISTED'/);
  assert.match(read('lib/shopify/publish.ts'), /query: "status:active OR status:unlisted"/);
});

test('the store list follows the stock per store after the run; Oudenaarde and unstocked locations are ignored', async () => {
  const { plan } = await loadModules();
  const stores = p => plain(p.metafields.filter(m => m.key === 'stock_per_location_1').map(m => [m.ownerId, m.value]));
  // Up to date: no change.
  assert.equal(plan.planSync({ desired: [plan.desiredFromRow(csvRow())], current: [current()], locations: LOCS }).changes.length, 0);
  // Empty metafield while Gentbrugge has stock: filled in (the case of the missing "Nu in Gent").
  let p = plan.planSync({ desired: [plan.desiredFromRow(csvRow())], current: [current({ metafields: { 'custom.refurbished_product': 'true', 'magento.tax_bebat': '0' } })], locations: LOCS });
  assert.deepEqual(stores(p), [['gid://shopify/Product/1', '["Gentbrugge"]']]);
  assert.deepEqual(plain(p.changes.map(c => [c.sku, c.scope, c.field, c.oldValue, c.newValue])), [['SKU1', 'metafield', 'custom.stock_per_location_1', null, '["Gentbrugge"]']]);
  // Order is always Gentbrugge, Antwerpen; an outdated "Oudenaarde" is dropped.
  p = plan.planSync({ desired: [plan.desiredFromRow(csvRow({ 'Inventory Available: Microforce Antwerpen': '1', 'Inventory Available: Microforce Oudenaarde': '4' }))], current: [current({ inventory: { 'Microforce Gentbrugge': 2, 'Microforce Antwerpen': 0, 'Microforce Oudenaarde': 0 }, metafields: { 'custom.stock_per_location_1': '["Antwerpen","Oudenaarde"]' } })], locations: { ...LOCS, 'Microforce Oudenaarde': 'gid://shopify/Location/3' } });
  assert.deepEqual(stores(p), [['gid://shopify/Product/1', '["Gentbrugge","Antwerpen"]']]);
  // Not stocked at Antwerpen in Shopify: the ERP quantity is not written there, so it does not count.
  p = plan.planSync({ desired: [plan.desiredFromRow(csvRow({ 'Inventory Available: Microforce Gentbrugge': '0', 'Inventory Available: Microforce Antwerpen': '5' }))], current: [current({ inventory: { 'Microforce Gentbrugge': 2 } })], locations: LOCS });
  assert.deepEqual(stores(p), []);
  assert.deepEqual(plain(p.metafieldDeletes), [{ ownerId: 'gid://shopify/Product/1', namespace: 'custom', key: 'stock_per_location_1' }]);
});

test('the store list counts every variant of a product and leaves Shopify-only products alone', async () => {
  const { plan } = await loadModules();
  const empty = { 'custom.refurbished_product': 'true', 'magento.tax_bebat': '0' };
  const p = plain(plan.planSync({
    desired: [plan.desiredFromRow(csvRow({ 'Inventory Available: Microforce Gentbrugge': '0' }))],
    current: [
      current({ metafields: empty }),
      // Second variant of the same product, not in the ERP: its Antwerpen stock counts.
      current({ sku: 'NOT-IN-ERP', variantId: 'gid://shopify/ProductVariant/12', inventoryItemId: 'gid://shopify/InventoryItem/112', inventory: { 'Microforce Gentbrugge': 0, 'Microforce Antwerpen': 1 }, metafields: empty }),
      // Other product without an ERP SKU: untouched.
      current({ sku: 'ONLY-SHOP', productId: 'gid://shopify/Product/2', variantId: 'gid://shopify/ProductVariant/21', inventoryItemId: 'gid://shopify/InventoryItem/211', metafields: empty }),
    ],
    locations: LOCS,
  }));
  assert.deepEqual(p.metafields.filter(m => m.key === 'stock_per_location_1').map(m => [m.ownerId, m.value]), [['gid://shopify/Product/1', '["Antwerpen"]']]);
  assert.deepEqual(p.metafieldDeletes, []);
});

test('at most MAX_STORE_UPDATES_PER_RUN store lists are written per run; the rest waits', async () => {
  const { plan } = await loadModules();
  const empty = { 'custom.refurbished_product': 'true', 'magento.tax_bebat': '0' };
  const n = plan.MAX_STORE_UPDATES_PER_RUN + 5;
  const cur = Array.from({ length: n }, (_, i) => current({ sku: 'S' + i, productId: 'gid://shopify/Product/' + (100 + i), variantId: 'gid://shopify/ProductVariant/' + (1000 + i), inventoryItemId: 'gid://shopify/InventoryItem/' + (5000 + i), metafields: empty }));
  const p = plan.planSync({ desired: cur.map(c => plan.desiredFromRow(csvRow({ 'Variant SKU [ID]': c.sku }))), current: cur, locations: LOCS });
  assert.equal(p.metafields.filter(m => m.key === 'stock_per_location_1').length, plan.MAX_STORE_UPDATES_PER_RUN);
  assert.equal(p.counts.storesDeferred, 5);
  assert.equal(plan.planSync({ desired: cur.map(c => plan.desiredFromRow(csvRow({ 'Variant SKU [ID]': c.sku }))), current: cur, locations: LOCS, maxStoreUpdates: 2 }).counts.storesDeferred, n - 2);
  // The change budget wins when it is lower: 1 price change is planned first, so a budget of 10 leaves room for 9.
  const budget = plan.planSync({ desired: cur.map((c, i) => plan.desiredFromRow(csvRow({ 'Variant SKU [ID]': c.sku, ...(i === 0 ? { 'Variant Price': '1,00' } : {}) }))), current: cur, locations: LOCS, storeChangeBudget: 10 });
  assert.equal(budget.metafields.filter(m => m.key === 'stock_per_location_1').length, 9);
  assert.equal(budget.changes.length, 10);
  assert.equal(budget.counts.storesDeferred, n - 9);
});

test('a low max_changes never makes the store catch-up trip the emergency brake', async () => {
  const empty = { 'custom.refurbished_product': 'true', 'magento.tax_bebat': '0' };
  const cur = Array.from({ length: 30 }, (_, i) => current({ sku: 'S' + i, productId: 'gid://shopify/Product/' + (100 + i), variantId: 'gid://shopify/ProductVariant/' + (1000 + i), inventoryItemId: 'gid://shopify/InventoryItem/' + (5000 + i), metafields: empty }));
  const { db } = fakeDb({ mode: 'live', maxChanges: 20, rows: cur.map(c => csvRow({ 'Variant SKU [ID]': c.sku })) });
  const { sync } = await loadModules(db);
  const fake = fakeClient(cur);
  const result = plain(await sync.runShopifySync({ trigger: 'cron', actor: 'cron' }, { client: fake.client }));
  assert.equal(result.status, 'succeeded');
  assert.equal(result.counts.changes, 20);
  assert.equal(result.counts.storesDeferred, 10);
});

test('live mode removes the store list of a product that is in no store any more', async () => {
  const { db } = fakeDb({ mode: 'live', rows: [csvRow({ 'Inventory Available: Microforce Gentbrugge': '0' })] });
  const { sync } = await loadModules(db);
  const fake = fakeClient([current()]);
  const result = plain(await sync.runShopifySync({ trigger: 'cron', actor: 'cron' }, { client: fake.client }));
  assert.equal(result.status, 'succeeded');
  assert.deepEqual(fake.mutations.map(m => m[0]), ['SyncInventory', 'CollectionMetafieldsDelete']);
  assert.deepEqual(fake.mutations[1][1], { metafields: [{ ownerId: 'gid://shopify/Product/1', namespace: 'custom', key: 'stock_per_location_1' }] });
});

test('the bulk export reads the store list', async () => {
  const { state } = await loadModules();
  assert.match(state.BULK_VARIANTS_QUERY, /mf_custom_stock_per_location_1: metafield\(namespace: "custom", key: "stock_per_location_1"\)/);
  const { variants } = state.parseBulkVariants(JSON.stringify({ id: 'gid://shopify/ProductVariant/11', sku: 'SKU1', price: '1.00', compareAtPrice: null, taxable: true, inventoryItem: { id: 'gid://shopify/InventoryItem/111' }, product: { id: 'gid://shopify/Product/1', title: 'T', vendor: 'V', productType: 'X', status: 'ACTIVE', mf_custom_stock_per_location_1: { value: '["Gentbrugge"]' } } }));
  assert.equal(variants[0].metafields['custom.stock_per_location_1'], '["Gentbrugge"]');
});

test('the store list uses the stock after every planned write, also stock zeroed for SKUs that left the ERP', async () => {
  const { plan } = await loadModules();
  const empty = { 'custom.refurbished_product': 'true', 'magento.tax_bebat': '0' };
  const cur = [
    current({ inventory: { 'Microforce Gentbrugge': 0, 'Microforce Antwerpen': 0 }, metafields: { ...empty, 'custom.stock_per_location_1': '["Antwerpen"]' } }),
    // Second variant of the same product that left the ERP; its Antwerpen stock is zeroed later in the run.
    current({ sku: 'GONE', variantId: 'gid://shopify/ProductVariant/12', inventoryItemId: 'gid://shopify/InventoryItem/112', inventory: { 'Microforce Gentbrugge': 0, 'Microforce Antwerpen': 2 }, metafields: { ...empty, 'custom.stock_per_location_1': '["Antwerpen"]' } }),
  ];
  const p = plan.planSync({ desired: [plan.desiredFromRow(csvRow({ 'Inventory Available: Microforce Gentbrugge': '0' }))], current: cur, locations: LOCS, deferStores: true });
  assert.equal(p.metafields.length + p.metafieldDeletes.length, 0);
  p.inventory.push({ inventoryItemId: 'gid://shopify/InventoryItem/112', locationId: LOCS['Microforce Antwerpen'], quantity: 0 });
  plan.addStoreLists(p, { current: cur, erpSkus: new Set(['SKU1']), locations: LOCS });
  assert.deepEqual(plain(p.metafieldDeletes), [{ ownerId: 'gid://shopify/Product/1', namespace: 'custom', key: 'stock_per_location_1' }]);
});

test('with max_changes 1 a store list is still repaired when nothing else changes', async () => {
  const { db } = fakeDb({ mode: 'live', maxChanges: 1 });
  const { sync } = await loadModules(db);
  const fake = fakeClient([current({ metafields: { 'custom.refurbished_product': 'true', 'magento.tax_bebat': '0' } })]);
  const result = plain(await sync.runShopifySync({ trigger: 'cron', actor: 'cron' }, { client: fake.client }));
  assert.equal(result.status, 'succeeded');
  assert.deepEqual(fake.mutations.map(m => m[0]), ['SyncMetafields']);
});

test('MacBook battery choice: refurbished MacBooks get the tag, new ones ("Nieuw in Box") and accessories do not', async () => {
  const { plan } = await loadModules();
  const w = plan.wantsBatteryChoice;
  assert.equal(w('MacBook Air 13" L20 M1 8GB 256SSD SG Refurbished 4*', '4* Zeer Goed'), true);
  assert.equal(w('MacBook Pro 14" L23 M3 8GB 1TB SSD SG Refurbished 5*', '5* Als Nieuw'), true);
  assert.equal(w('MacBook Air 13" L22 M2 8GB 256SSD Space Grey Refurb 4* M', '4* Zeer Goed'), true);
  assert.equal(w('MacBook Pro 14" E23 M2-Pro 16GB 1TB SSD SG (Nieuw in Box)', 'Nieuw'), false);
  assert.equal(w('MacBook Air 15" E24 M3 16GB 256SSD (Nieuw in box)', '5* Nieuw'), false);
  assert.equal(w('MacBook Air 13" L20 M1-8 8GB 250SSD SL Nieuw Qwerty', null), false);
  assert.equal(w('MacBook Air 13" L20 M1 8GB 256SSD Refurbished 5*', null), true);
  assert.equal(w('Sleeve for MacBook Air/Pro 13" - Black', null), false);
  assert.equal(w('iPhone 13 128GB Refurbished 4*', '4* Zeer Goed'), false);
});

test('battery-choice tags are added and removed only where needed, never on archived products, within the budget', async () => {
  const { plan } = await loadModules();
  const mac = (id, title, cond, tags = [], status = 'ACTIVE') => current({ sku: 'S' + id, productId: 'gid://shopify/Product/' + id, title, status, tags, metafields: { 'magento.conditie': cond } });
  const cur = [
    mac(1, 'MacBook Air 13" M1 Refurbished 4*', '4* Zeer Goed'),
    mac(2, 'MacBook Pro 14" M2 Pro (Nieuw in Box)', 'Nieuw', ['cat_MacBook', 'mf_batterij']),
    mac(3, 'MacBook Pro 16" M1 Pro Refurbished 5*', '5* Als Nieuw', ['mf_batterij']),
    mac(4, 'MacBook Air 13" M2 Refurbished 3*', '3* Behoorlijk', [], 'ARCHIVED'),
    current(),
  ];
  const p = plan.planSync({ desired: [], current: cur, locations: LOCS });
  plan.addBatteryTags(p, { current: cur });
  assert.deepEqual(plain(p.tagsAdd), [{ id: 'gid://shopify/Product/1', tags: ['mf_batterij'] }]);
  assert.deepEqual(plain(p.tagsRemove), [{ id: 'gid://shopify/Product/2', tags: ['mf_batterij'] }]);
  assert.equal(p.changes.filter(c => c.field === 'tags').length, 2);
  const q = plan.planSync({ desired: [], current: cur, locations: LOCS });
  plan.addBatteryTags(q, { current: cur, maxTagUpdates: 1 });
  assert.equal(q.tagsAdd.length + q.tagsRemove.length, 1);
  assert.equal(q.counts.tagsDeferred, 1);
});

// ---------- stock: on hand instead of available, and online sales the ERP has not booked yet ----------

test('the ERP stock is written as on hand, so units of open orders are never put back on sale', async () => {
  // Gentbrugge: 1 on hand, 1 committed to an open online order, 0 available. The ERP still says 1.
  const { db } = fakeDb({ mode: 'live', rows: [csvRow({ 'Inventory Available: Microforce Gentbrugge': '1', 'Inventory Available: Microforce Antwerpen': '1' })] });
  const { sync } = await loadModules(db);
  const fake = fakeClient([current({ inventory: { 'Microforce Gentbrugge': 0, 'Microforce Antwerpen': 0 }, onHand: { 'Microforce Gentbrugge': 1, 'Microforce Antwerpen': 0 } })]);
  const result = plain(await sync.runShopifySync({ trigger: 'cron', actor: 'cron' }, { client: fake.client }));
  assert.equal(result.status, 'succeeded');
  const inv = fake.mutations.filter(m => m[0] === 'SyncInventory').flatMap(m => m[1].input.quantities.map(q => [q.locationId, q.quantity, m[1].input.name]));
  // Gentbrugge is already right (on hand 1): no write. Antwerpen gets its unit, written as on hand.
  assert.deepEqual(inv, [['gid://shopify/Location/2', 1, 'on_hand']]);
});

const fulfilledOrder = (lines, at = new Date(Date.now() - 3_600_000).toISOString(), location = 'Microforce Gentbrugge') => ({ fulfillments: [{ status: 'SUCCESS', createdAt: at, location: { name: location }, fulfillmentLineItems: { nodes: lines.map(([id, sku, quantity]) => ({ id, quantity, lineItem: { sku } })) } }] });

test('a shipped online sale is already in the ERP: the ERP stock is followed and an old pending state is cleared', async () => {
  // Order 22676 (17/12): invoiced in the ERP (2 -> 1) before it was fulfilled, Shopify then went to 0. The ERP says 1.
  const { db } = fakeDb({ mode: 'live', rows: [csvRow({ 'Inventory Available: Microforce Gentbrugge': '1' })] });
  const { sync } = await loadModules(db);
  const old = JSON.stringify({ 'Microforce Gentbrugge': { e: 1, open: [{ id: 'gid://shopify/FulfillmentLineItem/1', q: 1, at: new Date().toISOString() }], done: [] } });
  const fake = fakeClient([current({ inventory: { 'Microforce Gentbrugge': 0, 'Microforce Antwerpen': 0 }, pending: old, metafields: { 'custom.refurbished_product': 'true', 'magento.tax_bebat': '0' } })], { orders: [fulfilledOrder([['gid://shopify/FulfillmentLineItem/1', 'SKU1', 1]])] });
  const result = plain(await sync.runShopifySync({ trigger: 'cron', actor: 'cron' }, { client: fake.client }));
  assert.equal(result.status, 'succeeded');
  assert.equal(result.counts.onlinePendingCleared, 1);
  assert.ok(fake.mutations.some(m => m[0] === 'SyncInventory'), 'the stock goes to the ERP value');
  assert.ok(!fake.mutations.some(m => m[0] === 'SyncMetafields' && m[1].metafields.some(x => x.namespace === 'microforce_sync')), 'no new pending state');
  const del = fake.mutations.find(m => m[1]?.metafields?.some?.(x => x.namespace === 'microforce_sync' && !('value' in x)));
  assert.ok(del, 'old state deleted');
});

test('pending sales: booked by a drop of the ERP stock, new stock goes online right away, expired after 7 days', async () => {
  const { pending: p } = await loadModules();
  const now = Date.parse('2026-11-24T20:00:00Z');
  const L = 'Microforce Gentbrugge';
  const line = (id, qty, at = '2026-11-24T18:00:00Z') => ({ id, sku: 'A', location: L, qty, at });
  const run = (onHand, erp, fulfilled, pendingState, t = now) => plain(p.computePending({ variants: [{ variantId: 'V', sku: 'A', onHand: { [L]: onHand }, pending: pendingState }], erp: new Map([['A', { [L]: erp }]]), fulfilled, now: t }));
  // Accessory with 9 in stock: 1 shipped (Shopify 8), ERP not booked yet (9) -> 8 on hand, 1 pending.
  let r = run(8, 9, [line('f1', 1)], null);
  assert.deepEqual(r.targets, {}.constructor === Object ? r.targets : r.targets); // Map serialises to {}
  const target = st => JSON.parse(st)[L];
  let state = r.writes[0].value;
  assert.equal(r.pendingUnits, 1);
  assert.equal(target(state).open[0].q, 1);
  // 5 delivered, sale still not booked: ERP 14 -> 13 online.
  r = run(8, 14, [line('f1', 1)], state);
  assert.equal(r.pendingUnits, 1);
  assert.equal(r.pendingSkus[0].qty, 1);
  state = r.writes.length ? r.writes[0].value : state;
  // Sale booked in the ERP: 13 -> nothing pending any more, the line is remembered as done.
  r = run(13, 13, [line('f1', 1)], state);
  assert.equal(r.pendingUnits, 0);
  assert.equal(target(r.writes[0].value).open.length, 0);
  assert.deepEqual(target(r.writes[0].value).done.map(d => d.id), ['f1']);
  // A sale the ERP already booked before the run saw it never counts: ERP 0, Shopify 0.
  r = run(0, 0, [line('f2', 1)], null);
  assert.equal(r.pendingUnits, 0);
  // Never booked: dropped and reported after 7 days.
  r = run(0, 1, [line('f3', 1, '2026-11-24T19:00:00Z')], null);
  assert.equal(r.pendingUnits, 1);
  r = run(0, 1, [], r.writes[0].value, now + 8 * 86_400_000);
  assert.equal(r.pendingUnits, 0);
  assert.equal(r.expired.length, 1);
  assert.equal(r.expired[0].qty, 1);
});

test('pending sales: the target is the ERP stock minus what is pending, per location', async () => {
  const { pending: p } = await loadModules();
  const now = Date.parse('2026-11-24T20:00:00Z');
  const r = p.computePending({ variants: [{ variantId: 'V', sku: 'A', onHand: { G: 0, A: 2 }, pending: null }], erp: new Map([['A', { G: 1, A: 2 }]]), fulfilled: [{ id: 'f', sku: 'A', location: 'G', qty: 1, at: '2026-11-24T19:00:00Z' }], now });
  assert.deepEqual(plain(Object.fromEntries(r.targets)), { A: { G: 0 } });
});

test('an ERP draft that only Shopify still holds becomes UNLISTED in the same run, never a 404', async () => {
  const refurb = 'HP ZBook Fury 16 G9 I7 16GB 512SSD 16" Refurbished 4*';
  const row = csvRow({ Title: refurb, Status: 'Draft', 'Inventory Available: Microforce Gentbrugge': '1', 'Inventory Available: Microforce Antwerpen': '0' });
  // ERP: draft, 1 in stock, sold online (1 committed). Shopify: 2 on hand, 1 available (the old sync raised it).
  const cur = current({ title: refurb, inventory: { 'Microforce Gentbrugge': 1, 'Microforce Antwerpen': 0 }, onHand: { 'Microforce Gentbrugge': 2, 'Microforce Antwerpen': 0 } });
  for (const failInventory of [false, true]) {
    const { db } = fakeDb({ mode: 'live', rows: [row] });
    const { sync } = await loadModules(db);
    const fake = fakeClient([cur], { failInventory });
    await sync.runShopifySync({ trigger: 'cron', actor: 'cron' }, { client: fake.client });
    const order = fake.mutations.map(m => m[0] === 'SyncProduct' ? 'status:' + m[1].product.status : m[0]).filter(x => x === 'SyncInventory' || x.startsWith('status:'));
    // Stock first, then the status: UNLISTED when the stock is written, DRAFT (not for sale) when it failed.
    assert.deepEqual(order, ['SyncInventory', failInventory ? 'status:DRAFT' : 'status:UNLISTED']);
  }
});

test('a new draft gets its SEO title and meta description at creation, with the TinySEO skip tag, logged as a catalogue fix', async () => {
  const { db, log } = fakeDb({ mode: 'live', createDrafts: true, rows: [csvRow(), csvRow({ 'Variant SKU [ID]': 'SKU1NEW', Title: 'iPhone 13 128GB Blue Refurbished 4*' })] });
  const { sync } = await loadModules(db);
  const fake = fakeClient([current({ title: 'iPhone 13 128GB Blue Refurbished 5*' })]);
  const result = plain(await sync.runShopifySync({ trigger: 'cron', actor: 'cron' }, { client: fake.client }));
  const input = plain(fake.mutations.find(m => m[0] === 'CreateDraftProduct')[1].input);
  assert.ok(input.seo.title.startsWith('Refurbished iPhone 13 128GB Blue'));
  assert.ok(input.seo.title.length <= 60 && input.seo.description.length <= 155);
  assert.match(input.seo.description, /^Op zoek naar een refurbished iPhone 13 128GB Blue/);
  assert.ok(input.tags.includes('tinyimg_metadata_skip'));
  const fix = plain(log.find(l => l.table === 'shopify_catalog_fixes' && l.op === 'insert').row);
  assert.equal(fix.kind, 'seo');
  assert.equal(fix.product_id, 'gid://shopify/Product/999');
  assert.deepEqual(fix.new_value, { title: input.seo.title, description: input.seo.description, generated: { title: true, description: true } });
  assert.equal(result.counts.newSeo, 1);
});

test('the first of a Mac model takes the housing fields of another chip variant and the processor family from the title', async () => {
  const e = await loadEnrich();
  assert.equal(e.chassisOf('MacBook Pro 14" L24 M4 Max 36GB 1TB SSD SB Refurbished 5* M'), e.chassisOf('MacBook Pro 14" L24 M4 Pro 24GB 512SSD SB Refurbished 5* M'));
  assert.notEqual(e.chassisOf('MacBook Pro 14" L24 M4 Max 36GB 1TB SSD SB Refurbished 5* M'), e.chassisOf('MacBook Pro 16" L24 M4 Max 36GB 1TB SSD SB Refurbished 5* M'));
  assert.equal(e.chassisOf('iPhone 15 Pro Max 256GB Black Refurbished 5*'), '');
  assert.equal(e.macChipFamily('MacBook Pro 14" L24 M4 Max 36GB 1TB SSD SB Refurbished 5* M'), 'Apple M4 Max');
  assert.equal(e.macChipFamily('Mac Mini M2 Pro 16GB 512SSD Refurbished 4*'), 'Apple M2 Pro');
  assert.equal(e.macChipFamily('iPhone 15 Pro 128GB Black Refurbished 5*'), null);
  const result = plain(e.enrichMetafields('MacBook Pro 14" L24 M4 Max 36GB 1TB SSD SB Refurbished 5* M', [{
    sku: 'PRO', title: 'MacBook Pro 14" L24 M4 Pro 24GB 512SSD SB Refurbished 5* M', lead: 3,
    metafields: [mf('magento.modeljaar', 'Late 2024'), mf('magento.modelmacbook', 'MacBook Pro 14"'), mf('magento.usbc', '3'), mf('magento.processor_family', 'Apple M4 Pro'), mf('magento.garantie', '24 maanden')],
  }]));
  const got = Object.fromEntries(result.metafields.map(m => [`${m.namespace}.${m.key}`, m.value]));
  assert.equal(got['magento.modeljaar'], 'Late 2024');
  assert.equal(got['magento.modelmacbook'], 'MacBook Pro 14"');
  assert.equal(got['magento.garantie'], '24 maanden');
  assert.equal(got['magento.processor_family'], 'Apple M4 Max');
  assert.equal(got['magento.usbc'], undefined);
  assert.equal(result.sources['magento.modeljaar'], 'PRO');
});

test('a refurbished device that keeps selling at 0 (CONTINUE) is set to DENY; DENY stays untouched', async () => {
  for (const [policy, expect] of [['CONTINUE', 'DENY'], ['DENY', undefined]]) {
    const { db } = fakeDb({ mode: 'live' });
    const { sync } = await loadModules(db);
    const fake = fakeClient([current({ inventoryPolicy: policy })]);
    await sync.runShopifySync({ trigger: 'cron', actor: 'cron' }, { client: fake.client, idempotencyKey: () => 'k1' });
    const variants = fake.mutations.filter(m => m[0] === 'SyncVariants').flatMap(m => plain(m[1].variants));
    assert.equal(variants.find(v => v.id === 'gid://shopify/ProductVariant/11')?.inventoryPolicy, expect);
  }
});


test('Galaxy S, Z and Note: "5G" in the title does not make another model; the A series keeps it', async () => {
  const e = await loadEnrich();
  assert.equal(e.modelOf('Samsung Galaxy S25 128GB Blueblack Refurbished 5* M'), e.modelOf('Samsung Galaxy S25 5G 128GB Navy Refurbished 5* M'));
  assert.equal(e.modelOf('Samsung Galaxy Z Flip6 5G 256GB Blue Refurbished 4*'), e.modelOf('Samsung Galaxy Z Flip6 256GB Mint Refurbished 4*'));
  assert.notEqual(e.modelOf('Samsung Galaxy A15 5G 128GB Black Refurbished 4*'), e.modelOf('Samsung Galaxy A15 128GB Black Refurbished 4*'));
  assert.notEqual(e.modelOf('Samsung Galaxy S25 Ultra 5G 256GB Titanium Gray Refurb 5* M'), e.modelOf('Samsung Galaxy S25 128GB Blueblack Refurbished 5* M'));
});

test('a corrected ERP title updates the properties and SEO texts derived from the old title', async () => {
  const { retitle: r } = await loadModules();
  assert.deepEqual(plain(r.changedSegment('Apple Watch Series 9 Alu 45mm Midnight GPS Refurb 4* M', 'Apple Watch Series 9 Alu 41mm Midnight GPS Refurb 4* M')), { from: '45mm', to: '41mm' });
  assert.equal(r.changedSegment('iPad Pro 13" 2024 Wifi', 'iPad Pro 7 13" 2024 256 GB Wifi')?.from ?? null, '13" 2024');
  assert.equal(r.replaceSegment('Refurbished iPad Air 8 11" 2026 M4 128GB Green – Zeer Goed', { from: 'Green', to: 'Blue' }), 'Refurbished iPad Air 8 11" 2026 M4 128GB Blue – Zeer Goed');
  // Already the new words: unchanged (no "Sage Green Green").
  assert.equal(r.replaceSegment('iPhone 17 512GB Sage Green', { from: 'Sage', to: 'Sage Green' }), 'iPhone 17 512GB Sage Green');
  // Whole words only: "45mm" never inside "145mm".
  assert.equal(r.replaceSegment('145mm en 45mm', { from: '45mm', to: '41mm' }), '145mm en 41mm');
  const seo = r.retitleSeo({ oldTitle: 'Apple Watch Series 9 Alu 45mm Midnight GPS Refurb 4* M', newTitle: 'Apple Watch Series 9 Alu 41mm Midnight GPS Refurb 4* M', refurbished: true, warranty: '12 maanden',
    seo: { title: 'Refurbished Apple Watch Series 9 Alu 45mm Midnight GPS', description: 'Op zoek naar een refurbished Apple Watch Series 9 Alu 45mm Midnight GPS Refurb?' } });
  assert.ok(seo && seo.title.includes('41mm') && !seo.title.includes('45mm') && seo.description.includes('41mm'));
  assert.equal(r.retitleSeo({ oldTitle: 'A 1', newTitle: 'A 1', refurbished: true, warranty: null, seo: { title: 'x', description: 'y' } }), null);

  const mf = (key, value) => ({ namespace: 'magento', key, type: 'single_line_text_field', value });
  const refs = [
    { sku: '216000040813', title: 'Apple Watch Series 9 Alu 45mm Starlight GPS Refurb 4* M', lead: 6, metafields: [mf('display_diagonal', '45mm'), mf('modelwatch', 'Series 9')] },
    { sku: '216000040900', title: 'Apple Watch Series 9 Alu 41mm Starlight GPS Refurb 4* M', lead: 6, metafields: [mf('display_diagonal', '41 mm'), mf('modelwatch', 'Series 9')] },
  ];
  const run = current => plain(r.retitleMetafields({ oldTitle: 'Apple Watch Series 9 Alu 45mm Midnight GPS Refurb 4* M', newTitle: 'Apple Watch Series 9 Alu 41mm Midnight GPS Refurb 4* M', current, refs, erpFields: new Set() }));
  const out = run([mf('display_diagonal', '45mm'), mf('modelwatch', 'Series 9')]);
  // The wrong size is corrected; an empty field (here the condition) is filled.
  assert.deepEqual(out.map(o => [o.field.key, o.oldValue, o.field.value]), [['conditie', null, '4* Zeer Goed'], ['display_diagonal', '45mm', '41 mm']]);
  // A value changed by hand stays.
  assert.deepEqual(run([mf('display_diagonal', '44 mm (handmatig)'), mf('modelwatch', 'Series 9'), mf('conditie', '4* Zeer Goed')]), []);
});
