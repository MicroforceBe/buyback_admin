"use client";
import { useState } from "react";
import styles from "./leads.module.css";

// SKU die nu in het ERP bestaat voor de omschrijving in het SKU-veld (Olivier 10/12).
export default function SkuAvailable({ skus }: { skus: string[] }) {
  const [copied, setCopied] = useState<string | null>(null);
  return (
    <div className={styles.skuOk} role="status">
      <strong>SKU ✓ nu beschikbaar:</strong>
      {skus.slice(0, 5).map((s) => (
        <span key={s}>
          <code>{s}</code>{" "}
          <button type="button" onClick={() => navigator.clipboard?.writeText(s).then(() => { setCopied(s); setTimeout(() => setCopied(null), 1500); }).catch(() => {})}>{copied === s ? "Gekopieerd" : "Kopiëren"}</button>
        </span>
      ))}
      {skus.length > 1 && <span>Meerdere toestellen met dezelfde omschrijving: kies het juiste.</span>}
      <span>Vul de SKU in bij het toestel en sla op.</span>
    </div>
  );
}
