"use client";
// Klantmails beheren (Olivier 10/12): per mail NL, FR en EN naast elkaar, met voorbeeld en controle op ontbrekende talen.
import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { saveTemplateAction, type SaveState } from "../settingsActions";
import s from "../settings.module.css";

export type Tpl = { key: string; language: string; subject: string; body_html: string; updated_at: string | null };

const LANGS = ["nl", "fr", "en"] as const;
type Lang = (typeof LANGS)[number];

const GROUPS: { title: string; items: [string, string][] }[] = [
  { title: "Aanvraag", items: [["new_dropoff", "Aanvraag ontvangen, binnenbrengen"], ["new_ship", "Aanvraag ontvangen, verzenden"], ["label_created", "Verzendlabel klaar"]] },
  { title: "Herinneringen", items: [["reminder_1_dropoff", "Herinnering 1, binnenbrengen"], ["reminder_2_dropoff", "Herinnering 2, binnenbrengen"], ["reminder_3_dropoff", "Laatste herinnering, binnenbrengen"], ["reminder_1_ship", "Herinnering 1, verzenden"], ["reminder_2_ship", "Herinnering 2, verzenden"], ["reminder_3_ship", "Laatste herinnering, verzenden"]] },
  { title: "Ontvangst en controle", items: [["received_store", "Ontvangen in de winkel"], ["shipment_received", "Pakket ontvangen"], ["check_passed", "Goedgekeurd"], ["check_failed_technical", "Afgekeurd, technisch defect"], ["check_failed_grading", "Afgekeurd, gradering"], ["check_failed_ownership_dropoff", "Geen bewijs van eigendom, ophalen"], ["check_failed_ownership_ship", "Geen bewijs van eigendom, terugsturen"]] },
  { title: "Bewijs van eigendom", items: [["proof_request", "Bewijs gevraagd"], ["proof_rejected", "Bewijs afgekeurd"], ["proof_approved", "Bewijs goedgekeurd"]] },
  { title: "Afronding", items: [["done", "Afgewerkt"], ["cancelled", "Geannuleerd"]] },
];
const KNOWN = new Set(GROUPS.flatMap((g) => g.items.map(([k]) => k)));

// Voorbeeldwaarden voor het voorbeeld. Onbekende velden worden rood gemarkeerd.
const SAMPLE: Record<string, string> = {
  first_name: "Jan", last_name: "Peeters", full_name: "Jan Peeters", order_code: "BB00000123", email: "klant@voorbeeld.be",
  model: "iPhone 15", variant: "", capacity_gb: "128", device_label: "iPhone 15 128 GB", final_price: "€ 410",
  deadline: "17 december 2026", prep_url: "#", sell_url: "#", proof_url: "#", label_pdf_url: "#", tracking_url: "#", tracking_code: "3SABCD1234567",
  valid_days: "30", reason: "Het bewijs is niet goed leesbaar of onscherp.", shop_name: "Microforce Gentbrugge",
  shop_card: '<table width="100%" style="border:1px solid #dde5ec;border-radius:14px"><tr><td style="padding:16px 18px"><b>Microforce Gentbrugge</b><br><span style="color:#4a5b6b;font-size:14px">Brusselsesteenweg 441, 9050 Gentbrugge<br>Maandag tot en met vrijdag 10:00–18:30</span></td></tr></table>',
  shop_info: '<table width="100%" style="border:1px solid #dde5ec;border-radius:14px"><tr><td style="padding:16px 18px"><b>Microforce Gentbrugge</b><br><span style="color:#4a5b6b;font-size:14px">Openingsuren<br>Maandag tot en met vrijdag 10:00–18:30<br>Zaterdag 10:00–17:00<br>Zondag gesloten</span></td></tr></table>',
  tracking_block: '<a href="#" style="color:#0a6fae;font-weight:bold">Volg je pakket ›</a>', cancel_reason_line: "",
  step2: "Breng je toestel binnen", payout_label: "Uitbetaling: overschrijving", payout_promise: "storten we het bedrag op je rekening", payout_detail: "We storten het bedrag op BE•• •••• •••• 1234.", payout_done: "We hebben € 410 overgeschreven.", step4: "Uitbetaling",
  lock_check: "Zoek mijn iPhone staat uit", lock_step: "Ga naar Instellingen › je naam › Zoek mijn en zet Zoek mijn iPhone uit.", device_image_url: "",
  questions_answers: "<table><tr><td>Scherm</td><td>Goed</td></tr><tr><td>Behuizing</td><td>Goed</td></tr></table>",
  brand_name: "Microforce", brand_color: "#1fade4",
};

