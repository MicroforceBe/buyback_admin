'use client';
import { useState } from 'react';
import { createClient } from '@supabase/supabase-js';
import { prepareProofUpload, finalizeProofUpload } from '../actions';

type Lang = 'nl' | 'fr' | 'en';
const T: Record<Lang, Record<string, string>> = {
  nl: {
    intro: 'Kocht je het toestel los, dan volstaat de aankoopfactuur. Kocht je het met een abonnement, laad dan een bewijs van je provider op dat het toestel volledig afbetaald is. Een foto of pdf is goed. Op het bewijs moet het serienummer of het IMEI-nummer van het toestel staan.',
    files: 'Foto of pdf (maximaal 3 bestanden)', name: 'Je volledige naam',
    declare: 'Ik verklaar op eer dat dit toestel van mij is, dat het niet gestolen is en dat het niet gekoppeld is aan een abonnement of afbetaling bij een provider.',
    tipsTitle: "Tips voor een goed bewijs", tips: "Datum, toestel en winkel of provider moeten goed leesbaar zijn.\nStaat het serienummer of IMEI-nummer niet op je factuur? Vraag dan een factuur met dat nummer aan de winkel of je provider.\nEen foto neem je best van het papier plat op tafel, in goed licht en met de hele pagina in beeld.\nEen pdf van de webshop of je provider is het duidelijkst.\nGegevens die we niet nodig hebben, zoals bankgegevens, mag je afdekken.", retry: "Je vorige bewijs konden we niet aanvaarden. In onze mail lees je waarom. Laad hieronder een nieuw bewijs op.",
    send: 'Bewijs versturen', sending: 'Bezig met versturen…',
    done: 'Bedankt, we hebben je bewijs ontvangen. We kijken het zo snel mogelijk na.',
    again: 'We hebben al een bewijs van je ontvangen. Je kan nog een bestand toevoegen als dat nodig is.',
    expired: 'Deze link is niet meer geldig. Neem contact op met Microforce.', count: 'Kies minstens één bestand, en samen niet meer dan 3.',
    type: 'Alleen foto’s of een gewone pdf tot 5 MB. Lukt het niet, neem dan een foto van de factuur of toon ze in de winkel.', declaration: 'Vul je naam in en vink de verklaring aan.', server: 'Er ging iets mis bij het versturen. Probeer het opnieuw.',
  },
  fr: {
    intro: 'Vous avez acheté l’appareil seul ? La facture d’achat suffit. Vous l’avez acheté avec un abonnement ? Envoyez alors une attestation de votre opérateur indiquant que l’appareil est entièrement payé. Une photo ou un pdf convient. Le numéro de série ou l’IMEI de l’appareil doit figurer sur la preuve.',
    files: 'Photo ou pdf (3 fichiers maximum)', name: 'Votre nom complet',
    declare: 'Je déclare sur l’honneur que cet appareil m’appartient, qu’il n’est pas volé et qu’il n’est pas lié à un abonnement ou un paiement échelonné chez un opérateur.',
    tipsTitle: "Conseils pour une bonne preuve", tips: "La date, l’appareil et le magasin ou l’opérateur doivent être bien lisibles.\nLe numéro de série ou l’IMEI ne figure pas sur votre facture ? Demandez une facture avec ce numéro au magasin ou à votre opérateur.\nPour une photo, posez le document à plat sur une table, avec une bonne lumière et la page entière visible.\nUn pdf de la boutique en ligne ou de votre opérateur est le plus clair.\nVous pouvez masquer les données dont nous n’avons pas besoin, comme vos coordonnées bancaires.", retry: "Nous n’avons pas pu accepter votre preuve précédente. Notre e-mail vous explique pourquoi. Envoyez une nouvelle preuve ci-dessous.",
    send: 'Envoyer la preuve', sending: 'Envoi en cours…',
    done: 'Merci, nous avons bien reçu votre preuve. Nous la vérifions au plus vite.',
    again: 'Nous avons déjà reçu une preuve. Vous pouvez encore ajouter un fichier si nécessaire.',
    expired: 'Ce lien n’est plus valable. Contactez Microforce.', count: 'Choisissez au moins un fichier, et pas plus de 3 au total.',
    type: 'Uniquement des photos ou un pdf ordinaire jusqu’à 5 Mo. Si cela ne fonctionne pas, prenez une photo de la facture ou montrez-la en magasin.', declaration: 'Indiquez votre nom et cochez la déclaration.', server: 'Une erreur est survenue lors de l’envoi. Réessayez.',
  },
  en: {
    intro: 'Did you buy the device on its own? Then the purchase invoice is enough. Did you buy it with a contract? Then upload a statement from your provider that the device is fully paid. A photo or pdf is fine. The proof must show the serial number or IMEI of the device.',
    files: 'Photo or pdf (up to 3 files)', name: 'Your full name',
    declare: 'I declare on my honour that this device belongs to me, is not stolen and is not tied to a contract or instalment plan with a provider.',
    tipsTitle: "Tips for good proof", tips: "The date, the device and the shop or provider must be easy to read.\nIs the serial number or IMEI not on your invoice? Ask the shop or your provider for an invoice that shows it.\nFor a photo, lay the paper flat on a table, in good light, with the whole page in view.\nA pdf from the webshop or your provider is the clearest.\nYou may cover details we do not need, such as bank details.", retry: "We could not accept your previous proof. Our email explains why. Upload new proof below.",
    send: 'Send proof', sending: 'Sending…',
    done: 'Thank you, we have received your proof. We will check it as soon as possible.',
    again: 'We already received proof from you. You can still add a file if needed.',
    expired: 'This link is no longer valid. Please contact Microforce.', count: 'Choose at least one file, and no more than 3 in total.',
    type: 'Only photos or a regular pdf up to 5 MB. If that does not work, take a photo of the invoice or show it in store.', declaration: 'Enter your name and tick the declaration.', server: 'Something went wrong while sending. Please try again.',
  },
};

