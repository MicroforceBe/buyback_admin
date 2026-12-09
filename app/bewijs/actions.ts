'use server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { activeProofFiles, PROOF_BUCKET, PROOF_MAX_BYTES, PROOF_MAX_FILES, PROOF_TYPES, PROOF_VALID_DAYS, validProofToken, type ProofFile } from '@/lib/leadProof';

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

// Kijkt naar de echte inhoud, niet naar de opgegeven naam of het type (Olivier 9/12).
const PDF_RISKY = /\/(JavaScript|JS|Launch|EmbeddedFile|EmbeddedFiles|RichMedia|XFA|SubmitForm|ImportData|GoToR)\b/;
async function checkProofFile(path: string): Promise<{ type: string; size: number } | null> {
  const { data, error } = await supabaseAdmin.storage.from(PROOF_BUCKET).download(path);
  if (error || !data) return null;
  const buf = Buffer.from(await data.arrayBuffer());
  if (!buf.length || buf.length > PROOF_MAX_BYTES) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { type: 'image/jpeg', size: buf.length };
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') {
    // Pdf's met scripts, ingesloten bestanden of acties die iets openen of versturen, weigeren we.
    if (PDF_RISKY.test(buf.toString('latin1'))) return null;
    return { type: 'application/pdf', size: buf.length };
  }
  return null;
}

const safeName = (n: string) => n.normalize('NFKD').replace(/[^\w.-]+/g, '_').replace(/_+/g, '_').slice(-80) || 'bestand';

export async function prepareProofUpload(token: string, files: { name: string; size: number; type: string }[]) {
  const lead = await leadForProofToken(token);
  if (!lead) return { error: 'expired' as const };
  const existing = activeProofFiles(lead.proof_files).length;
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
  const prevPaths = new Set(((Array.isArray(lead.proof_files) ? lead.proof_files : []) as ProofFile[]).map((f) => f.path));
  if (files.some((f) => prevPaths.has(f.path))) return { error: 'count' as const };
  // Alleen bestanden die echt in de opslag staan en waarvan de inhoud echt jpg of pdf is, tellen mee.
  const { data: listed } = await supabaseAdmin.storage.from(PROOF_BUCKET).list(lead.id, { limit: 100 });
  const present = new Set((listed ?? []).map((o) => `${lead.id}/${o.name}`));
  const now = new Date().toISOString();
  const added: ProofFile[] = [];
  for (const f of files) {
    if (!present.has(f.path)) continue;
    const checked = await checkProofFile(f.path);
    if (!checked) {
      await supabaseAdmin.storage.from(PROOF_BUCKET).remove(files.map((x) => x.path));
      return { error: 'type' as const };
    }
    added.push({ path: f.path, name: String(f.name).slice(0, 200), size: checked.size, type: checked.type, uploaded_at: now });
  }
  if (!added.length) return { error: 'server' as const };
  if (activeProofFiles(lead.proof_files).length + added.length > PROOF_MAX_FILES) {
    await supabaseAdmin.storage.from(PROOF_BUCKET).remove(added.map((f) => f.path));
    return { error: 'count' as const };
  }
  const prev = (Array.isArray(lead.proof_files) ? lead.proof_files : []) as ProofFile[];
  const hist = Array.isArray(lead.status_history) ? lead.status_history : [];
  const { error } = await supabaseAdmin.from('buyback_leads').update({
    proof_status: 'received', proof_files: [...prev, ...added],
    proof_declared_at: now, proof_declared_name: name,
    status_history: [...hist, { type: 'proof', at: now, to: 'received', by: 'verkoper' }],
  }).eq('id', lead.id).eq('proof_token', token);
  if (error) return { error: 'server' as const };
  return { ok: true as const };
}
