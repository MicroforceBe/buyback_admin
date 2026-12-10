// app/admin/leads/actions.ts

"use server";
import { parseSkuSearch, escapeSkuSearchPattern, matchesSkuExclusions } from '@/lib/skuSearch';
import { getLeadStatusIssues } from '@/lib/leadDeviceValidation';
import { requireAccess } from '@/lib/security/access';


import { redirect } from "next/navigation";
import { supabaseAdmin as supabaseAdminExport } from "@/lib/supabaseAdmin";
import { sendStatusUpdateMail } from "@/lib/email/sendStatusUpdateMail";
import type { BuybackStatus } from "@/lib/email/templates";
import { getCurrentAdminUser } from "@/lib/getCurrentAdminUser";
import { hasPermission } from "@/lib/adminPermissions";
import { getNotificationSettings } from "@/lib/buybackSettings";
import { sendFinanceBorderelMail } from "@/lib/email/sendFinanceBorderel";

// In sommige projecten exporteert lib/supabaseAdmin een KLAAR client object,
// in andere een factory-functie. Deze helper vangt beide af.
function sbClient() {
  const anySb: any = supabaseAdminExport as any;
  return typeof anySb === "function" ? anySb() : anySb;
}

// Status in de leads
type Status = BuybackStatus;

// Toegestane statussen in de UI
const ALLOWED_STATUSES: Status[] = [
  "new",
  "label_created",
  "reminder_1_dropoff",
  "reminder_2_dropoff",
  "reminder_3_dropoff",
  "received_store",
  "reminder_1_ship",
  "reminder_2_ship",
  "reminder_3_ship",
  "shipment_received",
  "check_passed",
  "check_failed_technical",
  "check_failed_grading",
  "check_failed_ownership",
  "done",
  "cancelled",
];

function isAllowedStatus(v: string): v is Status {
  return ALLOWED_STATUSES.includes(v as Status);
}

// === Helper: converteer form-waarden naar boolean/null (voorkomt "Boolean('false')" valkuil) ===
function toBoolOrNull(v: unknown): boolean | null {
  if (v === true || v === "true" || v === "1" || v === 1 || v === "on") return true;
  if (v === false || v === "false" || v === "0" || v === 0 || v === "") return false;
  return null;
}

/** Kleine helpers voor Sendcloud */
function scAuthHeader() {
  const pub = process.env.SENDCLOUD_PUBLIC_KEY || "";
  const sec = process.env.SENDCLOUD_SECRET_KEY || "";
  const token = Buffer.from(`${pub}:${sec}`).toString("base64");
  return `Basic ${token}`;
}

type CreateLabelResult = {
  tracking_code?: string | null;
  tracking_url?: string | null;
  label_pdf_url?: string | null;
};

/** Normaliseer land naar ISO-2 (BE/NL/…) en verwijder diacritics */
function normalizeCountryIso2(input?: string | null): string | null {
  if (!input) return null;
  const raw = input.trim().toLowerCase();
  const ascii = raw.normalize("NFD").replace(/\p{Diacritic}/gu, "");
  const map: Record<string, string> = {
    be: "BE",
    belgium: "BE",
    belgie: "BE",
    "belgië": "BE",
    belgique: "BE",
    nl: "NL",
    nederland: "NL",
    netherlands: "NL",
    fr: "FR",
    france: "FR",
    frankrijk: "FR",
    de: "DE",
    germany: "DE",
    duitsland: "DE",
    deutschland: "DE",
    lu: "LU",
    luxembourg: "LU",
    luxemburg: "LU",
    gb: "GB",
    uk: "GB",
    "united kingdom": "GB",
    "verenigd koninkrijk": "GB",
  };
  return map[raw] || map[ascii] || (raw.length === 2 ? raw.toUpperCase() : null);
}

/** Utility: trim -> undefined bij lege string */
function clean(s: unknown): string | undefined {
  const v = (s ?? "").toString().trim();
  return v ? v : undefined;
}

/** Default ship_with configuratie: bpost @home (bpost:athome-bpack24hpro) */
const DEFAULT_SHIP_WITH = {
  type: "shipping_option_code",
  properties: {
    shipping_option_code: "bpost:athome-bpack24hpro",
  },
} as const;

/**
 * Haal ship_with-object op uit env en normaliseer naar:
 *
 * {
 *   type: "shipping_option_code",
 *   properties: { shipping_option_code: "..." }
 * }
 */
function getShipWithObject(): any {
  const raw = process.env.SENDCLOUD_RETURN_SHIP_WITH_JSON;
  if (!raw) {
    console.warn(
      "[SENDCLOUD][V3 SHIPMENTS] SENDCLOUD_RETURN_SHIP_WITH_JSON not set; using default bpost:athome-bpack24hpro"
    );
    return DEFAULT_SHIP_WITH;
  }

  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") {
      console.error(
        "[SENDCLOUD][V3 SHIPMENTS] SENDCLOUD_RETURN_SHIP_WITH_JSON is not an object; using default bpost:athome-bpack24hpro"
      );
      return DEFAULT_SHIP_WITH;
    }

    const anyParsed: any = parsed;

    // Vorm 2: type + properties.shipping_option_code
    if (anyParsed.properties?.shipping_option_code) {
      return {
        type: anyParsed.type || "shipping_option_code",
        properties: {
          shipping_option_code: anyParsed.properties.shipping_option_code,
        },
      };
    }

    // Vorm 1: top-level shipping_option_code
    if (anyParsed.shipping_option_code) {
      return {
        type: anyParsed.type || "shipping_option_code",
        properties: {
          shipping_option_code: anyParsed.shipping_option_code,
        },
      };
    }

    console.error(
      "[SENDCLOUD][V3 SHIPMENTS] ship_with JSON has no shipping_option_code; using default bpost:athome-bpack24hpro"
    );
    return DEFAULT_SHIP_WITH;
  } catch (e: any) {
    console.error(
      "[SENDCLOUD][V3 SHIPMENTS] invalid JSON in SENDCLOUD_RETURN_SHIP_WITH_JSON:",
      e?.message || e,
      " -> using default bpost:athome-bpack24hpro"
    );
    return DEFAULT_SHIP_WITH;
  }
}

