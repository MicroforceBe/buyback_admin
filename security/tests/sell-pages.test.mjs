import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const read = p => fs.readFileSync(new URL('../../' + p, import.meta.url), 'utf8');
async function load() {
  const context = vm.createContext({ Number, Object, Error, String, Array, RegExp, Math, JSON, Map });
  const code = ts.transpileModule(read('lib/shopify/sellPages.ts'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
  const m = new vm.SourceTextModule(code, { context });
  await m.link(async () => { throw new Error('unexpected import'); });
  await m.evaluate();
  return m.namespace;
}
const sp = await load();
const row = (category, model, cap, eur, extra = {}) => ({ category, model, variant: null, capacity_gb: cap, base_price_cents: eur * 100, image_url: null, active: true, ...extra });

test('only active models with a price, highest price as "tot", image from any row or the category', () => {
  const models = sp.collectModels([
    row('Apple Watch', 'Series 11', 64, 180), row('Apple Watch', 'Series 11', 64, 240, { image_url: 'https://x/s11.jpg' }),
    row('Apple Watch', 'Series 12', 64, 300, { active: false }), row('Apple Watch', 'SE 3', 64, 0),
    row('Apple Watch', 'Ultra 3', 64, 430)], { 'Apple Watch': 'https://x/cat.jpg' });
  const lists = sp.buildSellPageLists(models);
  assert.equal(lists.watch, 'x|Ultra 3|430|https://x/cat.jpg|Apple Watch Ultra 3\nx|Series 11|240|https://x/s11.jpg|Apple Watch Series 11');
});
test('iPhone lines keep the generation, storage and collection handle, newest generation has none', () => {
  const lists = sp.buildSellPageLists(sp.collectModels([
    row('iPhone', 'iPhone 17 Pro', 256, 900), row('iPhone', 'iPhone 17 Pro', 1000, 1100), row('iPhone', 'iPhone Air', 256, 545),
    row('iPhone', 'iPhone 17', 256, 600), row('iPhone', 'iPhone 18 Pro', 2048, 2160), row('iPhone', 'iPhone SE 3 2022', 128, 105)]));
  assert.equal(lists.iphone, ['17|iPhone 17|256 GB|600|refurbished-iphone-17', '17|iPhone 17 Pro|256 GB, 1 TB|1100|refurbished-iphone-17-pro',
    '17|iPhone Air|256 GB|545|refurbished-iphone-air', '18|iPhone 18 Pro|2 TB|2160|'].join('\n'));
});
test('MacBook groups, including the Neo, and display names for new models', () => {
  const lists = sp.buildSellPageLists(sp.collectModels([row('MacBook', 'MacBook Neo 13" 2026 A18 Pro', 256, 410), row('MacBook', 'MacBook Pro 14" 2026 M6', 1024, 1825)]));
  assert.equal(lists.macbook, 'neo13|MacBook Neo 13" 2026 A18 Pro|410|\npro14|MacBook Pro 14" 2026 M6|1825|');
  assert.equal(sp.displayName('iMac', 'iMac 24-inch 2026 M6'), 'iMac 24″ M6 (2026)');
  assert.equal(sp.displayName('iPad', 'iPad Pro 13" (8th Gen, 2025) M5'), 'iPad Pro 13″ M5 (2025)');
  assert.equal(sp.displayName('Samsung', 'Galaxy S27'), 'Samsung Galaxy S27');
});
test('writes only changed, non-empty lists, never in a dry run', async () => {
  const calls = [];
  const client = { graphql: async (q, v) => { calls.push(v); return q.includes('ShopId') ? { shop: { id: 'gid://shopify/Shop/1', mf: { nodes: [{ key: 'watch', value: 'same' }] } } } : { metafieldsSet: { userErrors: [] } }; } };
  let r = await sp.writeSellPages(client, { watch: 'same', ipad: 'new', imac: '' }, { dryRun: false });
  assert.deepEqual([...r.changed], ['ipad']);
  assert.equal(calls[1].metafields.length, 1);
  assert.equal(calls[1].metafields[0].key, 'ipad');
  calls.length = 0;
  r = await sp.writeSellPages(client, { ipad: 'other' }, { dryRun: true });
  assert.equal(calls.length, 1);
});
test('hourly cron behind CRON_SECRET', () => {
  assert.ok(JSON.parse(read('vercel.json')).crons.find(c => c.path === '/api/sell-pages'));
  assert.match(read('app/api/sell-pages/route.ts'), /bearerMatches\(request\.headers\.get\('authorization'\), process\.env\.CRON_SECRET\)/);
});
test('catalog changes refresh the sell pages in the background, after the response', () => {
  const actions = read('app/admin/catalog/actions.ts');
  assert.equal((actions.match(/refreshSellPagesInBackground\(\);/g) || []).length, 5);
  assert.match(read('lib/shopify/sellPagesRun.ts'), /after\(async \(\) =>/);
});
