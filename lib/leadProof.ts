import 'server-only';
import { randomBytes } from 'node:crypto';
import { Resend } from 'resend';
import { supabaseAdmin } from '@/lib/supabaseAdmin';

// Bewijs van eigendom bij een buyback-lead (Olivier 9/12): aankoopfactuur of bewijs volledig afbetaald,
// plus verklaring op eer dat het toestel van de verkoper is, niet gestolen en niet onder abonnement.
export const PROOF_BUCKET = 'lead-proofs';
export const PROOF_MAX_FILES = 3;
export const PROOF_MAX_BYTES = 5 * 1024 * 1024;
// Foto's worden in de browser omgezet naar jpg (max. 2000 px, zonder gps-gegevens). Alleen jpg en pdf komen in de opslag.
export const PROOF_TYPES = ['image/jpeg', 'application/pdf'];
export const PROOF_VALID_DAYS = 30;
export type ProofStatus = 'requested' | 'received' | 'approved' | 'rejected';
export type ProofFile = { path: string; name: string; size: number; type: string; uploaded_at: string };

export const proofStatusLabel: Record<ProofStatus, string> = {
  requested: 'Bewijs gevraagd',
  received: 'Bewijs ontvangen, nakijken',
  approved: 'Bewijs goedgekeurd',
  rejected: 'Bewijs afgekeurd',
};

export const newProofToken = () => randomBytes(32).toString('base64url');
export const validProofToken = (t: unknown): t is string => typeof t === 'string' && /^[A-Za-z0-9_-]{43}$/.test(t);

export function proofBaseUrl() {
  const raw = process.env.MAIL_PUBLIC_BASE_URL || process.env.NEXT_PUBLIC_SITE_URL
    || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '');
  if (!raw) throw new Error('Publiek adres voor de uploadlink ontbreekt.');
  return new URL(raw).origin;
}
export const proofUrl = (token: string) => `${proofBaseUrl()}/bewijs/${token}`;

export type ProofLang = 'nl' | 'fr' | 'en';
export const proofLang = (l?: string | null): ProofLang => (l === 'fr' || l === 'en' ? l : 'nl');

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

const MAIL: Record<ProofLang, { subject: (o: string) => string; hi: (n: string) => string; body: string[]; button: string; store: string; valid: string; bye: string }> = {
  nl: {
    subject: (o) => `Bewijs nodig voor je verkoop ${o}`,
    hi: (n) => `Beste ${n},`,
    body: [
      'Bedankt om je toestel aan Microforce te verkopen. Voor dit toestel vragen we een bewijs dat het van jou is, volledig betaald is en niet gekoppeld is aan een abonnement bij een provider.',
      'Geldig bewijs is de aankoopfactuur of een bewijs van de provider dat het toestel volledig afbetaald is. Daarnaast bevestig je dat het toestel van jou is en niet gestolen is.',
    ],
    button: 'Bewijs opladen',
    store: 'Breng je het toestel naar een van onze winkels? Dan mag je het bewijs ook daar tonen.',
    valid: `Deze link is ${PROOF_VALID_DAYS} dagen geldig. Zolang we het bewijs niet hebben, kunnen we je niet uitbetalen.`,
    bye: 'Met vriendelijke groeten,<br>Team Microforce',
  },
  fr: {
    subject: (o) => `Preuve nécessaire pour votre vente ${o}`,
    hi: (n) => `Bonjour ${n},`,
    body: [
      'Merci de vendre votre appareil à Microforce. Pour cet appareil, nous vous demandons une preuve qu’il vous appartient, qu’il est entièrement payé et qu’il n’est pas lié à un abonnement chez un opérateur.',
      'Une preuve valable est la facture d’achat ou une attestation de l’opérateur indiquant que l’appareil est entièrement payé. Vous confirmez aussi que l’appareil vous appartient et qu’il n’est pas volé.',
    ],
    button: 'Envoyer la preuve',
    store: 'Vous apportez l’appareil dans un de nos magasins ? Vous pouvez aussi y montrer la preuve.',
    valid: `Ce lien est valable ${PROOF_VALID_DAYS} jours. Tant que nous n’avons pas la preuve, nous ne pouvons pas vous payer.`,
    bye: 'Bien à vous,<br>L’équipe Microforce',
  },
  en: {
    subject: (o) => `Proof needed for your sale ${o}`,
    hi: (n) => `Dear ${n},`,
    body: [
      'Thank you for selling your device to Microforce. For this device we ask for proof that it belongs to you, is fully paid and is not tied to a contract with a mobile provider.',
      'Valid proof is the purchase invoice or a statement from the provider that the device is fully paid. You also confirm that the device is yours and not stolen.',
    ],
    button: 'Upload proof',
    store: 'Are you bringing the device to one of our stores? You can also show the proof there.',
    valid: `This link is valid for ${PROOF_VALID_DAYS} days. We cannot pay you until we have the proof.`,
    bye: 'Kind regards,<br>Team Microforce',
  },
};

