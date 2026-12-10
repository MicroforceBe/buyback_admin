"use client";
// Instellingen (Olivier 10/12): Nederlandse namen, zelfde stijl als Leads en Analyse.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Instrument_Sans } from "next/font/google";
import s from "./settings.module.css";

const uiFont = Instrument_Sans({ subsets: ["latin"], weight: ["400", "500", "600", "700"], display: "swap" });

const tabs = [
  { href: "/admin/settings", label: "Huisstijl", exact: true },
  { href: "/admin/settings/email-templates", label: "Mails en meldingen" },
  { href: "/admin/settings/shops", label: "Winkels" },
  { href: "/admin/settings/users", label: "Gebruikers en rechten" },
];

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  return (
    <div className={`${s.wrap} ${uiFont.className}`}>
      <header className={s.head}>
        <h1>Instellingen</h1>
        <p>Huisstijl, klantmails, winkels en toegang van de buyback-admin.</p>
      </header>
      <nav className={s.tabs} aria-label="Instellingen">
        {tabs.map((t) => {
          const active = t.exact ? pathname === t.href : pathname?.startsWith(t.href);
          return <Link key={t.href} href={t.href} aria-current={active ? "page" : undefined}>{t.label}</Link>;
        })}
      </nav>
      <div>{children}</div>
    </div>
  );
}