/** Haal jullie (ontvanger) adres uit env; vereist voor labels */
function getMerchantToAddress() {
  const to = {
    name:
      clean(process.env.SENDCLOUD_TO_NAME) ||
      clean(process.env.MAIL_BRAND_NAME) ||
      "Microforce Buyback",
    company_name:
      clean(process.env.SENDCLOUD_TO_COMPANY) ||
      clean(process.env.MAIL_BRAND_NAME) ||
      "Microforce Buyback",
    email: clean(process.env.SENDCLOUD_TO_EMAIL),
    telephone: clean(process.env.SENDCLOUD_TO_PHONE),
    address: clean(process.env.SENDCLOUD_TO_ADDRESS),
    house_number: clean(process.env.SENDCLOUD_TO_HOUSE_NUMBER),
    postal_code: clean(process.env.SENDCLOUD_TO_POSTAL_CODE),
    city: clean(process.env.SENDCLOUD_TO_CITY),
    country: (clean(process.env.SENDCLOUD_TO_COUNTRY) || "BE")?.toUpperCase(),
  };

  const missing: string[] = [];
  if (!to.address) missing.push("SENDCLOUD_TO_ADDRESS");
  if (!to.postal_code) missing.push("SENDCLOUD_TO_POSTAL_CODE");
  if (!to.city) missing.push("SENDCLOUD_TO_CITY");
  if (!to.country) missing.push("SENDCLOUD_TO_COUNTRY");

  return { to, missing };
}

/**
 * Maakt via Sendcloud Shipments API v3 een zending + label aan voor deze lead.
 */