type ProofMailLead = {
  email: string | null; first_name: string | null; order_code: string | null; language: string | null;
  model?: string | null; variant?: string | null; capacity_gb?: number | null;
  final_price_cents?: number | null; final_price_with_voucher_cents?: number | null; wants_voucher?: boolean | null;
};

const euro = (cents: number | null | undefined, lang: ProofLang) =>
  cents == null ? '' : new Intl.NumberFormat(lang === 'fr' ? 'fr-BE' : lang === 'en' ? 'en-GB' : 'nl-BE', { style: 'currency', currency: 'EUR', maximumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100);

// Olivier 9/12: zelfde huisstijl als de andere buyback-mails, via template 'proof_request' in buyback_email_templates.
async function renderProofMail(lead: ProofMailLead, url: string) {
  const lang = proofLang(lead.language);
  let { data: tpl } = await supabaseAdmin.from('buyback_email_templates').select('subject,body_html').eq('key', 'proof_request').eq('language', lang).maybeSingle();
  if (!tpl && lang !== 'nl') ({ data: tpl } = await supabaseAdmin.from('buyback_email_templates').select('subject,body_html').eq('key', 'proof_request').eq('language', 'nl').maybeSingle());
  if (!tpl?.body_html) return null;
  const { data: brand } = await supabaseAdmin.from('buyback_settings').select('logo_url').eq('id', 1).maybeSingle();
  const cents = lead.wants_voucher && typeof lead.final_price_with_voucher_cents === 'number' ? lead.final_price_with_voucher_cents : lead.final_price_cents ?? null;
  const vars: Record<string, string> = {
    order_code: esc(lead.order_code ?? ''),
    first_name: esc((lead.first_name ?? '').trim()),
    model: esc(lead.model ?? ''),
    device_label: esc([lead.model, lead.variant, lead.capacity_gb ? `${lead.capacity_gb} GB` : null].filter(Boolean).join(' ')),
    final_price: esc(euro(cents, lang)),
    logo_url: esc(String(brand?.logo_url || 'https://cdn.shopify.com/s/files/1/0773/4293/3324/files/microforce-logo-2022-72dpi-250X50.png?v=1694941598')),
    proof_url: esc(url),
    valid_days: String(PROOF_VALID_DAYS),
  };
  const fill = (text: string) => text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => vars[k] ?? '');
  // Onderwerp is platte tekst: entiteiten terugzetten.
  const subject = fill(String(tpl.subject ?? '')).replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  return { subject, html: fill(String(tpl.body_html)) };
}

export async function sendProofRequestMail(lead: ProofMailLead, token: string) {
  if (!lead.email) throw new Error('Deze lead heeft geen e-mailadres.');
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new Error('Maildienst niet ingesteld.');
  const url = proofUrl(token);
  const styled = await renderProofMail(lead, url);
  const t = MAIL[proofLang(lead.language)];
  const color = '#0a6fae';
  const html = styled ? styled.html : `<div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;font-size:15px;line-height:1.55;color:#12263a;max-width:560px">
<p>${esc(t.hi((lead.first_name ?? '').trim() || 'klant'))}</p>
${t.body.map((p) => `<p>${esc(p)}</p>`).join('')}
<p style="margin:24px 0"><a href="${esc(url)}" style="display:inline-block;padding:12px 20px;border-radius:10px;background:${color};color:#fff;font-weight:600;text-decoration:none">${esc(t.button)}</a></p>
<p>${esc(t.store)}</p>
<p style="color:#4a6074;font-size:13px">${esc(t.valid)}</p>
<p>${t.bye}</p></div>`;
  const res = await new Resend(key).emails.send({
    from: process.env.MAIL_FROM || 'no-reply@microforce-buyback.local',
    to: lead.email,
    subject: styled ? styled.subject : t.subject(lead.order_code ?? ''),
    html,
  });
  if (res.error || !res.data?.id) throw new Error('De mail kon niet verstuurd worden.');
}
