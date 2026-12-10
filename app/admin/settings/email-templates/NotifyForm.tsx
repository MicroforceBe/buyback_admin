"use client";
import { useActionState } from "react";
import { saveNotificationsAction, type SaveState } from "../settingsActions";
import s from "../settings.module.css";

export default function NotifyForm({ canEdit, finance, newOrder }: { canEdit: boolean; finance: string; newOrder: string }) {
  const [state, action, pending] = useActionState<SaveState, FormData>(saveNotificationsAction, null);
  return (
    <form action={action} className={s.card}>
      <div className={s.cardHead}>
        <div>
          <h2>Interne meldingen</h2>
          <p>Naar deze adressen gaan de meldingen voor het team. Klanten zien ze niet.</p>
        </div>
      </div>
      {!canEdit && <p className={s.readonly}>Je kan deze instellingen bekijken, maar niet wijzigen.</p>}
      <div className={s.grid2}>
        <label className={s.field}>
          <span>Boekhouding</span>
          <input className={s.input} type="email" name="finance_email" defaultValue={finance} placeholder="boekhouding@microforce.be" disabled={!canEdit} />
          <small>Krijgt het aankoopborderel (pdf) zodra een lead Goedgekeurd of Afgewerkt is.</small>
        </label>
        <label className={s.field}>
          <span>Nieuwe aanvragen</span>
          <input className={s.input} type="email" name="new_order_email" defaultValue={newOrder} placeholder="buyback@microforce.be" disabled={!canEdit} />
          <small>Krijgt een melding bij elke nieuwe buyback-aanvraag.</small>
        </label>
      </div>
      <div className={s.actions}>
        <button type="submit" className={s.primary} disabled={!canEdit || pending}>{pending ? "Opslaan…" : "Opslaan"}</button>
        {state && <span role="status" className={state.ok ? s.ok : s.err}>{state.message}</span>}
      </div>
    </form>
  );
}
