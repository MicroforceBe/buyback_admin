'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireAccess } from '@/lib/security/access';
import { getCurrentAdminUser } from '@/lib/getCurrentAdminUser';
import { hasPermission } from '@/lib/adminPermissions';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { newProofToken, sendProofRequestMail, sendProofReviewMail, proofLang, PROOF_REJECT_REASONS, type ProofFile, type ProofStatus } from '@/lib/leadProof';

// Bewijs van eigendom per lead (Olivier 9/12): vragen, in de winkel getoond, goedkeuren of afkeuren.
// Goedkeuren kan pas als het toestel binnen is en het serienummer of IMEI ingevuld is (Olivier 9/12),
// zodat we het nummer op het bewijs met het toestel kunnen vergelijken.
const DEVICE_IN_HOUSE = ['received_store', 'shipment_received', 'check_failed_technical', 'check_failed_grading', 'check_failed_ownership'];
const approveBlock = (lead: { status: string | null; imei_sn: string | null }) =>
  !DEVICE_IN_HOUSE.includes(String(lead.status)) ? 'proof_device_not_received' : !(lead.imei_sn ?? '').trim() ? 'proof_serial_missing' : null;

const back = (msg: string) => redirect(`/admin/leads?msg=${encodeURIComponent(msg)}`);

async function loadLead(id: string) {
  const { data } = await supabaseAdmin.from('buyback_leads')
    .select('id,status,email,first_name,order_code,language,model,variant,capacity_gb,final_price_cents,final_price_with_voucher_cents,wants_voucher,proof_status,proof_token,proof_files,imei_sn,status_history')
    .eq('id', id).maybeSingle();
  return data as null | { id: string; status: string | null; email: string | null; first_name: string | null; order_code: string | null; language: string | null; model: string | null; variant: string | null; capacity_gb: number | null; final_price_cents: number | null; final_price_with_voucher_cents: number | null; wants_voucher: boolean | null; proof_status: ProofStatus | null; proof_token: string | null; proof_files: unknown; imei_sn: string | null; status_history: unknown };
}

async function actor() {
  await requireAccess('leads', 'write', false);
  const user = await getCurrentAdminUser();
  if (!user || !hasPermission(user, 'leads', 'write')) back('forbidden:no_permission');
  return user!.email;
}

function withHistory(lead: { status_history: unknown }, entry: Record<string, unknown>) {
  const hist = Array.isArray(lead.status_history) ? lead.status_history : [];
  return [...hist, { type: 'proof', at: new Date().toISOString(), ...entry }];
}

export async function requestProofAction(formData: FormData) {
  const by = await actor();
  const id = String(formData.get('id') ?? '');
  const lead = await loadLead(id);
  if (!lead) return back('not_found');
  if (lead.status === 'done' || lead.status === 'cancelled') return back('proof_closed_lead');
  if (lead.proof_status === 'approved') return back('proof_already_approved');
  // Opnieuw vragen na afkeuring of na 30 dagen: nieuwe link, de oude werkt niet meer.
  const token = lead.proof_status === 'requested' && lead.proof_token ? lead.proof_token : newProofToken();
  try {
    await sendProofRequestMail(lead, token);
  } catch (e) {
    return back(`proof_mail_failed:${e instanceof Error ? e.message : 'onbekende fout'}`);
  }
  const { error } = await supabaseAdmin.from('buyback_leads').update({
    proof_status: 'requested', proof_token: token, proof_requested_at: new Date().toISOString(), proof_requested_by: by,
    proof_reviewed_at: null, proof_reviewed_by: null,
    status_history: withHistory(lead, { to: 'requested', by }),
  }).eq('id', id);
  if (error) return back(`update_error:${error.message}`);
  revalidatePath('/admin/leads');
  back('proof_requested');
}

