// app/admin/LogoutButton.tsx
'use client';

import { useTransition } from 'react';
import { LogOut } from 'lucide-react';
import { logoutAction } from './logout/actions';

export default function LogoutButton() {
  const [isPending, startTransition] = useTransition();

  function handleLogout() {
    startTransition(async () => {
      const result = await logoutAction();
      if (result?.success) {
        // Na succesvolle logout naar loginpagina
        window.location.replace('/admin/login');
      }
    });
  }

  return (
    <button type="button" onClick={handleLogout} disabled={isPending} title="Afmelden" aria-label={isPending ? 'Afmelden…' : 'Afmelden'}>
      <LogOut size={18} strokeWidth={1.8} aria-hidden="true" />
    </button>
  );
}
