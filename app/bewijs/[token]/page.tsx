import { leadForProofToken } from '../actions';
import { proofLang } from '@/lib/leadProof';
import ProofForm from './ProofForm';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Microforce, bewijs van eigendom opladen', robots: { index: false, follow: false } };

const T = {
  nl: { title: 'Bewijs van eigendom opladen', gone: 'Deze link is niet meer geldig.', goneHelp: 'Misschien is het bewijs al goedgekeurd, of is de link ouder dan 30 dagen. Neem contact op met Microforce als je een nieuwe link nodig hebt.', sale: 'Je verkoop' },
  fr: { title: 'Envoyer la preuve de propriété', gone: 'Ce lien n’est plus valable.', goneHelp: 'La preuve est peut-être déjà approuvée, ou le lien a plus de 30 jours. Contactez Microforce si vous avez besoin d’un nouveau lien.', sale: 'Votre vente' },
  en: { title: 'Upload proof of ownership', gone: 'This link is no longer valid.', goneHelp: 'The proof may already be approved, or the link is older than 30 days. Contact Microforce if you need a new link.', sale: 'Your sale' },
};

export default async function ProofPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const lead = await leadForProofToken(token);
  const lang = proofLang(lead?.language);
  const t = T[lang];
  return (
    <main style={{ minHeight: '100vh', background: '#f4f7f9', padding: '40px 16px', color: '#12263a', fontFamily: 'system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif' }}>
      <div style={{ maxWidth: 560, margin: '0 auto', background: '#fff', border: '1px solid #dce4eb', borderRadius: 16, padding: '28px 24px' }}>
        <p style={{ margin: 0, fontWeight: 700, color: '#0a6e94' }}>microforce</p>
        <h1 style={{ margin: '12px 0 4px', fontSize: 26, lineHeight: 1.2 }}>{t.title}</h1>
        {lead ? (
          <>
            <p style={{ margin: '0 0 20px', color: '#4a6074' }}>{t.sale}: {lead.order_code}, {lead.model}{lead.capacity_gb ? ` ${lead.capacity_gb} GB` : ''}</p>
            <ProofForm token={token} lang={lang} received={lead.proof_status === 'received'} retry={Array.isArray(lead.proof_files) && (lead.proof_files as { rejected?: boolean }[]).some((f) => f.rejected)} />
          </>
        ) : (
          <>
            <p style={{ fontWeight: 600 }}>{t.gone}</p>
            <p style={{ color: '#4a6074' }}>{t.goneHelp}</p>
          </>
        )}
      </div>
    </main>
  );
}