export async function proofShownInStoreAction(formData: FormData) {
  const by = await actor();
  const id = String(formData.get('id') ?? '');
  const lead = await loadLead(id);
  if (!lead) return back('not_found');
  const kind = String(formData.get('kind') ?? '');
  const blocked = approveBlock(lead);
  if (blocked) return back(blocked);
  if (!['invoice', 'paid_off'].includes(kind) || formData.get('declared') !== 'on' || formData.get('serial') !== 'on') return back('proof_store_incomplete');
  const now = new Date().toISOString();
  const note = `Getoond in de winkel: ${kind === 'invoice' ? 'aankoopfactuur' : 'bewijs volledig afbetaald'}, serienummer of IMEI komt overeen. Verkoper bevestigde mondeling dat het toestel van hem is, niet gestolen en niet onder abonnement.`;
  const { error } = await supabaseAdmin.from('buyback_leads').update({
    proof_status: 'approved', proof_in_store: true, proof_token: null, proof_note: note,
    proof_reviewed_at: now, proof_reviewed_by: by,
    status_history: withHistory(lead, { to: 'approved', by, note: 'in de winkel' }),
  }).eq('id', id);
  if (error) return back(`update_error:${error.message}`);
  revalidatePath('/admin/leads');
  back('proof_approved');
}

export async function reviewProofAction(formData: FormData) {
  const by = await actor();
  const id = String(formData.get('id') ?? '');
  const decision = String(formData.get('decision') ?? '');
  const reasonKey = String(formData.get('reason') ?? '');
  const free = String(formData.get('note') ?? '').trim().slice(0, 500);
  const lead = await loadLead(id);
  if (!lead) return back('not_found');
  if (lead.proof_status !== 'received') return back('proof_not_received');
  if (decision !== 'approved' && decision !== 'rejected') return back('proof_invalid_decision');
  const now = new Date().toISOString();

  if (decision === 'approved') {
    const blocked = approveBlock(lead);
    if (blocked) return back(blocked);
    const { error } = await supabaseAdmin.from('buyback_leads').update({
      proof_status: 'approved', proof_note: null, proof_reviewed_at: now, proof_reviewed_by: by, proof_token: null,
      status_history: withHistory(lead, { to: 'approved', by }),
    }).eq('id', id);
    if (error) return back(`update_error:${error.message}`);
    revalidatePath('/admin/leads');
    try { await sendProofReviewMail(lead, 'proof_approved'); } catch (e) {
      return back(`proof_approved_mail_failed:${e instanceof Error ? e.message : 'onbekende fout'}`);
    }
    return back('proof_approved');
  }

  // Afkeuren: reden in de taal van de klant, nieuwe link, bewijs staat terug op 'gevraagd'.
  const reason = PROOF_REJECT_REASONS[reasonKey];
  if (!reason) return back('proof_reject_reason_required');
  if (reasonKey === 'other' && free.length < 3) return back('proof_reject_reason_required');
  const customerText = reasonKey === 'other' ? free : reason[proofLang(lead.language)];
  const teamNote = reasonKey === 'other' ? free : reason.label + (free ? `. ${free}` : '');
  const token = newProofToken();
  try { await sendProofReviewMail(lead, 'proof_rejected', { token, reason: customerText }); } catch (e) {
    return back(`proof_mail_failed:${e instanceof Error ? e.message : 'onbekende fout'}`);
  }
  const files = (Array.isArray(lead.proof_files) ? lead.proof_files : []) as ProofFile[];
  const hist = withHistory(lead, { to: 'rejected', by, note: teamNote });
  const { error } = await supabaseAdmin.from('buyback_leads').update({
    proof_status: 'requested', proof_token: token, proof_requested_at: now, proof_requested_by: by,
    proof_note: teamNote, proof_reviewed_at: now, proof_reviewed_by: by,
    proof_files: files.map((f) => ({ ...f, rejected: true })),
    proof_declared_at: null, proof_declared_name: null,
    status_history: [...hist, { type: 'proof', at: now, to: 'requested', by, note: 'nieuwe link na afkeuring' }],
  }).eq('id', id);
  if (error) return back(`update_error:${error.message}`);
  revalidatePath('/admin/leads');
  back('proof_rejected');
}