const isPdf = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
const MAX_SIDE = 2000;
const PDF_MAX = 5 * 1024 * 1024;

// Foto's opnieuw opslaan als jpg van max. 2000 px: kleiner, zonder gps-gegevens en zonder verborgen inhoud.
async function toJpeg(f: File): Promise<File | null> {
  try {
    const bmp = await createImageBitmap(f);
    const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale)), h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close?.();
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', 0.85));
    if (!blob) return null;
    const base = f.name.replace(/\.[^.]+$/, '') || 'foto';
    return new File([blob], `${base}.jpg`, { type: 'image/jpeg' });
  } catch { return null; }
}

async function prepareFiles(list: File[]): Promise<File[] | null> {
  const out: File[] = [];
  for (const f of list) {
    if (isPdf(f)) {
      if (f.size > PDF_MAX) return null;
      out.push(f.type === 'application/pdf' ? f : new File([f], f.name, { type: 'application/pdf' }));
    } else {
      const j = await toJpeg(f);
      if (!j) return null;
      out.push(j);
    }
  }
  return out;
}

export default function ProofForm({ token, lang, received, retry = false }: { token: string; lang: Lang; received: boolean; retry?: boolean }) {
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
      const ready = await prepareFiles(files);
      if (!ready) return setError(t.type);
      const prep = await prepareProofUpload(token, ready.map((f) => ({ name: f.name, size: f.size, type: f.type })));
      if ('error' in prep) return setError(t[prep.error ?? 'server']);
      const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
      for (let i = 0; i < prep.uploads.length; i++) {
        const u = prep.uploads[i];
        const { error: upErr } = await sb.storage.from('lead-proofs').uploadToSignedUrl(u.path, u.token, ready[i], { contentType: u.type });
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
      {retry && !received && <p role="status" style={{ margin: 0, padding: 12, borderRadius: 10, background: '#fff6f0', color: '#7c2d0a', fontSize: 14 }}>{t.retry}</p>}
      <p style={{ margin: 0 }}>{received ? t.again : t.intro}</p>
      <div style={{ padding: '12px 14px', borderRadius: 12, background: '#f3f7fa', fontSize: 14, lineHeight: 1.55 }}>
        <p style={{ margin: '0 0 6px', fontWeight: 700 }}>{t.tipsTitle}</p>
        <ul style={{ margin: 0, paddingLeft: 18 }}>{t.tips.split('\n').map((tip) => <li key={tip}>{tip}</li>)}</ul>
      </div>
      <label style={field}>
        {t.files}
        <input type="file" multiple accept="image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf,.heic,.heif" onChange={(e) => setFiles(Array.from(e.target.files ?? []).slice(0, 3))} style={{ fontSize: 15, fontWeight: 400 }} />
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
