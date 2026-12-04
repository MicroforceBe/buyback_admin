import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const plain = v => JSON.parse(JSON.stringify(v));
const read = p => fs.readFileSync(new URL('../../' + p, import.meta.url), 'utf8');

async function load(entry) {
  const context = vm.createContext({ console, Date, Number, Object, Error, String, Array, RegExp, Set, Map, Math, Promise, JSON, Intl, Infinity, encodeURIComponent, parseInt, URL });
  const modules = new Map();
  const internal = { '@/lib/shopify/soldOut': 'lib/shopify/soldOut.ts', '@/lib/shopify/erp': 'lib/shopify/erp.ts', './erp': 'lib/shopify/erp.ts' };
  async function ld(path) {
    if (modules.has(path)) return modules.get(path);
    const code = ts.transpileModule(read(path), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
    const m = new vm.SourceTextModule(code, { context, identifier: path });
    modules.set(path, m);
    await m.link(async spec => {
      if (internal[spec]) return ld(internal[spec]);
      assert.equal(spec, 'server-only', 'unexpected import ' + spec);
      return new vm.SyntheticModule([], function () {}, { context });
    });
    if (m.status === 'linked') await m.evaluate();
    return m;
  }
  return (await ld(entry)).namespace;
}
const core = () => load('lib/stockRequests/core.ts');
const erp = (over = {}) => ({ storage: '128 GB', condition: '5* Als Nieuw', ...over });
const mac = (chip, ram, ssd, condition = '5* Als Nieuw') => ({ model: 'Apple ' + chip + ' 8x CPU, 10x GPU', family: 'Apple ' + chip.split(' ')[0], ram: ram + ' GB', ssd, condition });

test('configuratie komt uit de ERP-velden, nooit uit de handle', async () => {
  const e = await load('lib/shopify/erp.ts');
  assert.equal(e.erpConfig('mac', { model: 'Apple M2 Pro 12x CPU, 19x GPU', family: 'Apple M2', ram: '16 GB', ssd: '512 GB' }), 'M2 Pro/16GB/512GB', 'Pro uit het processormodel, ook als de familie het niet zegt');
  assert.equal(e.erpConfig('mac', { model: 'Apple M1 Max 10x CPU, 32x GPU', ram: '32 GB', ssd: '1 TB' }), 'M1 Max/32GB/1TB');
  assert.equal(e.erpConfig('mac', { family: 'Apple M1', ram: '8 GB', ssd: '256 GB' }), 'M1/8GB/256GB');
  assert.equal(e.erpConfig('mac', { family: 'Intel Core i5', ram: '8 GB', ssd: '256 GB' }), '', 'Intel heeft geen M-chip');
  assert.equal(e.erpConfig('mac', { family: 'Apple M1', ram: '8 GB' }), '', 'opslag ontbreekt');
  assert.equal(e.erpConfig('iphone', { storage: '64 GB' }), '64GB');
  assert.equal(e.erpConfig('iphone', { storage: '1 TB' }), '1TB');
  assert.equal(e.erpConfig('ipad', { storage: '512 GB', net: 'Wifi + 5G' }), '512GB Cellular');
  assert.equal(e.erpConfig('ipad', { storage: '256 GB', net: 'Wifi' }), '256GB Wi-Fi');
  assert.equal(e.erpConfig('ipad', { storage: '128 GB', net: 'Wifi + 4G' }), '128GB Cellular');
  assert.equal(e.erpConfig('ipad', { storage: '256 GB' }), '', 'iPad zonder connectie');
  assert.equal(e.erpGrade('3* Goed'), 3);
  assert.equal(e.erpGrade('4* Zeer Goed'), 4);
  assert.equal(e.erpGrade('5* Als Nieuw'), 5);
  assert.equal(e.erpGrade('Nieuw'), 6);
  assert.equal(e.erpGrade(''), 0);
  assert.equal(e.erpSize('500 GB'), '500GB');
  const { deviceConfig, collectionKind } = await core();
  assert.equal(collectionKind('refurbished-macbook-air-13-m2'), 'mac');
  assert.equal(collectionKind('refurbished-imac-24-m4'), 'mac');
  assert.equal(collectionKind('refurbished-mac-mini-m4'), 'mac');
  assert.equal(collectionKind('refurbished-imac'), '');
  assert.equal(collectionKind('microforce-mac-mini'), '');
  assert.equal(collectionKind('samsung-s24'), 'iphone');
  assert.equal(collectionKind('ipad-pro-2021-129'), 'ipad');
  assert.equal(deviceConfig('ipad', undefined), '');
  // De core-module bevat geen ontleding van product-handles meer.
  const src = read('lib/stockRequests/core.ts') + read('lib/shopify/soldOut.ts');
  assert.doesNotMatch(src, /macConfig|iphoneConfig|ipadConfig|parseHandle/);
});

test('parseRequest accepts a valid request and rejects bad input', async () => {
  const { parseRequest } = await core();
  const ok = { name: ' Jan  Peeters ', email: 'Jan@Example.BE ', language: 'fr', collection: 'refurbished-macbook-air-13-m2', configs: ['M2/16GB/1TB', 'M2/16GB/1TB', 'M2/8GB/256GB'], grades: [5, 4, 4], consent: true, website: '' };
  assert.deepEqual(plain(parseRequest(ok)), { ok: true, value: { name: 'Jan Peeters', email: 'jan@example.be', language: 'fr', collection: 'refurbished-macbook-air-13-m2', keys: ['M2/16GB/1TB', 'M2/8GB/256GB'], grades: [4, 5], colours: [], consentVersion: 'v1' } });
  assert.equal(parseRequest({ ...ok, consentVersion: 'nl-2026-11-12' }).value.consentVersion, 'nl-2026-11-12');
  assert.equal(parseRequest({ ...ok, consentVersion: '<x>' }).value.consentVersion, 'v1');
  assert.deepEqual(plain(parseRequest({ ...ok, grades: undefined }).value.grades), [3, 4, 5]);
  assert.equal(parseRequest({ ...ok, consent: false }).error, 'consent');
  assert.equal(parseRequest({ ...ok, website: 'http://spam' }).error, 'spam');
  for (const bad of [{ email: 'nope' }, { name: '<b>' }, { name: 'Bezoek www.x' }, { name: '' }, { collection: 'iphone-13' }, { configs: [] }, { configs: ['<script>'] }, { grades: [2] }, { grades: [] }, { grades: 'x' }, { configs: Array.from({ length: 13 }, (_, i) => `M2/8GB/${i + 1}GB`) }]) {
    assert.equal(parseRequest({ ...ok, ...bad }).error, 'invalid', JSON.stringify(bad));
  }
  assert.equal(parseRequest(null).error, 'invalid');
  assert.equal(parseRequest({ ...ok, language: 'de' }).value.language, 'nl');
});

test('matchRequests picks the cheapest active device in stock in one of the chosen grades', async () => {
  const { matchRequests, groupByEmail } = await core();
  const req = (id, over = {}) => ({ id, name: 'Jan', email: 'jan@example.be', language: 'nl', collection_handle: 'refurbished-macbook-air-13-m2', config_key: 'M2/16GB/1TB', config_label: 'x', grades: [3, 4, 5], token: 't', ...over });
  // De handles zeggen bewust iets anders (fout): alleen de ERP-velden tellen.
  const products = new Map([['refurbished-macbook-air-13-m2', [
    { handle: 'p1-8gb-256ssd-refurbished-3', status: 'ACTIVE', totalInventory: 1, price: 1199, erp: mac('M2', 16, '1 TB', '5* Als Nieuw') },
    { handle: 'p2-refurbished-5', status: 'ACTIVE', totalInventory: 2, price: 999, erp: mac('M2', 16, '1 TB', '3* Goed') },
    { handle: 'p3', status: 'UNLISTED', totalInventory: 0, price: 1099, erp: mac('M2', 16, '1 TB', '4* Zeer Goed') },
    { handle: 'p4', status: 'ACTIVE', totalInventory: 0, price: 1050, erp: mac('M2', 16, '1 TB', '4* Zeer Goed') },
    { handle: 'p5-16gb-1tb', status: 'ACTIVE', totalInventory: 1, price: 799, erp: mac('M2', 8, '256 GB', '5* Als Nieuw') },
  ]]]);
  const m = matchRequests([req('a'), req('b', { grades: [4, 5] }), req('c', { config_key: 'M2/24GB/2TB' }), req('d', { collection_handle: 'refurbished-macbook-air-15-m2' }), req('e', { email: 'piet@example.be', config_key: 'M2/8GB/256GB', grades: [5] }), req('f', { grades: [4] })], products);
  assert.deepEqual(plain(m.map(x => [x.request.id, x.product.handle, x.product.grade])), [
    ['a', 'p2-refurbished-5', 3],
    ['b', 'p1-8gb-256ssd-refurbished-3', 5],
    ['e', 'p5-16gb-1tb', 5],
  ]);
  assert.deepEqual([...groupByEmail(m).entries()].map(([k, v]) => [k, v.length]), [['jan@example.be', 2], ['piet@example.be', 1]]);
});

test('mails are localised, escape customer input and carry the unsubscribe link', async () => {
  const { confirmationMail, availableMail, unsubscribeUrl, adminBaseUrl, productUrl } = await core();
  const link = unsubscribeUrl(adminBaseUrl({}), '11111111-1111-4111-8111-111111111111', 'fr');
  assert.equal(link, 'https://buyback-admin.vercel.app/api/public/aanvraag/uitschrijven?t=11111111-1111-4111-8111-111111111111&l=fr');
  assert.equal(adminBaseUrl({ VERCEL_PROJECT_PRODUCTION_URL: 'admin.microforce.be' }), 'https://admin.microforce.be');
  assert.equal(adminBaseUrl({ VERCEL_PROJECT_PRODUCTION_URL: 'evil.com/x?' }), 'https://buyback-admin.vercel.app');
  assert.equal(adminBaseUrl({ VERCEL_ENV: 'preview', VERCEL_BRANCH_URL: 'x-git-y.vercel.app', VERCEL_PROJECT_PRODUCTION_URL: 'p.vercel.app' }), 'https://x-git-y.vercel.app');
  assert.equal(adminBaseUrl({ VERCEL_ENV: 'production', VERCEL_BRANCH_URL: 'x-git-y.vercel.app', VERCEL_PROJECT_PRODUCTION_URL: 'p.vercel.app' }), 'https://p.vercel.app');
  const c = confirmationMail('fr', 'Jan <b>', ['M2/16GB/1TB'], [4, 5], link);
  assert.match(c.subject, /Merci pour votre demande/);
  assert.match(c.html, /microforce-logo/);
  assert.match(c.html, /https:\/\/buyback-admin\.vercel\.app\/mail\/micro-mike-zoek\.png/);
  assert.match(c.html, /Je pars déjà à la recherche pour vous/);
  assert.match(c.html, /Trustpilot/);
  assert.match(c.html, /M2 · 16 Go mémoire · 1 To stockage/);
  assert.match(c.text, /État : Très bon ou Comme neuf\./);
  assert.match(c.html, /&#9733;&#9733;&#9733;&#9733;<\/span><span[^>]*>&#9733;<\/span>&nbsp; <b>Très bon<\/b>/);
  assert.match(confirmationMail('nl', 'Jan', ['M2/16GB/1TB'], [3, 4, 5], link).text, /Elke staat is goed/);
  assert.ok(!c.html.includes('Jan <b>') && c.html.includes('Jan &lt;b&gt;'));
  assert.ok(c.html.includes(link.replace(/&/g, '&amp;')) && c.text.includes(link));
  const a = availableMail('en', 'Jan', [{ request: { config_key: 'M2/16GB/1TB' }, product: { handle: 'macbook-air-13-m2-16gb-1tbssd-sg-refurbished-5', grade: 5, price: 1199 } }], link);
  assert.match(a.html, /Like new/);
  assert.match(a.html, /I found something for you!/);
  assert.ok(a.html.includes(productUrl('macbook-air-13-m2-16gb-1tbssd-sg-refurbished-5', 'en')));
  assert.equal(productUrl('x', 'nl'), 'https://microforce.be/products/x');
  assert.match(a.html, /1,199\.00/);
});

test('demand summary counts open requests per configuration and grade', async () => {
  const { demandSummary, collectionName } = await core();
  const now = Date.parse('2026-11-12T12:00:00Z');
  const rows = [
    { collection_handle: 'refurbished-macbook-air-13-m2', config_key: 'M2/16GB/1TB', grades: [3, 4, 5], status: 'open', created_at: '2026-11-10T10:00:00Z', notified_at: null },
    { collection_handle: 'refurbished-macbook-air-13-m2', config_key: 'M2/16GB/1TB', grades: [5], status: 'open', created_at: '2026-11-01T10:00:00Z', notified_at: null },
    { collection_handle: 'refurbished-macbook-air-13-m2', config_key: 'M2/16GB/1TB', grades: [4], status: 'notified', created_at: '2026-11-01T10:00:00Z', notified_at: '2026-11-05T10:00:00Z' },
    { collection_handle: 'refurbished-macbook-air-13-m2', config_key: 'M2/8GB/256GB', grades: [3], status: 'notified', created_at: '2026-09-01T10:00:00Z', notified_at: '2026-09-02T10:00:00Z' },
    { collection_handle: 'refurbished-macbook-pro-14-m1-pro-max', config_key: 'M1 Pro/16GB/512GB', grades: [3], status: 'unsubscribed', created_at: '2026-11-01T10:00:00Z', notified_at: null },
  ];
  assert.deepEqual(plain(demandSummary(rows, now)), [
    { collection: 'refurbished-macbook-air-13-m2', config: 'M2/16GB/1TB', open: 2, byGrade: { 3: 1, 4: 1, 5: 2, 6: 0 }, oldest: '2026-11-01T10:00:00Z', notified30: 1 },
  ]);
  assert.equal(collectionName('refurbished-macbook-air-13-m2'), 'MacBook Air 13 M2');
});

test('unsubscribe page only unsubscribes on POST and the public routes stay narrow', async () => {
  const { unsubscribePage } = await core();
  const ask = unsubscribePage('nl', 'ask', '11111111-1111-4111-8111-111111111111');
  assert.match(ask, /<form method="post">/);
  assert.match(ask, /noindex/);
  const route = read('app/api/public/aanvraag/uitschrijven/route.ts');
  assert.ok(!/export async function GET[\s\S]*?\.update\(/.test(route.split('export async function POST')[0]), 'GET must not write');
  const post = read('app/api/public/aanvraag/route.ts');
  assert.match(post, /origins\(\)\.includes\(request\.headers\.get\('origin'\)/);
  assert.match(post, /configLabel\(key, 'nl'\)/, 'labels are built server side');
  assert.ok(!/console\.(error|log|info)\([^)]*(email|name)/.test(post), 'no personal data in logs');
  const sql = read('security/sql/shop-stock-requests.sql');
  assert.match(sql, /revoke all on public\.shop_stock_requests from public, anon, authenticated/);
  assert.match(sql, /enable row level security/);
  const cron = JSON.parse(read('vercel.json')).crons.find(c => c.path === '/api/stock-requests');
  assert.equal(cron?.schedule, '20 * * * *');
  assert.match(read('app/api/stock-requests/route.ts'), /bearerMatches\(request\.headers\.get\('authorization'\), process\.env\.CRON_SECRET\)/);
});

test('sender is always Microforce klantenservice', async () => {
  const { shopSender, confirmationMail } = await core();
  assert.equal(shopSender('klantenservice <klantenservice@microforce.be>'), 'Microforce klantenservice <klantenservice@microforce.be>');
  assert.equal(shopSender('info@microforce.be'), 'Microforce klantenservice <info@microforce.be>');
  assert.equal(shopSender(''), '');
  assert.equal(shopSender('geen adres'), '');
  const nl = confirmationMail('nl', 'Olivier', ['M2/16GB/512GB'], [3, 4, 5], 'https://x.vercel.app/api/public/aanvraag/uitschrijven?t=1&l=nl');
  assert.match(nl.html, /Bedankt voor jouw aanvraag/);
  assert.match(nl.html, /We gaan aan de slag om zo snel mogelijk het geschikte toestel voor jou te vinden\. Als jouw gewenst model bestelbaar is of terug op voorraad is, brengen we je op de hoogte\./);
  assert.match(nl.html, /Ik ga alvast op zoek voor jou\./);
  assert.match(nl.html, /https:\/\/x\.vercel\.app\/mail\/micro-mike-zoek\.png/);
});

test('confirmation shows the model name and a photo per configuration', async () => {
  const { confirmationMail, pickImages, modelName, mailImage } = await core();
  assert.equal(modelName('Refurbished MacBook Air 13" M2 (2022)'), 'MacBook Air 13" M2 (2022)');
  const img = pickImages(['M2/16GB/512GB', 'M2/24GB/1TB'], [
    { handle: 'a', image: 'https://cdn.shopify.com/a.jpg', erp: mac('M2', 8, '256 GB') },
    { handle: 'b', image: 'https://cdn.shopify.com/b.jpg?v=1', erp: mac('M2', 16, '512 GB') },
  ], 'mac');
  assert.deepEqual(plain(img), { 'M2/16GB/512GB': 'https://cdn.shopify.com/b.jpg?v=1', 'M2/24GB/1TB': 'https://cdn.shopify.com/a.jpg' });
  assert.equal(mailImage('https://evil.example/x.jpg'), null);
  const m = confirmationMail('nl', 'Olivier', [{ key: 'M2/16GB/512GB', model: 'MacBook Air 13" M2 (2022)', image: img['M2/16GB/512GB'] }], [3, 4, 5], 'https://x.vercel.app/u?t=1&l=nl');
  assert.match(m.html, /MacBook Air 13&quot; M2 \(2022\)/);
  assert.match(m.html, /https:\/\/cdn\.shopify\.com\/b\.jpg\?v=1&amp;width=240/);
  assert.match(m.html, /Gekozen uiterlijk/);
  assert.match(m.html, /<b>Behoorlijk<\/b>/);
  assert.match(m.html, /<b>Als nieuw<\/b>/);
});

test('header band names the wished main category', async () => {
  const { wishBand, confirmationMail } = await core();
  assert.equal(wishBand('refurbished-macbook-air-13-m2', 'nl'), 'Jouw gewenste MacBook');
  assert.equal(wishBand('refurbished-iphone-13', 'fr'), 'Votre iPhone souhaité');
  assert.equal(wishBand('refurbished-apple-watch-series-9', 'fr'), 'Votre Apple Watch souhaitée');
  assert.equal(wishBand('iets-anders', 'en'), 'Your desired device');
  assert.match(confirmationMail('nl', 'O', ['M2/8GB/256GB'], [3], 'https://x.app/u', 'refurbished-macbook-air-13-m2').html, />Jouw gewenste MacBook</);
});

test('names cannot carry links, digits or spam', async () => {
  const { validName, parseRequest } = await core();
  for (const ok of ['Olivier Bernaert', 'Zoë D\'Hondt', 'Jean-Luc', 'Ö. Çelik']) assert.ok(validName(ok), ok);
  for (const bad of ['Win €1000', 'www.spam', 'Jan http', 'jan.com', '<b>', 'a'.repeat(61), '123', 'Jan\nPiet', 'Klik spam.be']) assert.ok(!validName(bad), bad);
  assert.equal(parseRequest({ name: 'Bezoek spam.be', email: 'a@b.be', collection: 'refurbished-macbook-air-13-m2', configs: ['M2/8GB/256GB'], consent: true }).error, 'invalid');
  const route = read('app/api/public/aanvraag/route.ts');
  assert.ok(route.indexOf("claim_shop_stock_confirmation") < route.indexOf('sendShopMail('), 'mail limit checked before sending');
});

test('closed requests are erased after 60 days', () => {
  const run = read('lib/stockRequests/run.ts');
  assert.match(run, /from\('shop_stock_requests'\)\.delete\(\)\.in\('status', \['notified', 'unsubscribed', 'expired'\]\)\.lt\('updated_at', new Date\(Date\.now\(\) - 60 \* 86400_000\)/);
  assert.match(read('security/sql/shop-stock-requests.sql'), /consent_version text not null/);
});

test('iPhone: storage as configuration, requests on iPhone model pages, mails name the iPhone', async () => {
  const { deviceConfig, configLabel, parseRequest, matchRequests, availableMail, collectionName } = await core();
  assert.equal(deviceConfig('iphone', erp({ storage: '2 TB' })), '2TB');
  assert.equal(configLabel('128GB', 'nl'), '128 GB opslag');
  assert.equal(configLabel('1TB', 'fr'), '1 To stockage');
  const base = { name: 'Jan Peeters', email: 'jan@example.com', language: 'nl', consent: true, grades: [4, 5] };
  const ok = parseRequest({ ...base, collection: 'refurbished-iphone-16-pro', configs: ['256GB', '1TB'] });
  assert.equal(ok.ok, true);
  assert.deepEqual(plain(ok.value.keys), ['256GB', '1TB']);
  // Soort configuratie moet bij de collectie passen.
  assert.equal(parseRequest({ ...base, collection: 'refurbished-iphone-16-pro', configs: ['M2/16GB/1TB'] }).ok, false);
  assert.equal(parseRequest({ ...base, collection: 'refurbished-macbook-air-13-m2', configs: ['256GB'] }).ok, false);
  assert.equal(parseRequest({ ...base, collection: 'refurbished-iphone', configs: ['256GB'] }).ok, false);
  assert.equal(parseRequest({ ...base, collection: 'refurbished-iphone-16-pro', configs: ['5GB'] }).ok, false);
  // iPhone-modelpagina's met een afwijkende handle.
  assert.equal(parseRequest({ ...base, collection: 'iphone-15-pro', configs: ['256GB'] }).ok, true);
  assert.equal(parseRequest({ ...base, collection: 'refurbisehd-iphone-17', configs: ['M2/16GB/1TB'] }).ok, false);
  assert.equal(parseRequest({ ...base, collection: 'constructor', configs: ['256GB'] }).ok, false);
  assert.equal(collectionName('microforce-iphone-iphone-12'), 'iPhone 12');
  const req = { id: '1', name: 'Jan', email: 'jan@example.com', language: 'nl', collection_handle: 'refurbished-iphone-16-pro', config_key: '256GB', config_label: '', grades: [4, 5], token: 't' };
  const m = matchRequests([req], new Map([['refurbished-iphone-16-pro', [
    { handle: 'iphone-16-pro-128gb-black-titanium-refurbished-5-m', status: 'ACTIVE', totalInventory: 1, price: 869, erp: erp({ storage: '128 GB' }) },
    { handle: 'iphone-16-pro-256gb-white-titanium-refurbished-5-m', status: 'ACTIVE', totalInventory: 1, price: 979, erp: erp({ storage: '256 GB' }) },
    { handle: 'iphone-16-pro-256gb-natural-titanium-refurbished-4-m', status: 'ACTIVE', totalInventory: 2, price: 949, erp: erp({ storage: '256 GB', condition: '4* Zeer Goed' }) },
  ]]]));
  assert.equal(m.length, 1);
  assert.equal(m[0].product.handle, 'iphone-16-pro-256gb-natural-titanium-refurbished-4-m');
  const mail = availableMail('nl', 'Jan', m, 'https://x.test/u');
  assert.match(mail.subject, /iPhone/);
  assert.doesNotMatch(mail.subject + mail.text, /MacBook/);
  assert.equal(collectionName('refurbished-iphone-16-pro'), 'iPhone 16 Pro');
});

test('Nieuw in Box: staat 6 uit de ERP-conditie, in de lijst, in de aanvraag en goed voor wie "Als nieuw" koos', async () => {
  const sold = await load('lib/shopify/soldOut.ts');
  const v = x => ({ value: x });
  const node = (handle, status, f) => ({ handle, status, totalInventory: 0, erpSsd: v(f.ssd), erpRam: v(f.ram), erpFamily: v(f.family), erpModel: v(f.model), erpCondition: v(f.condition), erpColour: v('Midnight'), swatchId: v('gid://shopify/Metaobject/78536606028') });
  const items = sold.soldOutItems({ collectionByIdentifier: { products: { nodes: [
    node('macbook-air-15-e26-m5-nieuw-in-box', 'UNLISTED', mac('M5', 16, '1 TB', 'Nieuw')),
    node('macbook-air-15-e24-m3-8gb-256ssd-silver-nieuw-in-box', 'DRAFT', mac('M3', 8, '256 GB', 'Nieuw')),
    node('zonder-staat', 'UNLISTED', mac('M5', 16, '1 TB', '')),
  ] } } }, 'mac');
  assert.deepEqual(plain(items.map(i => [i.handle, i.grade, i.size, i.config, i.colour])), [['macbook-air-15-e26-m5-nieuw-in-box', '6', '1TB', 'M5/16GB/1TB', 'Midnight']], 'concepten en toestellen zonder staat blijven buiten de lijst');
  assert.equal(items[0].swatch, '78536606028', 'nummer van het kleurbolletje, voor de naam in de webshop');
  const { parseRequest, matchRequests, gradesLabel } = await core();
  const ok = { name: 'Jan', email: 'jan@example.be', language: 'nl', collection: 'refurbished-macbook-air-15-m5', configs: ['M5/16GB/1TB'], grades: [6], consent: true, website: '' };
  assert.deepEqual(plain(parseRequest(ok).value.grades), [6]);
  assert.equal(parseRequest({ ...ok, grades: [7] }).ok, false);
  assert.equal(gradesLabel([6], 'fr'), 'Neuf en boîte');
  assert.equal(gradesLabel([3, 4, 5], 'nl'), null);
  const nib = { handle: 'macbook-air-15-e26-m5-16gb-1tb-ssd-midnight-nieuw-in-box', status: 'ACTIVE', totalInventory: 1, price: 1499, erp: mac('M5', 16, '1 TB', 'Nieuw') };
  const req = (id, grades) => ({ id, name: 'Jan', email: id + '@example.be', language: 'nl', collection_handle: 'refurbished-macbook-air-15-m5', config_key: 'M5/16GB/1TB', config_label: 'x', grades, token: 't' });
  const m = matchRequests([req('a', [6]), req('b', [5]), req('c', [3, 4])], new Map([['refurbished-macbook-air-15-m5', [nib]]]));
  assert.deepEqual(plain(m.map(x => [x.request.id, x.product.grade])), [['a', 6], ['b', 6]]);
  const sql = read('security/sql/shop-stock-requests-nieuw-in-box.sql');
  assert.match(sql, /grades <@ '\{3,4,5,6\}'::smallint\[\] and cardinality\(grades\) between 1 and 4/);
});

test('Samsung: opslag als configuratie, aanvragen op Samsung-modelpagina\'s, staat ook zonder "refurb", mails noemen Samsung', async () => {
  const { parseRequest, matchRequests, availableMail, isSamsungCollection } = await core();
  for (const h of ['samsung-s24', 'galaxy-s23', 'refurbished-galaxy-s25', 'refurbished-samsung-galaxy-z-flip7', 'galaxy-a-series', 'samsung-s23-ultra']) assert.equal(isSamsungCollection(h), true, h);
  for (const h of ['refurbished-samsung', 'samsung-tablet', 'refurbished-iphone-16', 'samsung-s24-hoesjes-tab-x']) assert.equal(isSamsungCollection(h), false, h);
  const base = { name: 'Jan Peeters', email: 'jan@example.com', language: 'fr', consent: true, grades: [4, 5] };
  assert.equal(parseRequest({ ...base, collection: 'samsung-s24', configs: ['256GB'] }).ok, true);
  assert.equal(parseRequest({ ...base, collection: 'samsung-s24', configs: ['M2/16GB/1TB'] }).ok, false);
  assert.equal(parseRequest({ ...base, collection: 'refurbished-samsung', configs: ['256GB'] }).ok, false);
  const req = { id: '1', name: 'Jan', email: 'jan@example.com', language: 'nl', collection_handle: 'samsung-s24', config_key: '128GB', config_label: '', grades: [4, 5], token: 't' };
  const m = matchRequests([req], new Map([['samsung-s24', [
    { handle: 'samsung-galaxy-s24-5g-128gb-onyx-black-refurbished-3', status: 'ACTIVE', totalInventory: 1, price: 439, erp: erp({ condition: '3* Goed' }) },
    { handle: 'samsung-galaxy-s24-5g-128gb-amber-yellow-refurbished-4', status: 'ACTIVE', totalInventory: 2, price: 489, erp: erp({ condition: '4* Zeer Goed' }) },
    { handle: 'samsung-galaxy-s24-5g-256gb-black-refurbished-5-m', status: 'ACTIVE', totalInventory: 1, price: 599, erp: erp({ storage: '256 GB' }) },
  ]]]));
  assert.equal(m.length, 1);
  assert.equal(m[0].product.handle, 'samsung-galaxy-s24-5g-128gb-amber-yellow-refurbished-4');
  const mail = availableMail('nl', 'Jan', m, 'https://x.test/u');
  assert.match(mail.subject, /Samsung Galaxy/);
  assert.doesNotMatch(mail.subject + mail.text, /MacBook|iPhone/);
});

test('iPad: opslag + Wi-Fi of Cellular als configuratie, aanvragen op iPad-modelpagina\'s, mails noemen iPad', async () => {
  const { configLabel, parseRequest, matchRequests, availableMail, isIpadCollection, collectionName, IPAD_KEY, MAC_KEY, IPHONE_KEY } = await core();
  assert.equal(configLabel('256GB Cellular', 'nl'), '256 GB opslag · Wi-Fi + Cellular');
  assert.equal(configLabel('64GB Wi-Fi', 'fr'), '64 Go stockage · Wi-Fi');
  for (const h of ['ipad-pro-2020-11', 'refurbished-ipad-pro-13-2024', 'microforce-ipad-ipad-air-5-2022', 'refurbshed-ipad-2025', 'refurbished-ipad-mini-7']) assert.equal(isIpadCollection(h), true, h);
  for (const h of ['refurbished-ipad', 'hoesjes-ipad-mini-6', 'cs-atb-ipad-2019', 'microforce-reparaties-tablet-ipad-apple', 'refurbished-iphone-16']) assert.equal(isIpadCollection(h), false, h);
  assert.equal(collectionName('microforce-ipad-ipad-air-5-2022'), 'iPad Air 5 2022');
  const base = { name: 'Jan Peeters', email: 'jan@example.com', language: 'nl', consent: true, grades: [4, 5] };
  assert.equal(parseRequest({ ...base, collection: 'ipad-pro-2020-11', configs: ['256GB Cellular', '128GB Wi-Fi'] }).ok, true);
  assert.equal(parseRequest({ ...base, collection: 'ipad-pro-2020-11', configs: ['256GB'] }).ok, false, 'iPad zonder verbinding');
  assert.equal(parseRequest({ ...base, collection: 'refurbished-ipad', configs: ['256GB Wi-Fi'] }).ok, false, 'niet de hoofdpagina');
  assert.equal(parseRequest({ ...base, collection: 'refurbished-iphone-16', configs: ['256GB Wi-Fi'] }).ok, false);
  const req = { id: '1', name: 'Jan', email: 'jan@example.com', language: 'nl', collection_handle: 'ipad-pro-2020-11', config_key: '128GB Cellular', config_label: '', grades: [4, 5], token: 't' };
  const m = matchRequests([req], new Map([['ipad-pro-2020-11', [
    { handle: 'wifi', status: 'ACTIVE', totalInventory: 1, price: 399, erp: erp({ net: 'Wifi' }) },
    { handle: 'cel-5', status: 'ACTIVE', totalInventory: 1, price: 469, erp: erp({ net: 'Wifi + 4G' }) },
    { handle: 'cel-3', status: 'ACTIVE', totalInventory: 1, price: 419, erp: erp({ net: 'Wifi + 4G', condition: '3* Goed' }) },
    // Handle zonder opslag en met een andere staat: het ERP zegt 128 GB, Cellular, 4*.
    { handle: 'ipad-pro-5-12-9-2021-wifi-5g-space-grey-refurbished-5-m', status: 'ACTIVE', totalInventory: 1, price: 459, erp: erp({ net: 'Wifi + 5G', condition: '4* Zeer Goed' }) },
  ]]]));
  assert.equal(m.length, 1);
  assert.equal(m[0].product.handle, 'ipad-pro-5-12-9-2021-wifi-5g-space-grey-refurbished-5-m', 'Cellular in een gekozen staat uit het ERP, ook zonder opslag in de handle');
  assert.equal(m[0].product.grade, 4);
  const mail = availableMail('nl', 'Jan', m, 'https://x.test/u');
  assert.match(mail.subject, /iPad/);
  assert.doesNotMatch(mail.subject + mail.text, /MacBook|iPhone/);
  // De databasecontrole (security/sql/shop-stock-requests-configs.sql) laat precies de sleutels van core.ts toe.
  const sql = read('security/sql/shop-stock-requests-configs.sql');
  const db = new RegExp(/config_key ~ '([^']+)'/.exec(sql)[1]);
  for (const k of ['M2/16GB/1TB', 'M1 Pro/16GB/512GB', '128GB', '1TB', '256GB Wi-Fi', '1TB Cellular']) {
    assert.equal(db.test(k), true, k);
    assert.equal(MAC_KEY.test(k) || IPHONE_KEY.test(k) || IPAD_KEY.test(k), true, k);
  }
  for (const k of ['256GB Wifi', 'M2', '256 GB', '256GB Cellular x']) assert.equal(db.test(k), false, k);
});

test('kleur (28/11): optioneel, gevalideerd, en alleen toestellen met een gekozen kleurbolletje matchen', async () => {
  const { parseRequest, parseColours, coloursLabel, matchRequests, confirmationMail } = await core();
  assert.deepEqual(plain(parseColours(undefined)), []);
  assert.deepEqual(plain(parseColours([{ id: '144231301452', name: ' Groen ' }, { id: '144231301452', name: 'Groen' }])), [{ id: '144231301452', name: 'Groen' }]);
  assert.equal(parseColours([{ id: 'gid://x', name: 'Groen' }]), null);
  assert.equal(parseColours([{ id: '144231301452', name: '<b>Groen</b>' }]), null);
  assert.equal(parseColours(Array.from({ length: 13 }, (_, i) => ({ id: String(10000 + i), name: 'K' }))), null);
  const ok = { name: 'Jan', email: 'jan@example.be', language: 'nl', collection: 'refurbished-iphone-15', configs: ['128GB'], grades: [5], consent: true };
  assert.deepEqual(plain(parseRequest({ ...ok, colors: [{ id: '144231301452', name: 'Groen' }] }).value.colours), [{ id: '144231301452', name: 'Groen' }]);
  assert.equal(parseRequest({ ...ok, colors: 'groen' }).error, 'invalid');
  assert.equal(coloursLabel([], 'nl'), null);
  assert.equal(coloursLabel([{ id: '1', name: 'Groen' }, { id: '2', name: 'Zwart' }, { id: '3', name: 'Blauw' }], 'nl'), 'Groen, Zwart of Blauw');
  assert.equal(coloursLabel([{ id: '1', name: 'Green' }, { id: '2', name: 'Black' }], 'en'), 'Green or Black');
  const req = (id, colors) => ({ id, name: 'Jan', email: 'jan@example.be', language: 'nl', collection_handle: 'refurbished-iphone-15', config_key: '128GB', config_label: 'x', grades: [4, 5], colors, token: 't' });
  const products = new Map([['refurbished-iphone-15', [
    { handle: 'zwart', status: 'ACTIVE', totalInventory: 1, price: 529, swatch: '111', erp: erp({ condition: '4* Zeer Goed' }) },
    { handle: 'groen', status: 'ACTIVE', totalInventory: 1, price: 569, swatch: '222', erp: erp() },
    { handle: 'zonder-bolletje', status: 'ACTIVE', totalInventory: 1, price: 499, erp: erp() },
  ]]]);
  const m = matchRequests([req('a', []), req('b', [{ id: '222', name: 'Groen' }]), req('c', [{ id: '333', name: 'Roze' }]), req('d', null)], products);
  assert.deepEqual(plain(m.map(x => [x.request.id, x.product.handle])), [['a', 'zonder-bolletje'], ['b', 'groen'], ['d', 'zonder-bolletje']]);
  const mail = confirmationMail('nl', 'Jan', ['128GB'], [5], 'https://x/u', 'refurbished-iphone-15', [{ id: '222', name: 'Groen' }]);
  assert.match(mail.text, /Kleur: Groen\./);
  assert.match(mail.html, /Gekozen kleur/);
  assert.doesNotMatch(confirmationMail('nl', 'Jan', ['128GB'], [5], 'https://x/u').text, /Kleur:/);
});
