import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';
const root=new URL('../../',import.meta.url);
async function load(){const context=vm.createContext({Intl,Date,Math,Number,String,JSON,encodeURIComponent});
 const m=new vm.SourceTextModule(stripTypeScriptTypes(fs.readFileSync(new URL('lib/email/mailVars.ts',root),'utf8'),{mode:'strip'}),{context});
 await m.link(async spec=>{throw Error('Unexpected import '+spec);});await m.evaluate();return m.namespace;}
const v=await load();

test('prices have no ",00" and respect the language',()=>{
 assert.equal(v.formatPrice(46000,'nl'),'€460');
 assert.ok(!v.formatPrice(46000,'fr').includes(',00'));
 assert.ok(v.formatPrice(46000,'en').includes('460'));
});
test('language falls back to nl',()=>{
 assert.equal(v.normLang('fr-BE'),'fr');assert.equal(v.normLang('de'),'nl');assert.equal(v.normLang(null),'nl');
});
test('new status picks the template for the delivery method first',()=>{
 assert.deepEqual([...v.templateKeys('new','ship')].slice(0,1),['new_ship']);
 assert.deepEqual([...v.templateKeys('new','dropoff')].slice(0,1),['new_dropoff']);
 assert.equal(v.templateKeys('new','ship').at(-1),'new');
 assert.deepEqual([...v.templateKeys('done','ship')],['done']);
});
test('IBAN is masked to the last four digits',()=>{
 const m=v.maskIban('BE68539007547034');assert.ok(m.endsWith('7034'));assert.ok(!m.includes('5390'));
});
test('payout texts mention 48 hours for bank and voucher bonus for voucher',()=>{
 const bank=v.payoutTexts({wants_voucher:false,iban:'BE68539007547034',price:46000},'nl');
 assert.match(bank.payout_promise,/48 uur/);
 const voucher=v.payoutTexts({wants_voucher:true,iban:null,price:48500},'nl');
 assert.match(voucher.payout_label,/tegoedbon/);
 for(const lang of ['fr','en']){const t=v.payoutTexts({wants_voucher:false,iban:'BE68539007547034',price:46000},lang);assert.match(t.payout_promise,/48/);}
});
test('shop card escapes HTML and links to directions',()=>{
 const html=v.shopCard({name:'<b>Gent</b>',address:'Brusselsesteenweg 1, 9050 Gentbrugge',opening_hours:{mon:'10:00-18:30',sun:''}},'nl');
 assert.ok(!html.includes('<b>Gent</b>'));assert.match(html,/google\.com\/maps\/dir/);
});
test('prep links point to the sell page in the right language',()=>{
 assert.match(v.prepUrl('iPhone','nl'),/#klaarmaken$/);
 assert.match(v.prepUrl('iPhone','fr'),/\/fr\//);
 assert.match(v.prepUrl('iPhone','en'),/\/en\//);
});
test('lock texts follow the device type',()=>{
 assert.match(v.lockTexts('iPhone','nl').lock_check,/Zoek mijn/);assert.doesNotMatch(v.lockTexts('iPhone','nl').lock_check,/Google/);
 assert.match(v.lockTexts('Samsung','nl').lock_check,/Google/);assert.doesNotMatch(v.lockTexts('Samsung','fr').lock_step,/Localiser/);
 assert.match(v.lockTexts(null,'en').lock_check,/Find My, your Google/);
});
