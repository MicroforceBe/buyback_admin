'use client';
import { useState } from 'react';
import { createClient } from '@supabase/supabase-js';
import { prepareProofUpload, finalizeProofUpload } from '../actions';

type Lang = 'nl' | 'fr' | 'en';
const T: Record<Lang, Record<string, string>> = {
  nl: {
    intro: 'Laad de aankoopfactuur of een bewijs van je provider op dat het toestel volledig afbetaald is. Een foto of pdf is goed.',
    files: 'Foto of pdf (maximaal 6 bestanden van 10 MB)', name: 'Je volledige naam',
    declare: 'Ik verklaar op eer dat dit toestel van mij is, dat het niet gestolen is en dat het niet gekoppeld is aan een abonnement of afbetaling bij een provider.',
    send: 'Bewijs versturen', sending: 'Bezig met versturen…',
    done: 'Bedankt, we hebben je bewijs ontvangen. We kijken het zo snel mogelijk na.',
    again: 'We hebben al een bewijs van je ontvangen. Je kan nog een bestand toevoegen als dat nodig is.',
    expired: 'Deze link is niet meer geldig. Neem contact op met Microforce.', count: 'Kies minstens één bestand, en samen niet meer dan 6.',
    type: 'Alleen foto’s (jpg, png, heic) of pdf tot 10 MB.', declaration: 'Vul je naam in en vink de verklaring aan.', server: 'Er ging iets mis bij het versturen. Probeer het opnieuw.',
  },
  fr: {
    intro: 'Envoyez la facture d’achat ou une attestation de votre opérateur indiquant que l’appareil est entièrement payé. Une photo ou un pdf convient.',
    files: 'Photo ou pdf (6 fichiers de 10 Mo maximum)', name: 'Votre nom complet',
    declare: 'Je déclare sur l’honneur que cet appareil m’appartient, qu’il n’est pas volé et qu’il n’est pas lié à un abonnement ou un paiement échelonné chez un opérateur.',
    send: 'Envoyer la preuve', sending: 'Envoi en cours…',
    done: 'Merci, nous avons bien reçu votre preuve. Nous la vérifions au plus vite.',
    again: 'Nous avons déjà reçu une preuve. Vous pouvez encore ajouter un fichier si nécessaire.',
    expired: 'Ce lien n’est plus valable. Contactez Microforce.', count: 'Choisissez au moins un fichier, et pas plus de 6 au total.',
    type: 'Uniquement des photos (jpg, png, heic) ou des pdf jusqu’à 10 Mo.', declaration: 'Indiquez votre nom et cochez la déclaration.', server: 'Une erreur est survenue lors de l’envoi. Réessayez.',
  },
  en: {
    intro: 'Upload the purchase invoice or a statement from your provider that the device is fully paid. A photo or pdf is fine.',
    files: 'Photo or pdf (up to 6 files of 10 MB)', name: 'Your full name',
    declare: 'I declare on my honour that this device belongs to me, is not stolen and is not tied to a contract or instalment plan with a provider.',
    send: 'Send proof', sending: 'Sending…',
    done: 'Thank you, we have received your proof. We will check it as soon as possible.',
    again: 'We already received proof from you. You can still add a file if needed.',
    expired: 'This link is no longer valid. Please contact Microforce.', count: 'Choose at least one file, and no more than 6 in total.',
    type: 'Only photos (jpg, png, heic) or pdf up to 10 MB.', declaration: 'Enter your name and tick the declaration.', server: 'Something went wrong while sending. Please try again.',
  },
};

const typeOf = (f: File) => f.type || (/\.heic$/i.test(f.name) ? 'image/heic' : /\.heif$/i.test(f.name) ? 'image/heif' : /\.pdf$/i.test(f.name) ? 'application/pdf' : '');

export default function ProofForm({ token, lang, received }: { token: string; lang: Lang; received: boolean }) {
  const t = T[lang];
  const [files, setFiles] = useState<File[]>([]);
  const [name, setName] = useState('');
  const [declared, setDeclared] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!declared || name.trim().length < 3) return setError(t.declaration);
    if (!files.length) return setError(t.count);
    setBusy(true);
    try {
      const prep = await prepareProofUpload(token, files.map((f) => ({ name: f.name, size: f.size, type: typeOf(f) })));
      if ('error' in prep) return setError(t[prep.error ?? 'server']);
      const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
      for (let i = 0; i < prep.uploads.length; i++) {
        const u = prep.uploads[i];
        const { error: upErr } = await sb.storage.from('lead-proofs').uploadToSignedUrl(u.path, u.token, files[i], { contentType: u.type });
        if (upErr) return setError(t.server);
      }
      const fin = await finalizeProofUpload(token, { files: prep.uploads.map(({ path, name, size, type }) => ({ path, name, size, type })), name, declared });
      if ('error' in fin) return setError(t[fin.error ?? 'server']);
      setDone(true);
    } catch {
      setError(t.server);
    } finally {
      setBusy(false);
    }
  }

  if (done) return <p role="status" style={{ padding: 14, borderRadius: 12, background: '#e9f6ef', color: '#0f5132', fontWeight: 600 }}>{t.done}</p>;

  const field: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 6, fontSize: 14, fontWeight: 600 };
  const input: React.CSSProperties = { height: 44, padding: '0 12px', border: '1px solid #cdd8e2', borderRadius: 10, fontSize: 16 };
  return (
    <form onSubmit={submit} style={{ display: 'grid', gap: 18 }}>
      <p style={{ margin: 0 }}>{received ? t.again : t.intro}</p>
      <label style={field}>
        {t.files}
        <input type="file" multiple accept="image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf,.heic,.heif" onChange={(e) => setFiles(Array.from(e.target.files ?? []).slice(0, 6))} style={{ fontSize: 15, fontWeight: 400 }} />
      </label>
      <label style={field}>
        {t.name}
        <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" style={input} />
      </label>
      <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 14, lineHeight: 1.5 }}>
        <input type="checkbox" checked={declared} onChange={(e) => setDeclared(e.target.checked)} style={{ width: 20, height: 20, marginTop: 2, flex: '0 0 20px', accentColor: '#0a6e94' }} />
        <span>{t.declare}</span>
      </label>
      {error && <p role="alert" style={{ margin: 0, padding: 12, borderRadius: 10, background: '#fff6f0', color: '#7c2d0a', fontSize: 14 }}>{error}</p>}
      <button type="submit" disabled={busy} style={{ height: 48, border: 0, borderRadius: 12, background: '#0a6e94', color: '#fff', fontSize: 16, fontWeight: 600, cursor: busy ? 'wait' : 'pointer', opacity: busy ? 0.7 : 1 }}>
        {busy ? t.sending : t.send}
      </button>
    </form>
  );
}