async function createSendcloudLabel(after: any): Promise<CreateLabelResult> {
  try {
    if (!process.env.SENDCLOUD_PUBLIC_KEY || !process.env.SENDCLOUD_SECRET_KEY) {
      console.warn("[SENDCLOUD] ontbrekende API keys; skip label creation");
      return {};
    }

    const shipWith = getShipWithObject();
    if (!shipWith) {
      console.warn(
        "[SENDCLOUD][V3 SHIPMENTS] no ship_with object; skipping label creation"
      );
      return {};
    }

    const countryIso = normalizeCountryIso2(after.country) || "BE";

    const from_name =
      clean([after.first_name, after.last_name].filter(Boolean).join(" ")) ||
      clean(after.email) ||
      "Klant";
    const from_company_name = from_name;
    const from_address_line_1 = clean(
      [after.street, after.house_number].filter(Boolean).join(" ")
    );
    const from_postal_code = clean(after.postal_code);
    const from_city = clean(after.city);
    const from_country_code = countryIso?.toUpperCase();
    const from_email = clean(after.email);
    const from_phone_number = clean(after.phone);

    const { to, missing } = getMerchantToAddress();
    if (missing.length) {
      console.error(
        "[SENDCLOUD][V3 SHIPMENTS] ontbrekende TO omgevingvariabelen:",
        missing.join(", ")
      );
      return {};
    }

    const to_address_line_1 = [to.address, to.house_number].filter(Boolean).join(" ");

    const fromMissing: string[] = [];
    if (!from_address_line_1) fromMissing.push("from_address.address_line_1");
    if (!from_city) fromMissing.push("from_address.city");
    if (!from_postal_code) fromMissing.push("from_address.postal_code");
    if (!from_country_code) fromMissing.push("from_address.country_code");

    const toMissing: string[] = [];
    if (!to_address_line_1) toMissing.push("to_address.address_line_1");
    if (!to.city) toMissing.push("to_address.city");
    if (!to.postal_code) toMissing.push("to_address.postal_code");
    if (!to.country) toMissing.push("to_address.country_code");

    const externalRef: string =
      (after as any).order_code ||
      String((after as any).orderId || (after as any).id || "");

    console.info("[SENDCLOUD][V3 SHIPMENTS] create shipment start", {
      order_number: externalRef,
      to_country: to.country || null,
      country: from_country_code,
      hasKeys:
        !!process.env.SENDCLOUD_PUBLIC_KEY && !!process.env.SENDCLOUD_SECRET_KEY,
      from_missing: fromMissing,
      to_missing: toMissing,
    });

    if (fromMissing.length || toMissing.length) {
      console.error("[SENDCLOUD][V3 SHIPMENTS] ontbrekende adresvelden:", {
        fromMissing,
        toMissing,
      });
      return {};
    }

    const weight = {
      value: 0.5,
      unit: "kg",
    };

    const payload: any = {
      from_address: {
        name: from_name,
        company_name: from_company_name,
        email: from_email,
        phone_number: from_phone_number,
        address_line_1: from_address_line_1,
        postal_code: from_postal_code,
        city: from_city,
        country_code: from_country_code,
      },

      to_address: {
        name: to.name,
        company_name: to.company_name,
        email: to.email,
        phone_number: to.telephone,
        address_line_1: to_address_line_1,
        postal_code: to.postal_code,
        city: to.city,
        country_code: to.country,
      },

      ship_with: shipWith,

      parcels: [
        {
          weight,
        },
      ],

      order_number: externalRef,
      external_reference: externalRef,
      reference: externalRef,
      external_order_id: externalRef,
      label_notes: externalRef ? `Buyback ${externalRef}` : "BUYBACK",
    };

    const resp = await fetch("https://panel.sendcloud.sc/api/v3/shipments/announce", {
      method: "POST",
      headers: {
        Authorization: scAuthHeader(),
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(payload),
    });

    const rawText = await resp.text().catch(() => "");
    console.info("[SENDCLOUD][V3 SHIPMENTS] raw response", {
      status: resp.status,
      ok: resp.ok,
      bodySnippet: rawText.slice(0, 1000),
    });

    if (!resp.ok) {
      console.error(
        "[SENDCLOUD][V3 SHIPMENTS] create shipment failed",
        resp.status,
        rawText
      );
      return {};
    }

    let data: any = {};
    try {
      data = rawText ? JSON.parse(rawText) : {};
    } catch (e: any) {
      console.error(
        "[SENDCLOUD][V3 SHIPMENTS] response is not valid JSON:",
        e?.message || e
      );
      return {};
    }

    const d: any = (data as any)?.data ?? data;

    const firstParcel: any =
      d?.parcels?.[0] ??
      d?.parcel ??
      d?.shipment?.parcels?.[0] ??
      d?.shipments?.[0]?.parcels?.[0] ??
      null;

    const trackingNumber: string | null =
      d?.tracking_number ??
      d?.parcel?.tracking_number ??
      firstParcel?.tracking_number ??
      null;

    const trackingUrlFromApi: unknown =
      d?.tracking_url ??
      d?.parcel?.tracking_url ??
      firstParcel?.tracking_url ??
      null;

    const trackingUrl: string | null =
      typeof trackingUrlFromApi === "string" ? trackingUrlFromApi : null;

    const docsArray: any[] =
      d?.documents ??
      d?.parcel?.documents ??
      (firstParcel?.documents as any[]) ??
      [];

    let labelPdfUrl: string | null = null;
    let parcelIdForLabel: string | null = null;

    if (Array.isArray(docsArray)) {
      const labelDoc = docsArray.find(
        (doc) => doc && doc.type === "label" && typeof doc.link === "string"
      );
      if (labelDoc) {
        const link = String(labelDoc.link);
        const m = link.match(/parcels\/(\d+)\/documents\/label/);
        if (m) {
          parcelIdForLabel = m[1];
        }
        labelPdfUrl = link;
      }
    }

    console.info("[SENDCLOUD][V3 SHIPMENTS] parsed result", {
      trackingNumber,
      hasLabelPdf: !!parcelIdForLabel || !!labelPdfUrl,
    });

    return {
      tracking_code: trackingNumber,
      tracking_url: trackingUrl,
      label_pdf_url: parcelIdForLabel ?? labelPdfUrl,
    };
  } catch (e: any) {
    console.error("[SENDCLOUD][V3 SHIPMENTS] exception", e?.message || e);
    return {};
  }
}

/**
 * Probeer een bestaand shipment te vinden in Sendcloud op basis van externe referentie (order_code).
 * We proberen query params, en filteren defensief client-side in de response.
 */
async function findExistingSendcloudShipmentByRef(
  externalRef: string
): Promise<CreateLabelResult | null> {
  try {
    if (!process.env.SENDCLOUD_PUBLIC_KEY || !process.env.SENDCLOUD_SECRET_KEY) {
      console.warn("[SENDCLOUD] ontbrekende API keys; skip find existing shipment");
      return null;
    }
    if (!externalRef) return null;

    const url = new URL("https://panel.sendcloud.sc/api/v3/shipments");
    url.searchParams.set("order_number", externalRef);
    url.searchParams.set("external_reference", externalRef);
    url.searchParams.set("reference", externalRef);

    const resp = await fetch(url.toString(), {
      method: "GET",
      headers: {
        Authorization: scAuthHeader(),
        Accept: "application/json",
      },
    });

    const rawText = await resp.text().catch(() => "");
    console.info("[SENDCLOUD][V3 SHIPMENTS] find existing raw response", {
      status: resp.status,
      ok: resp.ok,
      bodySnippet: rawText.slice(0, 1000),
    });

    if (!resp.ok) return null;

    let data: any = {};
    try {
      data = rawText ? JSON.parse(rawText) : {};
    } catch (e: any) {
      console.error(
        "[SENDCLOUD][V3 SHIPMENTS] find existing response is not valid JSON:",
        e?.message || e
      );
      return null;
    }

    const list: any[] = Array.isArray(data?.data)
      ? data.data
      : Array.isArray(data)
      ? data
      : Array.isArray(data?.shipments)
      ? data.shipments
      : [];

    if (!Array.isArray(list) || list.length === 0) return null;

    const found = list.find((s: any) => {
      const refs = [
        s?.order_number,
        s?.external_reference,
        s?.reference,
        s?.external_order_id,
      ]
        .filter(Boolean)
        .map((x: any) => String(x));
      return refs.includes(externalRef);
    });

    if (!found) return null;

    const d: any = found;
    const firstParcel: any = d?.parcels?.[0] ?? d?.parcel ?? null;

    const trackingNumber: string | null =
      d?.tracking_number ??
      d?.parcel?.tracking_number ??
      firstParcel?.tracking_number ??
      null;

    const trackingUrlFromApi: unknown =
      d?.tracking_url ??
      d?.parcel?.tracking_url ??
      firstParcel?.tracking_url ??
      null;

    const trackingUrl: string | null =
      typeof trackingUrlFromApi === "string" ? trackingUrlFromApi : null;

    const docsArray: any[] =
      d?.documents ??
      d?.parcel?.documents ??
      (firstParcel?.documents as any[]) ??
      [];

    let labelPdfUrl: string | null = null;
    let parcelIdForLabel: string | null = null;

    if (Array.isArray(docsArray)) {
      const labelDoc = docsArray.find(
        (doc) => doc && doc.type === "label" && typeof doc.link === "string"
      );
      if (labelDoc) {
        const link = String(labelDoc.link);
        const m = link.match(/parcels\/(\d+)\/documents\/label/);
        if (m) parcelIdForLabel = m[1];
        labelPdfUrl = link;
      }
    }

    console.info("[SENDCLOUD][V3 SHIPMENTS] existing shipment found", {
      externalRef,
      trackingNumber,
      hasLabelPdf: !!parcelIdForLabel || !!labelPdfUrl,
    });

    if (!trackingNumber && !trackingUrl && !parcelIdForLabel && !labelPdfUrl) {
      return null;
    }

    return {
      tracking_code: trackingNumber,
      tracking_url: trackingUrl,
      label_pdf_url: parcelIdForLabel ?? labelPdfUrl,
    };
  } catch (e: any) {
    console.error("[SENDCLOUD][V3 SHIPMENTS] find existing exception", e?.message || e);
    return null;
  }
}

/**
 * Server action om opnieuw een label + tracking op te halen
 * en opnieuw de statusmail voor 'label_created' te sturen.
 */
export async function resyncSendcloudLabelAction(formData: FormData) {
  await requireAccess('leads', 'write', false);

  const adminUser = await getCurrentAdminUser();
  if (!hasPermission(adminUser, "leads", "write")) {
    redirect(`/admin/leads?msg=${encodeURIComponent("forbidden:no_permission")}`);
  }

  const id = String(formData.get("id") || "").trim();
  if (!id) {
    redirect(`/admin/leads?msg=${encodeURIComponent("missing_id")}`);
  }

  const sb = sbClient();

  const { data: lead, error } = await sb
    .from("buyback_leads")
    .select(
      [
        "id",
        "status",
        "email",
        "first_name",
        "last_name",
        "order_code",
        "model",
        "capacity_gb",
        "variant",
        "final_price_cents",
        "wants_voucher",
        "iban",
        "delivery_method",
        "shop_location",
        "shop_id",
        "questions_answers_html",
        "language",
        "final_price_with_voucher_cents",
        "created_at",
        "street",
        "house_number",
        "postal_code",
        "city",
        "country",
        "phone",
        "tracking_code",
        "tracking_url",
        "label_pdf_url",
        "cancel_reason",
      ].join(",")
    )
    .eq("id", id)
    .maybeSingle();

  if (error || !lead) {
    redirect(
      `/admin/leads?msg=${encodeURIComponent(
        `resync_not_found:${error?.message || "no_lead"}`
      )}`
    );
  }

  if ((lead as any).delivery_method !== "ship") {
    redirect(`/admin/leads?msg=${encodeURIComponent("resync_not_ship_lead")}`);
  }

  const externalRef: string =
    (lead as any).order_code ||
    String((lead as any).orderId || (lead as any).id || "");

  console.info("[LEADS][RESYNC] attempting Sendcloud lookup by reference", {
    externalRef,
  });
  const existing = await findExistingSendcloudShipmentByRef(externalRef);

  let made: CreateLabelResult = existing ?? {};
  if (!existing) {
    console.info("[LEADS][RESYNC] no existing shipment found; attempting label creation");
    made = await createSendcloudLabel(lead);
  }

  let tracking_code: string | null =
    made.tracking_code ?? (lead as any).tracking_code ?? null;
  let tracking_url: string | null =
    made.tracking_url ?? (lead as any).tracking_url ?? null;
  let label_pdf_url: string | null =
    made.label_pdf_url ?? (lead as any).label_pdf_url ?? null;

  const hasLabelNow = Boolean(tracking_code || tracking_url || label_pdf_url);

  if (hasLabelNow) {
    const { error: trackErr } = await sb
      .from("buyback_leads")
      .update({ tracking_code, tracking_url, label_pdf_url })
      .eq("id", id);

    if (trackErr) {
      console.error("[LEADS][RESYNC] tracking upsert failed:", trackErr.message);
    } else {
      console.info("[LEADS][RESYNC] tracking stored OK");
    }
  } else {
    console.warn("[LEADS][RESYNC] no label created/found (no tracking/label returned)", {
      externalRef,
    });
  }

  if (lead.email && hasLabelNow) {
    try {
      await sendStatusUpdateMail({
        to: (lead as any).email,
        first_name: (lead as any).first_name,
        last_name: (lead as any).last_name,
        order_code: (lead as any).order_code,
        status: "label_created",
        language: (lead as any).language || "nl",
        model: (lead as any).model,
        capacity_gb: (lead as any).capacity_gb,
        variant: (lead as any).variant ?? null,
        final_price_cents:
          (lead as any).wants_voucher && typeof (lead as any).final_price_with_voucher_cents === "number"
            ? (lead as any).final_price_with_voucher_cents
            : (lead as any).final_price_cents,
        wants_voucher: (lead as any).wants_voucher ?? null,
        created_at: (lead as any).created_at ?? null,
        iban: (lead as any).iban ?? null,
        delivery_method: (lead as any).delivery_method,
        shop_location: (lead as any).shop_location,
        shop_address1: null,
        shop_zip: null,
        shop_city: null,
        opening_hours: null,
        questions_answers_html: (lead as any).questions_answers_html ?? null,
        tracking_code: tracking_code ?? undefined,
        tracking_url: tracking_url ?? undefined,
        label_pdf_url: label_pdf_url ?? undefined,
        cancel_reason: (lead as any).cancel_reason ?? null,
      });
      console.info("[LEADS][RESYNC] status mail (label_created) sent");
    } catch (e: any) {
      console.error("[LEADS][RESYNC] sendStatusUpdateMail failed:", e?.message || e);
    }
  } else if (lead.email && !hasLabelNow) {
    console.warn("[LEADS][RESYNC] skipping status mail: no label/tracking created/found");
  }

  redirect(
    `/admin/leads?msg=${encodeURIComponent(
      hasLabelNow ? "resynced_label" : "resync_no_label"
    )}`
  );
}

/**
 * Eén action die ALLES kan updaten.
 */
export async function updateLeadInlineAction(formData: FormData) {
  await requireAccess('leads', 'write', false);

  const adminUser = await getCurrentAdminUser();
  if (!hasPermission(adminUser, "leads", "write")) {
    redirect(`/admin/leads?msg=${encodeURIComponent("forbidden:no_permission")}`);
  }

  const id = String(formData.get("id") || "").trim();
  if (!id) redirect(`/admin/leads?msg=${encodeURIComponent("missing_id")}`);

  const statusRaw = String(formData.get("status") ?? "").trim();

  const cancelReasonRaw = (formData.get("cancel_reason") as string | null) ?? "";
  const cancelOther = String(formData.get("cancel_reason_other") ?? "").trim().slice(0, 200);
  const cancelReason = cancelReasonRaw.trim() === "Andere reden" ? (cancelOther ? `Andere reden: ${cancelOther}` : null) : cancelReasonRaw.trim() || null;

  if (statusRaw) {
    if (!isAllowedStatus(statusRaw)) {
      redirect(`/admin/leads?msg=${encodeURIComponent(`invalid_status:${statusRaw}`)}`);
    }
    if (statusRaw === "cancelled" && !cancelReason) {
      redirect(`/admin/leads?msg=${encodeURIComponent("cancel_reason_required")}`);
    }
    // Olivier 3/12: alleen admin-gebruikers mogen een lead op "Geannuleerd" zetten.
    if (statusRaw === "cancelled" && (adminUser as any)?.role !== "admin") {
      redirect(`/admin/leads?msg=${encodeURIComponent("forbidden:cancel_admin_only")}`);
    }
  }

  const desired: Record<string, any> = {};

  if (statusRaw) {
    desired.status = statusRaw as Status;
  }

  const priceRaw = String(formData.get("final_price_eur") ?? "")
    .replace(",", ".")
    .trim();
  if (priceRaw) {
    const eur = Number(priceRaw);
    if (!Number.isFinite(eur) || eur < 0) {
      redirect(`/admin/leads?msg=${encodeURIComponent(`invalid_price:${priceRaw}`)}`);
    }
    const cents = Math.round(eur * 100);

    desired.final_price_cents = cents;
    desired.final_price_with_voucher_cents = cents;
  }

  const rawWantsVoucher = formData.get("wants_voucher");
  if (rawWantsVoucher !== null) {
    desired.wants_voucher = toBoolOrNull(rawWantsVoucher);
  }

  if (cancelReason !== null) {
    desired.cancel_reason = cancelReason;
  }

  const TEXT_FIELDS = [
    "customer_number",
    "iban",
    "first_name",
    "last_name",
    "street",
    "house_number",
    "postal_code",
    "city",
    "country",
    "phone",
    "sku",
    "imei_sn",
  ] as const;

  for (const k of TEXT_FIELDS) {
    const v = formData.get(k as string);
    if (typeof v === "string") {
      const trimmed = v.trim();
      desired[k] = trimmed === "" ? null : trimmed;
    }
  }

  const batteryRaw = formData.get("battery_percentage");
  if (typeof batteryRaw === "string") {
    const trimmed = batteryRaw.trim();
    if (trimmed === "") {
      desired.battery_percentage = null;
    } else {
      const n = Number(trimmed.replace(",", "."));
      desired.battery_percentage =
        Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n) : null;
    }
  }

  const usedPartsRaw = formData.get("used_parts_skus");
  if (typeof usedPartsRaw === "string") {
    const arr = usedPartsRaw
      .split(/[,\n;]/)
      .map((s) => s.trim())
      .filter(Boolean);

    desired.used_parts_skus = arr.length ? arr : null;
  }

  const sb = sbClient();

  const { data: before, error: selErr } = await sb
    .from("buyback_leads")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (selErr) {
    redirect(`/admin/leads?msg=${encodeURIComponent(`select_error:${selErr.message}`)}`);
  }
  if (!before) {
    redirect(`/admin/leads?msg=${encodeURIComponent("not_found")}`);
  }

  if ((before as any).status === "cancelled") {
    redirect(`/admin/leads?msg=${encodeURIComponent("already_cancelled")}`);
  }

  const patch: Record<string, any> = {};
  const ignoredEarly: string[] = [];
  for (const [k, v] of Object.entries(desired)) {
    if (Object.prototype.hasOwnProperty.call(before, k)) {
      patch[k] = v;
    } else if (typeof v !== "undefined") {
      ignoredEarly.push(k);
    }
  }

  // Validate saved/effective fields before events, updates or email side effects.
  const effectiveFields = { ...before, ...patch };
  const statusIssues = getLeadStatusIssues(String(patch.status ?? ''), effectiveFields);
  if (statusIssues.length) {
    redirect('/admin/leads?msg=lead_validation_failed&fields=' + encodeURIComponent(statusIssues.join(',')));
  }
  // Olivier 9/12: is er bewijs van eigendom gevraagd, dan pas Goedgekeurd of Afgewerkt na goedkeuring van dat bewijs.
  const proofStatus = (before as any).proof_status as string | null | undefined;
  if ((patch.status === 'check_passed' || patch.status === 'done') && proofStatus && proofStatus !== 'approved') {
    redirect(`/admin/leads?msg=${encodeURIComponent('proof_required')}`);
  }
  // Olivier 10/12: afkeuren zonder bewijs van eigendom alleen als het toestel binnen is en een gevraagd bewijs niet goedgekeurd is.
  if (patch.status === 'check_failed_ownership') {
    const prev = String((before as any).status ?? '');
    const inHouse = ['received_store', 'shipment_received', 'check_passed', 'check_failed_technical', 'check_failed_grading'].includes(prev);
    if (!inHouse) redirect(`/admin/leads?msg=${encodeURIComponent('proof_device_not_received')}`);
    if (!proofStatus || proofStatus === 'approved') redirect(`/admin/leads?msg=${encodeURIComponent('no_proof_not_requested')}`);
  }
  // Free text is allowed while processing a lead. Only the successful-check
  // transition requires an existing ERP SKU, including a SKU submitted together.
  const skuToCheck = patch.status === 'check_passed' ? effectiveFields.sku : null;
  if (typeof skuToCheck === 'string' && skuToCheck.trim()) {
    const { data: article, error: skuError } = await sb.from('erp_articles')
      .select('sku').eq('sku', skuToCheck.trim())
      .eq('missing_from_erp', false).eq('vat_margin', true).eq('refurbished_product', true).maybeSingle();
    if (skuError || !article) {
      redirect('/admin/leads?msg=lead_validation_failed&fields=' + (skuError ? 'sku_lookup_failed' : 'sku_invalid'));
    }
  }

  if (patch.status === "done") {
    const effectiveStatus = (patch.status ?? (before as any).status) as Status | null;
    const previousOrCurrentStatus = (before as any).status as Status | null;
    if (effectiveStatus === "done" && previousOrCurrentStatus !== "check_passed" && previousOrCurrentStatus !== "done") {
      redirect(
        `/admin/leads?msg=${encodeURIComponent("done_requires_check_passed_first")}`
      );
    }
  }

  // delivery_method automatisch synchroniseren op basis van status
  if (patch.status === "label_created") {
    const currentMethod = (before as any).delivery_method as string | null;
    if (Object.prototype.hasOwnProperty.call(before, "delivery_method")) {
      if (currentMethod !== "ship") {
        patch.delivery_method = "ship";
        console.info("[LEADS] delivery_method auto->ship (label_created)");
      }
    }
  }

  if (patch.status === "received_store") {
    const currentMethod = (before as any).delivery_method as string | null;
    if (Object.prototype.hasOwnProperty.call(before, "delivery_method")) {
      if (currentMethod !== "dropoff") {
        patch.delivery_method = "dropoff";
        console.info("[LEADS] delivery_method auto->dropoff (received_store)");
      }
    }
  }

  if (Object.keys(patch).length === 0) {
    const note = ignoredEarly.length ? ` (ignored:${ignoredEarly.join(",")})` : "";
    redirect(`/admin/leads?msg=${encodeURIComponent("nothing_to_update" + note)}`);
  }

  const nowIso = new Date().toISOString();
  const actor = (adminUser as any)?.email || (adminUser as any)?.id || "unknown";

  const existingHistory: any[] = Array.isArray((before as any).status_history)
    ? ((before as any).status_history as any[])
    : [];

  const historyToAppend: any[] = [];

  if (
    Object.prototype.hasOwnProperty.call(patch, "status") &&
    patch.status !== (before as any).status
  ) {
    historyToAppend.push({
      type: "status",
      at: nowIso,
      by: actor,
      from: (before as any).status ?? null,
      to: patch.status ?? null,
    });
  }

  if (
    Object.prototype.hasOwnProperty.call(patch, "final_price_cents") &&
    patch.final_price_cents !== (before as any).final_price_cents
  ) {
    historyToAppend.push({
      type: "price",
      at: nowIso,
      by: actor,
      from: (before as any).final_price_cents ?? null,
      to: patch.final_price_cents ?? null,
    });
  }

  const skuChanged =
    Object.prototype.hasOwnProperty.call(patch, "sku") &&
    patch.sku !== (before as any).sku;
  const imeiChanged =
    Object.prototype.hasOwnProperty.call(patch, "imei_sn") &&
    patch.imei_sn !== (before as any).imei_sn;
  const batteryChanged =
    Object.prototype.hasOwnProperty.call(patch, "battery_percentage") &&
    patch.battery_percentage !== (before as any).battery_percentage;
  const usedPartsChanged =
    Object.prototype.hasOwnProperty.call(patch, "used_parts_skus") &&
    JSON.stringify(patch.used_parts_skus ?? null) !==
      JSON.stringify((before as any).used_parts_skus ?? null);

  if (skuChanged || imeiChanged || batteryChanged || usedPartsChanged) {
    historyToAppend.push({
      type: "device",
      at: nowIso,
      by: actor,
      from_sku: (before as any).sku ?? null,
      to_sku: (patch.sku ?? (before as any).sku) ?? null,
      from_imei_sn: (before as any).imei_sn ?? null,
      to_imei_sn: (patch.imei_sn ?? (before as any).imei_sn) ?? null,
      from_battery_percentage: (before as any).battery_percentage ?? null,
      to_battery_percentage:
        (patch.battery_percentage ?? (before as any).battery_percentage) ?? null,
      from_used_parts_skus: (before as any).used_parts_skus ?? null,
      to_used_parts_skus:
        (patch.used_parts_skus ?? (before as any).used_parts_skus) ?? null,
    });
  }

  if (historyToAppend.length > 0) {
    patch.status_history = [...existingHistory, ...historyToAppend];
  }

  const returningCols = [
    "id",
    "status",
    "final_price_cents",
    "final_price_with_voucher_cents",
    "wants_voucher",
    "customer_number",
    "sku",
    "imei_sn",
    "iban",
    "first_name",
    "last_name",
    "street",
    "house_number",
    "postal_code",
    "city",
    "country",
    "phone",
    "email",
    "order_code",
    "model",
    "capacity_gb",
    "variant",
    "delivery_method",
    "shop_id",
    "shop_location",
    "created_at",
    "updated_at",
    "battery_percentage",
    "used_parts_skus",
    "tracking_code",
    "tracking_url",
    "label_pdf_url",
    "questions_answers_html",
    "cancel_reason",
    "status_history",
    "language",
  ].join(", ");

  const { data: after, error: updErr } = await sb
    .from("buyback_leads")
    .update(patch)
    .eq("id", id)
    .select(returningCols)
    .single();

  if (updErr) {
    redirect(`/admin/leads?msg=${encodeURIComponent(`update_error:${updErr.message}`)}`);
  }

  const prevStatus = (before as any)?.status as Status | undefined;
  const newStatus = ((patch.status as Status | undefined) ??
    (after as any)?.status) as Status | undefined;

  if (newStatus === 'done' && prevStatus !== 'done') {
    try {
      const { processTrustpilotRegistration } = await import('@/lib/trustpilotDelivery');
      await processTrustpilotRegistration(id);
    } catch {
      console.error('[TRUSTPILOT] Registration retained; delivery needs checking.');
    }
  }

  // Alle mailbare statussen
  const NOTIFY_STATUSES: BuybackStatus[] = [
    "received_store",
    "label_created",
    "reminder_1_dropoff",
    "reminder_2_dropoff",
    "reminder_3_dropoff",
    "reminder_1_ship",
    "reminder_2_ship",
    "reminder_3_ship",
    "shipment_received",
    "check_passed",
    "check_failed_technical",
    "check_failed_grading",
    "check_failed_ownership",
    "done",
    "cancelled",
  ];

  const statusChanged =
    !!newStatus &&
    newStatus !== prevStatus &&
    NOTIFY_STATUSES.includes(newStatus as BuybackStatus);

  if (statusChanged && after?.email) {
    try {
      let tracking_code: string | null | undefined =
        (after as any).tracking_code ?? null;
      let tracking_url: string | null | undefined =
        (after as any).tracking_url ?? null;
      let label_pdf_url: string | null | undefined =
        (after as any).label_pdf_url ?? null;

      if (newStatus === "label_created") {
        console.info("[LEADS] attempting Sendcloud label (label_created)");
        const made = await createSendcloudLabel(after);

        if (made.tracking_code || made.tracking_url || made.label_pdf_url) {
          tracking_code = made.tracking_code ?? tracking_code ?? null;
          tracking_url = made.tracking_url ?? tracking_url ?? null;
          label_pdf_url = made.label_pdf_url ?? label_pdf_url ?? null;

          const { error: trackErr } = await sb
            .from("buyback_leads")
            .update({ tracking_code, tracking_url, label_pdf_url })
            .eq("id", id);

          if (trackErr) {
            console.error("[LEADS][SENDCLOUD] tracking upsert failed:", trackErr.message);
          } else {
            console.info("[LEADS][SENDCLOUD] tracking stored OK");
          }
        } else {
          console.warn(
            "[LEADS][SENDCLOUD] label not created (no tracking/label returned)"
          );
        }
      }

      let shop_address1: string | null = null;
      let shop_zip: string | null = null;
      let shop_city: string | null = null;
      let opening_hours: Record<string, string> | null = null;

      if ((after as any).shop_id) {
        const { data: shop, error: shopErr } = await sb
          .from("buyback_shops")
          .select("name, address1, zip, city, opening_hours")
          .eq("id", (after as any).shop_id)
          .single();

        if (!shopErr && shop) {
          shop_address1 = shop.address1 ?? null;
          shop_zip = shop.zip ?? null;
          shop_city = shop.city ?? null;
          opening_hours = (shop.opening_hours as any) ?? null;
        }
      }

      await sendStatusUpdateMail({
        to: (after as any).email,
        first_name: (after as any).first_name,
        last_name: (after as any).last_name,
        order_code: (after as any).order_code,
        status: newStatus as BuybackStatus,
        language: (after as any).language || "nl",
        model: (after as any).model,
        capacity_gb: (after as any).capacity_gb,
        variant: (after as any).variant ?? null,
        final_price_cents:
          (after as any).wants_voucher && typeof (after as any).final_price_with_voucher_cents === "number"
            ? (after as any).final_price_with_voucher_cents
            : (after as any).final_price_cents,
        wants_voucher: (after as any).wants_voucher ?? null,
        created_at: (after as any).created_at ?? null,
        iban: (after as any).iban ?? null,
        delivery_method: (after as any).delivery_method,
        shop_location: (after as any).shop_location,
        shop_address1,
        shop_zip,
        shop_city,
        opening_hours,
        questions_answers_html: (after as any).questions_answers_html ?? null,
        tracking_code: tracking_code ?? undefined,
        tracking_url: tracking_url ?? undefined,
        label_pdf_url: label_pdf_url ?? undefined,
        cancel_reason: (after as any).cancel_reason ?? null,
      });

      const shouldSendFinance = newStatus === "check_passed" || newStatus === "done";
      if (shouldSendFinance) {
        const { finance_email, brand_name } = await getNotificationSettings();
        if (finance_email) {
          try {
            await sendFinanceBorderelMail({
              to: finance_email,
              status: newStatus === "check_passed" ? "check_passed" : "done",
              first_name: (after as any).first_name,
              last_name: (after as any).last_name,
              order_code: (after as any).order_code,
              email: (after as any).email,
              model: (after as any).model,
              capacity_gb: (after as any).capacity_gb,
              variant: (after as any).variant ?? null,
              sku: (after as any).sku ?? null,
              imei_sn: (after as any).imei_sn ?? null,
              final_price_cents: (after as any).final_price_cents,
              wants_voucher: (after as any).wants_voucher ?? null,
              iban: (after as any).iban ?? null,
              street: (after as any).street ?? null,
              house_number: (after as any).house_number ?? null,
              postal_code: (after as any).postal_code ?? null,
              city: (after as any).city ?? null,
              country: (after as any).country ?? null,
              phone: (after as any).phone ?? null,
              delivery_method: (after as any).delivery_method,
              shop_location: (after as any).shop_location,
              shop_address1,
              shop_zip,
              shop_city,
              opening_hours,
              tracking_code: tracking_code ?? undefined,
              tracking_url: tracking_url ?? undefined,
              label_pdf_url: label_pdf_url ?? undefined,
              customer_number: (after as any).customer_number ?? null,
              brand_name_override: brand_name,
              created_at: (after as any).created_at ?? null,
              done_at: (after as any).updated_at ?? null,
              battery_percentage: (after as any).battery_percentage ?? null,
              used_parts_skus: (after as any).used_parts_skus ?? null,
              questions_answers_html: (after as any).questions_answers_html ?? null,
            });
          } catch (e: any) {
            console.error("[LEADS][FINANCE] borderel mail failed:", e?.message || e);
          }
        } else {
          console.warn(
            "[LEADS][FINANCE] finance_email not configured; skipping borderel"
          );
        }
      }
    } catch (e: any) {
      console.error("[LEADS][MAIL] sendStatusMail failed:", e?.message || e);
    }
  }

  const setKeys = Object.keys(patch).sort();
  const ignoredFinal = Object.keys(desired).filter((k) => !setKeys.includes(k));
  const tagIgnored = ignoredFinal.length ? ` • ignored:${ignoredFinal.join(",")}` : "";
  const msg =
    `updated:${after?.status ?? "-"}•€${(((after as any)?.final_price_cents ?? 0) / 100).toFixed(2)}` +
    (setKeys.length ? ` • set:${setKeys.join(",")}` : "") +
    tagIgnored;

  redirect(`/admin/leads?msg=${encodeURIComponent(msg)}`);
}

