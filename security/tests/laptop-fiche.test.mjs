import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

const src = fs.readFileSync(new URL('../../lib/shopify/laptop.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(src, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const m = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));

test('laptop model fiche handle follows the theme model name', () => {
  assert.equal(m.laptopFicheHandle('Dell Latitude 7440 I5 16GB 512SSD 14" W11 Refurbished 4*'), 'dell-latitude-7440');
  assert.equal(m.laptopFicheHandle('Microsoft Surface Laptop 6 Ultra 7 16GB 256SSD 13.5" Refurb*'), 'microsoft-surface-laptop-6');
  assert.equal(m.laptopFicheHandle('Dell Precision 7560 Xeon 64GB 1TB SSD 15" Refurbished 4*'), 'dell-precision-7560');
  assert.equal(m.laptopFicheHandle('HP ZBook Firefly 16 G10 I7 32GB 1TB SSD 16" Refurbished 4*'), 'hp-zbook-firefly-16-g10');
});

test('only laptops are recognised', () => {
  assert.equal(m.isLaptop(['cat_Laptop', 'cat_microforce']), true);
  assert.equal(m.isLaptop(['attribute_set_code_Laptop_Refurbished']), true);
  assert.equal(m.isLaptop(['cat_iPhone', 'attribute_set_code_Refurbished iPhones']), false);
});

test('first laptop of its model gets warranty, processor family and screen size, never over a filled field', () => {
  const title = 'HP ZBook Firefly 16 G10 I7 32GB 1TB SSD 16" Refurbished 4*';
  const cur = [{ namespace: 'magento', key: 'processor_model', type: 'single_line_text_field', value: 'Intel Core i7-1355U' }];
  const out = Object.fromEntries(m.laptopFallbackFields(title, cur).map(f => [f.key, f.value]));
  assert.deepEqual(out, { garantie: '12 maanden', processor_family: 'Intel Core i7', display_diagonal: '40,64 cm (16")' });
  const filled = [...cur, { namespace: 'magento', key: 'garantie', type: 'single_line_text_field', value: '24 maanden' }];
  assert.equal(m.laptopFallbackFields(title, filled).some(f => f.key === 'garantie'), false);
  assert.equal(m.processorFamily('Intel Core Ultra 7 165H'), 'Intel Core Ultra 7');
  assert.equal(m.processorFamily('i7-12700H'), 'Intel Core i7');
  assert.equal(m.displayDiagonal('Dell Latitude 5320 I5 8GB 256SSD 13.3" W11'), '33,78 cm (13,3")');
  assert.equal(m.displayDiagonal('Lenovo ThinkPad P15v G2 I7 64GB 2TB SSD 15.6" Refurbished 4*'), '39,62 cm (15,6")');
});
