"use client";
import { useActionState, useState } from "react";
import Link from "next/link";
import { saveBrandingAction, type SaveState } from "./settingsActions";
import s from "./settings.module.css";

type Initial = { brand_name: string; brand_color: string; logo_url: string; email_disclaimer: string; updated_at: string | null };

export default function BrandingForm({ initial, canEdit }: { initial: Initial; canEdit: boolean }) {
  const [state, action, pending] = useActionState<SaveState, FormData>(saveBrandingAction, null);
  const [name, setName] = useState(initial.brand_name);
  const [color, setColor] = useState(initial.brand_color || "#1fade4");
  const [logo, setLogo] = useState(initial.logo_url);
  const [disclaimer, setDisclaimer] = useState(initial.email_disclaimer);
  const validColor = /^#[0-9a-f]{6}$/i.test(color);
  return (
    <div className={s.grid2}>
      <form action={action} className={s.card}>
        <div className={s.cardHead}>
          <div>
            <h2>Huisstijl van de mails</h2>
            <p>Logo, naam, kleur en de tekst onderaan de buyback-mails.</p>
          </div>
        </div>
        {!canEdit && <p className={s.readonly}>Je kan deze instellingen bekijken, maar niet wijzigen.</p>}
        <label className={s.field}>
          <span>Merknaam</span>
          <input className={s.input} name="brand_name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} disabled={!canEdit} />
          <small>Wordt gebruikt als afzendernaam in oudere mails en in het onderwerp van interne meldingen.</small>
        </label>
        <label className={s.field}>
          <span>Merkkleur</span>
          <span className={s.colorRow}>
            <input type="color" aria-label="Kleur kiezen" value={validColor ? color : "#1fade4"} onChange={(e) => setColor(e.target.value)} disabled={!canEdit} />
            <input className={s.input} name="brand_color" value={color} onChange={(e) => setColor(e.target.value)} pattern="#[0-9a-fA-F]{6}" placeholder="#1FADE4" disabled={!canEdit} />
          </span>
          {!validColor && <small className={s.err}>Gebruik een hexcode zoals #1FADE4.</small>}
        </label>
        <label className={s.field}>
          <span>Logo (URL)</span>
          <input className={s.input} name="logo_url" type="url" value={logo} onChange={(e) => setLogo(e.target.value)} placeholder="https://cdn.shopify.com/…/logo.png" disabled={!canEdit} />
          <small>Laad het logo op via <Link href="/admin/uploads">Uploads</Link> en plak hier de link. Liefst een PNG van ongeveer 340 × 70 px.</small>
        </label>
        <label className={s.field}>
          <span>Tekst onderaan de mails</span>
          <textarea className={s.textarea} name="email_disclaimer" value={disclaimer} onChange={(e) => setDisclaimer(e.target.value)} maxLength={2000} disabled={!canEdit} />
          <small>Gewone tekst. Een nieuwe regel blijft een nieuwe regel.</small>
        </label>
        <div className={s.actions}>
          <button type="submit" className={s.primary} disabled={!canEdit || pending || !validColor}>{pending ? "Opslaan…" : "Opslaan"}</button>
          {state && <span role="status" className={state.ok ? s.ok : s.err}>{state.message}</span>}
          {initial.updated_at && !state && <span className={s.muted}>Laatst gewijzigd {new Date(initial.updated_at).toLocaleString("nl-BE", { timeZone: "Europe/Brussels" })}</span>}
        </div>
      </form>

      <section className={s.card} aria-label="Voorbeeld">
        <div className={s.cardHead}><div><h2>Voorbeeld</h2><p>Zo ziet de kop en voet van een mail eruit.</p></div></div>
        <div className={s.mailPreview} style={{ ["--accent" as string]: validColor ? color : "#1fade4" }}>
          <div className={s.mailCard}>
            <div className={s.mailTop}>
              {logo ? <img src={logo} alt={name || "Logo"} /> : <strong>{name || "Microforce"}</strong>}
              <small>Referentie<br /><b>BB00000123</b></small>
            </div>
            <div className={s.mailBody}><strong>Je aanvraag is ontvangen</strong>Bedankt om je toestel aan {name || "Microforce"} te verkopen.</div>
            {disclaimer && <div className={s.mailFoot}>{disclaimer}</div>}
          </div>
        </div>
        <p className={s.muted}>De nieuwe buyback-mails hebben hun eigen opmaak per mail. Het logo en deze tekst worden daar ingevuld waar de mail dat voorziet.</p>
      </section>
    </div>
  );
}