const PH = /\{\{\s*([a-z0-9_]+)\s*\}\}/gi;
const fill = (html: string, logo: string) => html.replace(PH, (_, k: string) => (k === "logo_url" ? logo : SAMPLE[k] ?? `<mark style="background:#fdeee6;color:#b4400f">[${k}]</mark>`));

export default function MailEditor({ templates, canEdit, logoUrl }: { templates: Tpl[]; canEdit: boolean; logoUrl: string }) {
  const byKey = useMemo(() => {
    const m = new Map<string, Partial<Record<Lang, Tpl>>>();
    for (const t of templates) {
      if (!LANGS.includes(t.language as Lang)) continue;
      m.set(t.key, { ...(m.get(t.key) ?? {}), [t.language]: t });
    }
    return m;
  }, [templates]);
  const groups = useMemo(() => {
    const extra = [...byKey.keys()].filter((k) => !KNOWN.has(k)).sort().map((k) => [k, k] as [string, string]);
    return extra.length ? [...GROUPS, { title: "Andere (oud of niet meer gebruikt)", items: extra }] : GROUPS;
  }, [byKey]);

  const [key, setKey] = useState("new_dropoff");
  const [lang, setLang] = useState<Lang>("nl");
  const [drafts, setDrafts] = useState<Record<string, { subject: string; body: string }>>({});
  const id = `${key}:${lang}`;
  const saved = byKey.get(key)?.[lang];
  const draft = drafts[id] ?? { subject: saved?.subject ?? "", body: saved?.body_html ?? "" };
  const dirty = !!drafts[id] && (drafts[id].subject !== (saved?.subject ?? "") || drafts[id].body !== (saved?.body_html ?? ""));
  const setDraft = (d: Partial<{ subject: string; body: string }>) => setDrafts((x) => ({ ...x, [id]: { ...draft, ...d } }));

  const [state, action, pending] = useActionState<SaveState, FormData>(saveTemplateAction, null);
  const lastAt = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (state?.ok && state.at && state.at !== lastAt.current) {
      lastAt.current = state.at;
      setDrafts((x) => { const n = { ...x }; delete n[id]; return n; });
    }
  }, [state, id]);

  const placeholders = useMemo(() => [...new Set([...`${draft.subject} ${draft.body}`.matchAll(PH)].map((m) => m[1]))], [draft]);
  const missingLangs = LANGS.filter((l) => !byKey.get(key)?.[l]);
  const label = groups.flatMap((g) => g.items).find(([k]) => k === key)?.[1] ?? key;
  const [copied, setCopied] = useState<string | null>(null);

  return (
    <div className={s.mailLayout}>
      <nav className={s.mailList} aria-label="Klantmails">
        {groups.map((g) => (
          <div key={g.title}>
            <p className={s.groupTitle}>{g.title}</p>
            {g.items.map(([k, l]) => {
              const have = byKey.get(k) ?? {};
              return (
                <button key={k} type="button" className={s.mailItem} aria-pressed={key === k} onClick={() => setKey(k)}>
                  <span>{l}</span>
                  <span className={s.langDots} aria-label={`Talen: ${LANGS.map((x) => `${x.toUpperCase()} ${have[x] ? "aanwezig" : "ontbreekt"}`).join(", ")}`}>
                    {LANGS.map((x) => <i key={x} data-missing={!have[x]}>{x.toUpperCase()}</i>)}
                  </span>
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      <form action={action} className={s.card}>
        <input type="hidden" name="key" value={key} />
        <input type="hidden" name="language" value={lang} />
        <div className={s.cardHead}>
          <div>
            <h2>{label}</h2>
            <p>Sleutel <code>{key}</code>{saved?.updated_at ? ` · laatst gewijzigd ${new Date(saved.updated_at).toLocaleString("nl-BE", { timeZone: "Europe/Brussels" })}` : ""}</p>
          </div>
          <div className={s.segment} role="group" aria-label="Taal">
            {LANGS.map((l) => <button key={l} type="button" aria-pressed={lang === l} onClick={() => setLang(l)}>{l.toUpperCase()}{drafts[`${key}:${l}`] ? " •" : ""}</button>)}
          </div>
        </div>
        {missingLangs.length > 0 && <p className={s.missing}>Deze mail ontbreekt nog in {missingLangs.map((l) => l.toUpperCase()).join(" en ")}. Klanten in die taal krijgen dan de Nederlandse versie of een eenvoudige standaardmail.</p>}
        {!canEdit && <p className={s.readonly}>Je kan de mails bekijken, maar niet wijzigen.</p>}

        <label className={s.field}>
          <span>Onderwerp</span>
          <input className={s.input} name="subject" value={draft.subject} onChange={(e) => setDraft({ subject: e.target.value })} maxLength={300} disabled={!canEdit} />
        </label>

        <div className={s.editorSplit}>
          <label className={s.field}>
            <span>Inhoud (HTML)</span>
            <textarea className={`${s.textarea} ${s.code}`} name="body_html" value={draft.body} onChange={(e) => setDraft({ body: e.target.value })} spellCheck={false} disabled={!canEdit} />
          </label>
          <div className={s.field}>
            <span>Voorbeeld met voorbeeldgegevens</span>
            <iframe className={s.preview} title={`Voorbeeld ${label} ${lang.toUpperCase()}`} sandbox="" srcDoc={draft.body ? fill(draft.body, logoUrl) : "<p style='font-family:sans-serif;color:#6f8293;padding:16px'>Nog geen inhoud in deze taal.</p>"} />
          </div>
        </div>

        {placeholders.length > 0 && (
          <div className={s.field}>
            <span>Velden in deze mail</span>
            <div className={s.chips}>
              {placeholders.map((p) => (
                <button key={p} type="button" className={s.chip} data-unknown={!(p in SAMPLE) && p !== "logo_url"} title={!(p in SAMPLE) && p !== "logo_url" ? "Onbekend veld: wordt mogelijk leeg in de mail" : "Kopiëren"} onClick={() => { navigator.clipboard?.writeText(`{{${p}}}`).then(() => { setCopied(p); setTimeout(() => setCopied(null), 1200); }).catch(() => {}); }}>
                  {copied === p ? "gekopieerd" : `{{${p}}}`}
                </button>
              ))}
            </div>
            <small>Rood = veld dat het systeem niet kent. Klik op een veld om het te kopiëren.</small>
          </div>
        )}

        <div className={s.actions}>
          <button type="submit" className={s.primary} disabled={!canEdit || pending || !dirty}>{pending ? "Opslaan…" : `Opslaan (${lang.toUpperCase()})`}</button>
          {dirty && <button type="button" className={s.secondary} onClick={() => setDrafts((x) => { const n = { ...x }; delete n[id]; return n; })}>Wijzigingen wissen</button>}
          {state && <span role="status" className={state.ok ? s.ok : s.err}>{state.message}</span>}
          {dirty && !state && <span className={s.muted}>Niet opgeslagen</span>}
        </div>
      </form>
    </div>
  );
}
