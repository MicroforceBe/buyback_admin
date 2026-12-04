'use client';
import { CircleUserRound, LogIn } from 'lucide-react';
import type { AdminUser } from '@/lib/getCurrentAdminUser';
import styles from './AdminShell.module.css';

/** Voornaam uit het e-mailadres: "olivier@microforce.be" → "Olivier", "jan.peeters@…" → "Jan" (4/12, Olivier: compacter). */
export function firstName(email: string): string {
  const first = (email.split('@')[0] || '').split(/[._+-]/)[0] || email;
  return first.charAt(0).toLocaleUpperCase('nl-BE') + first.slice(1).toLocaleLowerCase('nl-BE');
}

export default function UserBadge({ user }: { user: AdminUser | null }) {
  if (!user) return <a className={styles.iconButton} href="/admin/login" title="Aanmelden" aria-label="Aanmelden"><LogIn size={18} strokeWidth={1.8} aria-hidden="true" /></a>;
  return <div className={styles.userBadge} title={user.email + ' · ' + user.role}><span className={styles.avatar} aria-hidden="true"><CircleUserRound size={20} strokeWidth={1.7} /></span><span className={styles.userName}>{firstName(user.email)}</span></div>;
}
