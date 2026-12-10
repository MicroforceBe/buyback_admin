"use client";

import { useState } from "react";
import styles from "./leads.module.css";

// Olivier 10/12: bij Goedgekeurd en Afgewerkt alle gegevens voor de boekhouding samen, uitgelijnd en kopieerbaar.
type Row = { label: string; value: string };

export default function BookkeepingBlock(p: { orderCode: string | null; customerNumber: string | null; sku: string | null; imei: string | null; parts: string[] | null }) {
  const rows: Row[] = [
    { label: "Lead", value: p.orderCode ?? "" },
    { label: "Klantnummer", value: (p.customerNumber ?? "").trim() },
    { label: "SKU", value: (p.sku ?? "").trim() },
    { label: "IMEI/SN", value: (p.imei ?? "").trim() },
  ];
  // Olivier 10/12: elke onderdeel-SKU apart kopieerbaar.
  const parts = (p.parts ?? []).map((x) => String(x).trim()).filter(Boolean);
  const [copied, setCopied] = useState<string | null>(null);
  async function copy(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      window.setTimeout(() => setCopied((c) => (c === key ? null : c)), 1500);
    } catch {
      setCopied(null);
    }
  }
  const all = [...rows.map((r) => `${r.label}: ${r.value || "-"}`), `Gebruikte onderdelen: ${parts.length ? parts.join(", ") : "-"}`].join("\n");
  const copyIcon = (key: string) => copied === key ? "✓" : (
    <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M5 15V5a2 2 0 0 1 2-2h10" fill="none" stroke="currentColor" strokeWidth="2" /></svg>
  );
  return (
    <section className={styles.books} aria-label="Gegevens voor de boekhouding">
      <div className={styles.booksHead}>
        <h4>Boekhouding</h4>
        <button type="button" className={styles.booksCopyAll} onClick={() => copy("all", all)}>
          {copied === "all" ? "Gekopieerd" : "Alles kopiëren"}
        </button>
      </div>
      <dl className={styles.booksList}>
        {rows.map((r) => (
          <div key={r.label} className={styles.booksRow}>
            <dt>{r.label}</dt>
            <dd>
              <span className={styles.booksValue}>{r.value || "–"}</span>
              {r.value && (
                <button type="button" className={styles.booksCopy} onClick={() => copy(r.label, r.value)} aria-label={`${r.label} kopiëren`} title="Kopiëren">
                  {copied === r.label ? "✓" : (
                    <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M5 15V5a2 2 0 0 1 2-2h10" fill="none" stroke="currentColor" strokeWidth="2" /></svg>
                  )}
                </button>
              )}
            </dd>
          </div>
        ))}
        <div className={styles.booksRow}>
          <dt>Gebruikte onderdelen</dt>
          <dd className={styles.booksParts}>
            {parts.length ? parts.map((sku, i) => (
              <span key={sku + i} className={styles.booksPart}>
                <span className={styles.booksValue}>{sku}</span>
                <button type="button" className={styles.booksCopy} onClick={() => copy("part" + i, sku)} aria-label={`Onderdeel ${sku} kopiëren`} title="Kopiëren">{copyIcon("part" + i)}</button>
              </span>
            )) : <span className={styles.booksValue}>–</span>}
          </dd>
        </div>
      </dl>
    </section>
  );
}
