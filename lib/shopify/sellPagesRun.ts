import 'server-only';
// Verkooppagina's: zet de actieve modellen uit buyback_catalog in de shop-metavelden mf_buyback.* (zie sellPages.ts).
// Uurlijkse cron. Volgt de schakelaar van de Shopify-sync: off = niets, shadow = alleen tellen, live = schrijven.
import { after } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { createShopifyClient, shopifyConfig } from '@/lib/shopify/client';
import { buildSellPageLists, collectModels, writeSellPages, type CatalogRow, type SellPagesResult } from '@/lib/shopify/sellPages';

export async function runSellPages(): Promise<SellPagesResult> {
  const { data: settings, error } = await supabaseAdmin.from('shopify_sync_settings').select('mode').eq('id', true).maybeSingle();
  if (error || !settings) throw new Error('Shopify-instellingen konden niet worden geladen.');
  if (settings.mode === 'off') return { status: 'skipped', reason: 'Shopify-sync staat uit' };
  const cfg = shopifyConfig();
  if (!cfg) return { status: 'skipped', reason: 'Shopify niet geconfigureerd' };
  const rows: CatalogRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error: e } = await supabaseAdmin.from('buyback_catalog')
      .select('category, model, variant, capacity_gb, base_price_cents, image_url, active')
      .eq('active', true).order('id').range(from, from + 999);
    if (e) throw new Error('Catalogus kon niet worden geladen.');
    rows.push(...((data ?? []) as CatalogRow[]));
    if (!data || data.length < 1000) break;
  }
  const { data: meta } = await supabaseAdmin.from('buyback_category_meta').select('category, image_url');
  const images = Object.fromEntries((meta ?? []).filter(m => m.image_url).map(m => [m.category as string, m.image_url as string]));
  const lists = buildSellPageLists(collectModels(rows, images));
  return writeSellPages(createShopifyClient(cfg), lists, { dryRun: settings.mode !== 'live' });
}

/** Na een wijziging in de catalogus: de verkooppagina's bijwerken nadat het antwoord al terug is (geen wachttijd). Fouten blijven stil, de uurlijkse cron vangt ze op. */
export function refreshSellPagesInBackground(): void {
  try {
    after(async () => {
      try { await runSellPages(); } catch { console.error('[SELL PAGES] background refresh failed'); }
    });
  } catch { /* buiten een request (tests): niets doen */ }
}
