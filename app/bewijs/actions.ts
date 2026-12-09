'use server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { PROOF_BUCKET, PROOF_MAX_BYTES, PROOF_MAX_FILES, PROOF_TYPES, PROOF_VALID_DAYS, validProofToken, type ProofFile } from '@/lib/leadProof';

// Publieke uploadpagina voor de verkoper (Olivier 9/12). Alleen met een geldige, niet-verlopen link.
export async function leadForProofToken(token: string) {
  if (!validProofToken(token)) return null;
  const { data } = await supabaseAdmin.from('buyback_leads')
    .select('id,order_code,model,capacity_gb,first_name,language,status,status_history,proof_status,proof_requested_at,proof_files')
    .eq('proof_token', token).maybeSingle();
  if (!data || !['requested', 'received'].includes(String(data.proof_status))) return null;
  if (['done', 'cancelled'].includes(String(data.status))) return null;
  const at = data.proof_requested_at ? new Date(data.proof_requested_at).getTime() : 0;
  if (!at || Date.now() - at > PROOF_VALID_DAYS * 864e5) return null;
  return data;
}

const safeName = (n: string) => n.normalize('NFKD').replace(/[^\w.-]+/g, '_').replace(/_+/g, '_').slice(-80) || 'bestand';

export async function prepareProofUpload(token: string, files: { name: string; size: number; type: string }[]) {
  const lead = await leadForProofToken(token);
  if (!lead) return { error: 'expired' as const };
  const existing = Array.isArray(lead.proof_files) ? lead.proof_files.length : 0;
  if (!Array.isArray(files) || !files.length || files.length + existing > PROOF_MAX_FILES) return { error: 'count' as const };
  if (files.some((f) => !PROOF_TYPES.includes(f.type) || !(f.size > 0) || f.size > PROOF_MAX_BYTES)) return { error: 'type' as const };
  const out: { path: string; token: string; name: string; size: number; type: string }[] = [];
  for (const f of files) {
    const path = `${lead.id}/${crypto.randomUUID()}-${safeName(f.name)}`;
    const { data, error } = await supabaseAdmin.storage.from(PROOF_BUCKET).createSignedUploadUrl(path);
    if (error || !data) return { error: 'server' as const };
    out.push({ path, token: data.token, name: f.name.slice(0, 200), size: f.size, type: f.type });
  }
  return { uploads: out };
}

export async function finalizeProofUpload(token: string, input: { files: { path: string; name: string; size: number; type: string }[]; name: string; declared: boolean }) {
  const lead = await leadForProofToken(token);
  if (!lead) return { error: 'expired' as const };
  const name = String(input?.name ?? '').trim().slice(0, 120);
  if (!input?.declared || name.length < 3) return { error: 'declaration' as const };
  const files = Array.isArray(input.files) ? input.files : [];
  if (!files.length || files.some((f) => typeof f.path !== 'string' || !f.path.startsWith(`${lead.id}/`))) return { error: 'count' as const };
  // Alleen bestanden die echt in de opslag staan, tellen mee.
  const { data: listed } = await supabaseAdmin.storage.from(PROOF_BUCKET).list(lead.id, { limit: 100 });
  const present = new Set((listed ?? []).map((o) => `${lead.id}/${o.name}`));
  const now = new Date().toISOString();
  const added: ProofFile[] = files.filter((f) => present.has(f.path)).map((f) => ({ path: f.path, name: String(f.name).slice(0, 200), size: Number(f.size) || 0, type: String(f.type), uploaded_at: now }));
  if (!added.length) return { error: 'server' as const };
  const prev = (Array.isArray(lead.proof_files) ? lead.proof_files : []) as ProofFile[];
  const hist = Array.isArray(lead.status_history) ? lead.status_history : [];
  const { error } = await supabaseAdmin.from('buyback_leads').update({
    proof_status: 'received', proof_files: [...prev, ...added].slice(0, PROOF_MAX_FILES),
    proof_declared_at: now, proof_declared_name: name,
    status_history: [...hist, { type: 'proof', at: now, to: 'received', by: 'verkoper' }],
  }).eq('id', lead.id).eq('proof_token', token);
  if (error) return { error: 'server' as const };
  return { ok: true as const };
}
