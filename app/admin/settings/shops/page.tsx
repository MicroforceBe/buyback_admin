import { requirePageAccess } from '@/lib/security/access';
// app/admin/settings/shops/page.tsx
import ShopsSettingsClient from '@/app/settings/shops/ShopsSettingsClient';
import { redirect } from 'next/navigation';
import { getCurrentAdminUser } from '@/lib/getCurrentAdminUser';
import { hasPermission } from '@/lib/adminPermissions';
import st from '../settings.module.css';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export default async function Page() {
  await requirePageAccess('settings', true);

  const adminUser = await getCurrentAdminUser();

  // Niet ingelogd → eerst naar login
  if (!adminUser) {
    redirect('/admin/login');
  }

  const canRead = hasPermission(adminUser, 'settings', 'read');
  const canWrite = hasPermission(adminUser, 'settings', 'write');

  // Helemaal geen leesrechten → blokkeren
  if (!canRead) {
    return (
      <div className="p-4">
        <p className="text-sm text-red-600">
          Je hebt geen rechten om deze pagina te bekijken.
        </p>
      </div>
    );
  }

  return (
    <section className={st.card}>
      <div className={st.cardHead}>
        <div>
          <h2>Winkels</h2>
          <p>Naam, adres en openingsuren. Die staan in de buyback-mails en op de verkoopsite.</p>
        </div>
      </div>
      {!canWrite && <p className={st.readonly}>Je kan de winkels bekijken, maar niet wijzigen.</p>}
      <ShopsSettingsClient canEdit={canWrite} />
    </section>
  );
}
