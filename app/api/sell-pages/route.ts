import { NextResponse } from 'next/server';
import { runSellPages } from '@/lib/shopify/sellPagesRun';
import { bearerMatches } from '@/lib/security/secrets';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;
// Vercel Cron (elk uur) met CRON_SECRET: modellen voor de verkooppagina's naar Shopify.
export async function GET(request: Request) {
  if (!bearerMatches(request.headers.get('authorization'), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    return NextResponse.json(await runSellPages());
  } catch {
    console.error('[SELL PAGES] failed');
    return NextResponse.json({ status: 'failed' }, { status: 500 });
  }
}
