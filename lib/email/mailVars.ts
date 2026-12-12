// lib/email/mailVars.ts
// Variabelen voor de buyback-mails in de Microforce-huisstijl (29/11/2026).
// Zuivere functies zonder databank: de templates (buyback_email_templates) bevatten de teksten per taal,
// dit bestand levert de stukjes die per klant verschillen (prijs, datum, winkel, uitbetaling, links).

export type MailLang = "nl" | "fr" | "en";

export function normLang(value?: string | null): MailLang {
  const l = String(value || "nl").split("-")[0].toLowerCase();
  return l === "fr" || l === "en" ? l : "nl";
}

const SITE = "https://microforce.be";

/** Prijs zonder ",00": €460, €460,50 (NL/FR) of €460.50 (EN). */
export function formatPrice(cents?: number | null, lang: MailLang = "nl"): string {
  if (typeof cents !== "number" || !Number.isFinite(cents)) return "";
  const whole = cents % 100 === 0;
  const n = new Intl.NumberFormat(lang === "en" ? "en-GB" : "nl-BE", {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(cents / 100);
  return `€${n}`;
}

/** Datum als "9 december" / "9 décembre" / "9 December" (Brusselse tijd). */
export function formatDate(date: Date, lang: MailLang = "nl"): string {
  const locale = lang === "fr" ? "fr-BE" : lang === "en" ? "en-GB" : "nl-BE";
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", timeZone: "Europe/Brussels" }).format(date);
}

/** Prijsgarantie: 10 dagen na de aanvraag. */
export function deadlineDate(createdAt?: string | Date | null): Date {
  const start = createdAt ? new Date(createdAt) : new Date();
  const base = Number.isNaN(start.getTime()) ? new Date() : start;
  return new Date(base.getTime() + 10 * 24 * 60 * 60 * 1000);
}

// Verkooppagina's per categorie (handle per taal), voor het stappenplan "klaarmaken".
const SELL_PAGES: Record<string, Record<MailLang, string>> = {
  "iphone": { nl: "iphone-verkopen", fr: "vendre-iphone", en: "sell-iphone" },
  "macbook": { nl: "macbook-verkopen", fr: "vendre-macbook", en: "sell-macbook" },
  "ipad": { nl: "ipad-verkopen", fr: "vendre-ipad", en: "sell-ipad" },
  "samsung": { nl: "samsung-verkopen", fr: "vendre-samsung", en: "sell-samsung" },
  "apple watch": { nl: "apple-watch-verkopen", fr: "vendre-apple-watch", en: "sell-apple-watch" },
  "imac": { nl: "imac-verkopen", fr: "vendre-imac", en: "sell-imac" },
  "mac mini": { nl: "mac-mini-verkopen", fr: "vendre-mac-mini", en: "sell-mac-mini" },
};

function prefix(lang: MailLang) {
  return lang === "nl" ? SITE : `${SITE}/${lang}`;
}

export function prepUrl(category: string | null | undefined, lang: MailLang): string {
  const page = SELL_PAGES[String(category || "").trim().toLowerCase()];
  return page ? `${prefix(lang)}/pages/${page[lang]}#klaarmaken` : `${prefix(lang)}/pages/buyback`;
}

export function sellUrl(lang: MailLang): string {
  return `${prefix(lang)}/pages/buyback`;
}

const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
// Volledige dagnamen (Olivier 10/12: "Ma–vr" lezen sommigen als "alleen maandag en vrijdag").
const DAY_NAMES: Record<MailLang, string[]> = {
  nl: ["maandag", "dinsdag", "woensdag", "donderdag", "vrijdag", "zaterdag", "zondag"],
  fr: ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"],
  en: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
};
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
function dayRange(from: number, to: number, lang: MailLang): string {
  const n = DAY_NAMES[lang];
  if (from === to) return cap(n[from]);
  if (to === from + 1) return cap(lang === "fr" ? `${n[from]} et ${n[to]}` : lang === "en" ? `${n[from]} and ${n[to]}` : `${n[from]} en ${n[to]}`);
  return lang === "fr" ? `Du ${n[from]} au ${n[to]}` : lang === "en" ? `${n[from]} to ${n[to]}` : `${cap(n[from])} tot en met ${n[to]}`;
}
const CLOSED: Record<MailLang, string> = { nl: "gesloten", fr: "fermé", en: "closed" };

/** Openingsuren gegroepeerd: "Maandag tot en met vrijdag 10:00–18:30 · Zaterdag 10:00–17:00 · Zondag gesloten". */
export function formatHours(hours: Record<string, string> | null | undefined, lang: MailLang): string {
  if (!hours || typeof hours !== "object") return "";
  const groups: Array<{ from: number; to: number; value: string }> = [];
  DAYS.forEach((d, i) => {
    const value = String(hours[d] ?? "").trim().replace("-", "–");
    const last = groups[groups.length - 1];
    if (last && last.value === value && last.to === i - 1) last.to = i;
    else groups.push({ from: i, to: i, value });
  });
  return groups
    .map((g) => {
      const label = dayRange(g.from, g.to, lang);
      return `${label} ${g.value || CLOSED[lang]}`;
    })
    .join(" · ");
}

export function escapeHtml(s: string): string {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export type ShopInfo = {
  name?: string | null;
  address1?: string | null;
  zip?: string | null;
  city?: string | null;
  opening_hours?: Record<string, string> | null;
};

/** Winkelkaart met adres, uren en groene knop Route (Google Maps). */
// Winkel met alleen naam en openingsuren, zonder routeknop (Olivier 10/12: toestel ophalen na afkeuring).
export function shopInfoCard(shop: ShopInfo, lang: MailLang): string {
  if (!shop?.name) return "";
  const hours = formatHours(shop.opening_hours, lang);
  const label = lang === "fr" ? "Heures d’ouverture" : lang === "en" ? "Opening hours" : "Openingsuren";
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #dde5ec;border-radius:14px;"><tr><td style="padding:16px 18px;">` +
    `<div style="font-size:16px;font-weight:bold;color:#0b1f33;">${escapeHtml(shop.name)}</div>` +
    (hours ? `<div style="font-size:13px;color:#4a5b6b;margin-top:8px;">${label}</div><div style="font-size:14px;color:#4a5b6b;line-height:1.6;">${escapeHtml(hours).split(" · ").join("<br>")}</div>` : "") +
    `</td></tr></table>`;
}

export function shopCard(shop: ShopInfo, lang: MailLang): string {
  if (!shop?.name) return "";
  const address = [shop.address1, [shop.zip, shop.city].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  const hours = formatHours(shop.opening_hours, lang);
  const route = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
    [shop.name, address].filter(Boolean).join(", ")
  )}`;
  const label = lang === "fr" ? "Itinéraire" : lang === "en" ? "Directions" : "Route";
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #dde5ec;border-radius:14px;"><tr><td style="padding:16px 18px;">` +
    `<div style="font-size:16px;font-weight:bold;color:#0b1f33;">${escapeHtml(shop.name)}</div>` +
    (address ? `<div style="font-size:14px;color:#4a5b6b;margin:4px 0 10px;">${escapeHtml(address)}</div>` : "") +
    (hours ? `<div style="font-size:14px;color:#4a5b6b;line-height:1.6;">${escapeHtml(hours)}</div>` : "") +
    `</td><td align="right" valign="middle" style="padding:16px 18px;"><a href="${route}" style="display:inline-block;background:#178040;color:#ffffff;text-decoration:none;font-weight:bold;font-size:15px;padding:12px 18px;border-radius:10px;">${label}</a></td></tr></table>`;
}

export function trackingBlock(url: string | null | undefined, lang: MailLang): string {
  if (!url) return "";
  const label = lang === "fr" ? "Suivre votre colis ›" : lang === "en" ? "Track your parcel ›" : "Volg je pakket ›";
  return `<a href="${escapeHtml(url)}" style="color:#0a6fae;font-weight:bold;text-decoration:none;font-size:15px;">${label}</a>`;
}

/** IBAN met alleen de laatste 4 cijfers zichtbaar. */
export function maskIban(iban?: string | null): string {
  const s = String(iban || "").replace(/\s+/g, "").toUpperCase();
  if (s.length < 8) return "";
  return `${s.slice(0, 2)}•• •••• •••• ${s.slice(-4)}`;
}

type PayoutInput = { wants_voucher?: boolean | null; iban?: string | null; price: string };

export function payoutTexts(p: PayoutInput, lang: MailLang) {
  const iban = maskIban(p.iban);
  if (p.wants_voucher) {
    return {
      nl: {
        payout_label: "Uitbetaling: tegoedbon (+5%)",
        payout_promise: `ontvang je meteen je tegoedbon van ${p.price}`,
        payout_detail: `Je tegoedbon van ${p.price} krijg je in een aparte mail. Je gebruikt hem online of in onze winkels.`,
        payout_done: `Je tegoedbon van ${p.price} is klaar om te gebruiken.`,
        step4: "Tegoedbon",
      },
      fr: {
        payout_label: "Paiement : bon d’achat (+5 %)",
        payout_promise: `vous recevez tout de suite votre bon d’achat de ${p.price}`,
        payout_detail: `Vous recevez votre bon d’achat de ${p.price} dans un e-mail séparé. Vous l’utilisez en ligne ou dans nos magasins.`,
        payout_done: `Votre bon d’achat de ${p.price} est prêt à être utilisé.`,
        step4: "Bon d’achat",
      },
      en: {
        payout_label: "Payout: store credit (+5%)",
        payout_promise: `you get your store credit of ${p.price} straight away`,
        payout_detail: `You will receive your store credit of ${p.price} in a separate e-mail. You can use it online or in our stores.`,
        payout_done: `Your store credit of ${p.price} is ready to use.`,
        step4: "Store credit",
      },
    }[lang];
  }
  return {
    nl: {
      payout_label: "Uitbetaling: overschrijving",
      payout_promise: `wordt ${p.price} binnen de 48 uur na ontvangst en goedkeuring naar jouw bank doorgestuurd`,
      payout_detail: `We storten ${p.price}${iban ? ` op je rekening ${iban}` : " op je rekening"}. Het geld wordt binnen de 48 uur naar jouw bank doorgestuurd.`,
      payout_done: `Je betaling van ${p.price} is geboekt en wordt binnen de 48 uur naar jouw bank doorgestuurd.`,
      step4: "Uitbetaling",
    },
    fr: {
      payout_label: "Paiement : virement",
      payout_promise: `${p.price} sera transmis à votre banque dans les 48 heures après réception et approbation`,
      payout_detail: `Nous versons ${p.price}${iban ? ` sur votre compte ${iban}` : " sur votre compte"}. L’argent sera transmis à votre banque dans les 48 heures.`,
      payout_done: `Votre paiement de ${p.price} est enregistré et sera transmis à votre banque dans les 48 heures.`,
      step4: "Paiement",
    },
    en: {
      payout_label: "Payout: bank transfer",
      payout_promise: `${p.price} will be sent to your bank within 48 hours of receipt and approval`,
      payout_detail: `We transfer ${p.price}${iban ? ` to your account ${iban}` : " to your account"}. The money will be sent to your bank within 48 hours.`,
      payout_done: `Your payment of ${p.price} has been booked and will be sent to your bank within 48 hours.`,
      step4: "Payout",
    },
  }[lang];
}

export function step2Label(deliveryMethod: string | null | undefined, lang: MailLang): string {
  const ship = deliveryMethod === "ship";
  if (lang === "fr") return ship ? "Envoi" : "Dépôt";
  if (lang === "en") return ship ? "Send" : "Drop off";
  return ship ? "Opsturen" : "Binnenbrengen";
}

export function cancelReasonLine(reason: string | null | undefined, lang: MailLang): string {
  if (!reason) return "";
  const label = lang === "fr" ? "Raison" : lang === "en" ? "Reason" : "Reden";
  const sep = lang === "fr" ? " : " : ": ";
  const text = escapeHtml(reason).replace(/[.!?]+$/, "");
  return `${label}${sep}${text}.`;
}

/** Toestelnaam zoals "iPhone 17 256 GB" (TB vanaf 1000 GB, FR Go/To). */
export function deviceLabel(model?: string | null, variant?: string | null, capacityGb?: number | null, lang: MailLang = "nl"): string {
  const parts = [model, variant].map((x) => String(x || "").trim()).filter(Boolean);
  if (typeof capacityGb === "number" && capacityGb > 0) {
    const tb = capacityGb >= 1000;
    const n = tb ? Math.round(capacityGb / (capacityGb % 1024 === 0 ? 1024 : 1000)) : capacityGb;
    const unit = lang === "fr" ? (tb ? "To" : "Go") : tb ? "TB" : "GB";
    parts.push(`${n} ${unit}`);
  }
  return parts.join(" ");
}

/** Sleutels om te proberen, in volgorde. "new" splitst in new_dropoff / new_ship met terugval op "new". */
export function templateKeys(status: string, deliveryMethod?: string | null): string[] {
  if (status === "new") {
    const d = deliveryMethod === "ship" ? "new_ship" : deliveryMethod === "dropoff" || deliveryMethod === "store" ? "new_dropoff" : null;
    return d ? [d, "new"] : ["new"];
  }
  // Olivier 10/12: geen bewijs van eigendom → ophalen in de winkel of terugsturen.
  if (status === "check_failed_ownership") {
    const d = deliveryMethod === "ship" ? "check_failed_ownership_ship" : "check_failed_ownership_dropoff";
    return [d, status];
  }
  return [status];
}

// Welke vergrendeling de klant moet uitzetten, volgens het soort toestel (29/11/2026, Olivier).
export function lockTexts(category: string | null | undefined, lang: MailLang) {
  const c = String(category || "").toLowerCase();
  const kind = c.includes("samsung") ? "android" : c ? "apple" : "any";
  const T = {
    nl: {
      apple: ["Zet Zoek mijn uit, meld je af van je Apple Account en wis het toestel.", "Zoek mijn of een beheerprofiel"],
      android: ["Verwijder je Google- en Samsung-account en zet het toestel terug naar de fabrieksinstellingen.", "je Google-account, je Samsung-account of een beheerprofiel"],
      any: ["Zet Zoek mijn of je Google-account uit, meld je af en wis het toestel.", "Zoek mijn, je Google-account of een beheerprofiel"],
    },
    fr: {
      apple: ["Désactivez Localiser, déconnectez-vous de votre compte Apple et effacez l’appareil.", "Localiser ou un profil de gestion"],
      android: ["Supprimez vos comptes Google et Samsung et réinitialisez l’appareil.", "votre compte Google, votre compte Samsung ou un profil de gestion"],
      any: ["Désactivez Localiser ou votre compte Google, déconnectez-vous et effacez l’appareil.", "Localiser, votre compte Google ou un profil de gestion"],
    },
    en: {
      apple: ["Turn off Find My, sign out of your Apple Account and erase the device.", "Find My or a management profile"],
      android: ["Remove your Google and Samsung accounts and reset the device to factory settings.", "your Google account, Samsung account or a management profile"],
      any: ["Turn off Find My or your Google account, sign out and erase the device.", "Find My, your Google account or a management profile"],
    },
  } as const;
  const [lock_step, lock_check] = T[lang][kind];
  return { lock_step, lock_check };
}
