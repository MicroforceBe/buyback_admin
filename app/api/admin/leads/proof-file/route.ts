import { apiAccess } from '@/lib/security/access';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { PROOF_BUCKET, type ProofFile } from '@/lib/leadProof';
import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const privateHeaders = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' };

// Bewijsbestand van een lead openen: alleen voor wie leads mag lezen, via een signed URL van 2 minuten.
export async function GET(req: NextRequest) {
  const denied = await apiAccess(req, 'leads', 'read', false);
  if (denied) return denied;
  const params = new URL(req.url).searchParams;
  const id = params.get('id') ?? '', path = params.get('path') ?? '';
  const { data } = await supabaseAdmin.from('buyback_leads').select('proof_files').eq('id', id).maybeSingle();
  const files = (Array.isArray(data?.proof_files) ? data!.proof_files : []) as ProofFile[];
  if (!files.some((f) => f.path === path)) return new NextResponse('Bestand niet gevonden.', { status: 404, headers: privateHeaders });
  const { data: signed, error } = await supabaseAdmin.storage.from(PROOF_BUCKET).createSignedUrl(path, 120);
  if (error || !signed?.signedUrl) return new NextResponse('Bestand kon niet geopend worden.', { status: 502, headers: privateHeaders });
  return NextResponse.redirect(signed.signedUrl, { status: 302, headers: privateHeaders });
}