export async function deleteLeadAction(formData: FormData) {
  await requireAccess('leads', 'write', false);

  const adminUser = await getCurrentAdminUser();
  if (!hasPermission(adminUser, "leads", "write")) {
    redirect(`/admin/leads?msg=${encodeURIComponent("forbidden:no_permission")}`);
  }

  const id = String(formData.get("id") || "").trim();
  if (!id) redirect(`/admin/leads?msg=${encodeURIComponent("missing_id")}`);

  const sb = sbClient();
  const { error } = await sb.from("buyback_leads").delete().eq("id", id);

  if (error) {
    redirect(`/admin/leads?msg=${encodeURIComponent(`delete_error:${error.message}`)}`);
  }

  redirect(`/admin/leads?msg=${encodeURIComponent("deleted")}`);
}


export async function searchLeadSkuAction(query: string) {
  await requireAccess('leads', 'write', false);
  const search = String(query ?? '').trim();
  if (search.length < 2 || search.length > 120) return [];
  const { included, excluded } = parseSkuSearch(search);
  const positiveSearch = included.join(' ');
  if (positiveSearch.length < 2) return [];
  type SkuRow = {sku: string; title: string | null; price_cents: number | null; vat_margin: boolean | null; inventory_qty: number | null};
  const base = (untitled = false) => {
    let request = sbClient().from('erp_articles')
      .select('sku,title,price_cents,vat_margin,inventory_qty')
      .eq('missing_from_erp', false).eq('vat_margin', true).eq('refurbished_product', true);
    if (untitled) return request.is('title', null);
    for (const term of excluded) request = request.not('title', 'ilike', '%' + escapeSkuSearchPattern(term) + '%');
    return request;
  };
  const titleSearch = () => {
    let request = base();
    // Each word must occur in the description, in any order.
    for (const term of included) request = request.ilike('title', '%' + escapeSkuSearchPattern(term) + '%');
    return request;
  };
  const fetchAll = async (makeRequest: () => any): Promise<SkuRow[]> => {
    const rows: SkuRow[] = [];
    const pageSize = 500;
    for (let offset = 0; ; offset += pageSize) {
      const result = await makeRequest().order('sku', { ascending: true }).range(offset, offset + pageSize - 1);
      if (result.error) throw new Error('Artikelen zoeken mislukt. Probeer opnieuw.');
      const page: SkuRow[] = result.data ?? [];
      rows.push(...page);
      if (page.length < pageSize) return rows;
    }
  };
  const requests = [fetchAll(titleSearch)];
  // A single word can also be an article code. Multiple words all refer to
  // the description; a code match must not bypass a missing description term.
  if (included.length === 1) {
    const codePattern = '%' + escapeSkuSearchPattern(included[0]) + '%';
    requests.unshift(fetchAll(() => base().ilike('sku', codePattern)));
    if (excluded.length) requests.push(fetchAll(() => base(true).ilike('sku', codePattern)));
  }
  const groups = await Promise.all(requests);
  const unique = new Map<string, {sku: string; title: string | null; price_cents: number | null; vat_margin: boolean | null; inventory_qty: number | null}>();
  for (const group of groups) for (const row of group) {
    if (row.sku && !unique.has(row.sku) && matchesSkuExclusions(row, excluded)) unique.set(row.sku, row);
  }
  return Array.from(unique.values());
}
