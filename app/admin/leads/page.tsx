import LocalDate from '@/app/admin/LocalDate';
import { userName } from "@/lib/userName";
import { requirePageAccess } from '@/lib/security/access';
// app/admin/leads/page.tsx
import Link from "next/link";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import {
  updateLeadInlineAction,
  deleteLeadAction,
  resyncSendcloudLabelAction,
} from "./actions";
import CustomerCell from "./CustomerCell";
import DeviceCell from "./DeviceCell";
import styles from "./leads.module.css";
import {getLeadLabelReadiness} from "./labelData";
import LeadStatusForm from "./LeadStatusForm";
import BookkeepingBlock from "./BookkeepingBlock";
import SkuAvailable from "./SkuAvailable";
import { leadValidationMessage } from "@/lib/leadDeviceValidation";
import { getCurrentAdminUser } from "@/lib/getCurrentAdminUser";
import { hasPermission } from "@/lib/adminPermissions";
import { redirect } from "next/navigation";
import { Instrument_Sans } from "next/font/google";
import { requestProofAction, proofShownInStoreAction, reviewProofAction } from "./proofActions";
import { PROOF_REJECT_REASONS } from "@/lib/leadProof";

const uiFont = Instrument_Sans({ subsets: ["latin"], weight: ["400", "500", "600", "700"], display: "swap" });

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

// Eén centrale status-union die matcht met je DB
type Status =
  | "new"
  | "label_created"
  | "reminder_1_dropoff"
  | "reminder_2_dropoff"
  | "reminder_3_dropoff"
  | "received_store"
  | "reminder_1_ship"
  | "reminder_2_ship"
  | "reminder_3_ship"
  | "shipment_received"
  | "check_passed"
  | "check_failed_technical"
  | "check_failed_grading"
  | "check_failed_ownership"
  | "done"
  | "cancelled";

const STATUS_OPTIONS: { value: Status; label: string }[] = [
  { value: "new", label: "Nieuw" },
  { value: "label_created", label: "Verzendlabel aangemaakt" },
  { value: "reminder_1_dropoff", label: "Reminder 1 Binnenbrengen" },
  { value: "reminder_2_dropoff", label: "Reminder 2 Binnenbrengen" },
  { value: "reminder_3_dropoff", label: "Reminder 3 Binnenbrengen" },
  { value: "received_store", label: "Ontvangen in de winkel" },
  { value: "reminder_1_ship", label: "Reminder 1 Opzenden" },
  { value: "reminder_2_ship", label: "Reminder 2 Opzenden" },
  { value: "reminder_3_ship", label: "Reminder 3 Opzenden" },
  { value: "shipment_received", label: "Zending ontvangen" },
  { value: "check_passed", label: "Goedgekeurd" },
  {
    value: "check_failed_technical",
    label: "Afgekeurd, technisch defect",
  },
  {
    value: "check_failed_grading",
    label: "Afgekeurd, gradering",
  },
  { value: "check_failed_ownership", label: "Afgekeurd, geen bewijs van eigendom" },
  { value: "done", label: "Afgewerkt" },
  { value: "cancelled", label: "Geannuleerd" },
];

async function getLeads(): Promise<Lead[]> {
  const { data, error } = await supabaseAdmin
    .from("buyback_leads")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(200);

  if (error) {
    console.error("Error fetching leads:", error);
    return [];
  }
  return (data ?? []) as Lead[];
}

type StatusHistoryEntry = {
  type?: string;
  at?: string;
  by?: string | null;
  from?: any;
  to?: any;
  from_sku?: string | null;
  to_sku?: string | null;
  from_imei_sn?: string | null;
  to_imei_sn?: string | null;
};

type Lead = {
  id: string;
  order_code: string | null;
  source?: string | null;
  created_at: string | null;

  // toestel
  model: string | null;
  capacity_gb: number | null;
  variant: string | null;
  questions_answers_html: string | null;
  sku: string | null;
  imei_sn: string | null;
  battery_percentage: number | null;
  used_parts_skus: string[] | null;

  // prijzen
  base_price_cents: number | null;
  final_price_cents: number | null;
  final_price_with_voucher_cents: number | null;

  // klant
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  customer_number: string | null;

  // levering
  delivery_method: "ship" | "dropoff" | null;
  shop_location: string | null;
  street: string | null;
  house_number: string | null;
  postal_code: string | null;
  city: string | null;
  country: string | null;

  // betaling
  iban: string | null;
  wants_voucher: boolean | null;

  // admin
  status: Status | null;
  admin_note: string | null;
  updated_at: string | null;

  // verzendlabel & tracking
  tracking_code?: string | null;
  tracking_url?: string | null;
  label_pdf_url?: string | null;

  // reden annulatie
  cancel_reason?: string | null;

  // status-history (JSONB)
  status_history?: StatusHistoryEntry[] | null;

  // herkomst (afgeleid kanaal)
  channel?: string | null;

  // bewijs van eigendom (Olivier 9/12)
  proof_status?: "requested" | "received" | "approved" | "rejected" | null;
  proof_requested_at?: string | null;
  proof_requested_by?: string | null;
  proof_files?: { path: string; name: string; size: number; type: string; uploaded_at: string; rejected?: boolean }[] | null;
  proof_declared_at?: string | null;
  proof_declared_name?: string | null;
  proof_in_store?: boolean | null;
  proof_reviewed_at?: string | null;
  proof_reviewed_by?: string | null;
  proof_note?: string | null;
  language?: string | null;
};

const PROOF_LABEL: Record<string, string> = {
  requested: "Bewijs gevraagd",
  received: "Bewijs nakijken",
  approved: "Bewijs ok",
  rejected: "Bewijs afgekeurd",
};
const NOTICES: Record<string, { tone: "ok" | "error"; text: string }> = {
  proof_requested: { tone: "ok", text: "Bewijs gevraagd. De verkoper kreeg een mail met de uploadlink." },
  proof_approved: { tone: "ok", text: "Bewijs goedgekeurd en de verkoper heeft een mail gekregen. De lead kan naar Goedgekeurd en Afgewerkt." },
  proof_rejected: { tone: "ok", text: "Bewijs afgekeurd. De verkoper kreeg een mail met de reden en een nieuwe uploadlink." },
  proof_required: { tone: "error", text: "Deze lead kan pas naar Goedgekeurd of Afgewerkt als het bewijs van eigendom goedgekeurd is." },
  no_proof_not_requested: { tone: "error", text: "Afkeuren zonder bewijs kan alleen als er een bewijs gevraagd is dat niet goedgekeurd is." },
  proof_device_not_received: { tone: "error", text: "Bewijs nog niet goedgekeurd: het toestel is nog niet binnen." },
  proof_serial_missing: { tone: "error", text: "Bewijs nog niet goedgekeurd: vul eerst het serienummer of IMEI van het toestel in." },
  proof_store_incomplete: { tone: "error", text: "Kies welk bewijs getoond werd, vink aan dat serienummer of IMEI overeenkomt en dat de verkoper de verklaring bevestigde." },
  proof_reject_reason_required: { tone: "error", text: "Kies een reden. Bij Andere reden schrijf je de tekst voor de klant zelf." },
  proof_not_received: { tone: "error", text: "Er is nog geen bewijs ontvangen om na te kijken." },
  proof_closed_lead: { tone: "error", text: "Bij een afgewerkte of geannuleerde lead kan je geen bewijs meer vragen." },
  proof_already_approved: { tone: "error", text: "Het bewijs van deze lead is al goedgekeurd." },
};

// Olivier 9/12: leads-pagina herwerkt. De flow van een lead als pijplijn bovenaan, die ook filtert.
type StageKey = "new" | "waiting" | "arrived" | "approved" | "done" | "failed" | "cancelled";
const STAGES: { key: StageKey; label: string; hint: string; statuses: Status[] }[] = [
  { key: "new", label: "Nieuw", hint: "Klantnummer en label of afspraak", statuses: ["new"] },
  { key: "waiting", label: "Wacht op toestel", hint: "Label verstuurd of klant komt langs", statuses: ["label_created", "reminder_1_dropoff", "reminder_2_dropoff", "reminder_3_dropoff", "reminder_1_ship", "reminder_2_ship", "reminder_3_ship"] },
  { key: "arrived", label: "Ontvangen", hint: "Toestel controleren", statuses: ["received_store", "shipment_received"] },
  { key: "approved", label: "Goedgekeurd", hint: "Uitbetalen en afwerken", statuses: ["check_passed"] },
];
// Afgewerkt (= uitbetaald) staat niet meer in de lijst of de pijplijn (Olivier 9/12), alleen via het statusfilter.
const DONE_STAGE = { key: "done" as StageKey, label: "Afgewerkt", statuses: ["done"] as Status[] };
const SIDE_STAGES: { key: StageKey; label: string; statuses: Status[] }[] = [
  { key: "failed", label: "Afgekeurd", statuses: ["check_failed_technical", "check_failed_grading", "check_failed_ownership"] },
  { key: "cancelled", label: "Geannuleerd", statuses: ["cancelled"] },
];
const stageOf = (s: Status | null | undefined): StageKey =>
  ([...STAGES, ...SIDE_STAGES, DONE_STAGE].find((x) => x.statuses.includes((s ?? "new") as Status))?.key ?? "new");
function ago(ts?: string | null) {
  if (!ts) return "";
  const h = (Date.now() - new Date(ts).getTime()) / 36e5;
  if (!Number.isFinite(h) || h < 0) return "";
  if (h < 1) return "net binnen";
  if (h < 24) return `${Math.floor(h)} u geleden`;
  const d = Math.floor(h / 24);
  return d === 1 ? "gisteren" : `${d} dagen geleden`;
}
const euro = (cents: number | null | undefined) =>
  cents == null ? "—" : new Intl.NumberFormat("nl-BE", { style: "currency", currency: "EUR", maximumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100);

type SearchParams = {
  msg?: string;
  fields?: string;
  q?: string;
  from?: string;
  to?: string;

  order?: string;
  customer?: string;
  model?: string;
  variant?: string;
  status?: string;
  method?: "ship" | "dropoff" | "";
  price_min?: string;
  price_max?: string;
  city?: string;
  shop?: string;
  voucher?: "yes" | "no" | "";
  stage?: string;
  late?: string;

  sort?: string;
  dir?: "asc" | "desc";
  page?: string;
  limit?: string;
};

function fmtDate(ts?: string | null) {
  if (!ts) return "—";
  try {
    return <LocalDate value={ts} withTime timeZone="Europe/Brussels"/>;
  } catch {
    return ts ?? "—";
  }
}

function qsWith(
  base: Record<string, string>,
  patch: Record<string, string | null | undefined>
) {
  const sp = new URLSearchParams(base);
  Object.entries(patch).forEach(([k, v]) => {
    if (v == null) sp.delete(k);
    else sp.set(k, v);
  });
  return `?${sp.toString()}`;
}

function overdueThresholdHours(status: Status | null | undefined): number | null {
  switch (status) {
    case "new":
      return 48;
    case "reminder_1_dropoff":
    case "reminder_1_ship":
      return 96;
    case "reminder_2_dropoff":
    case "reminder_2_ship":
    case "reminder_3_dropoff":
    case "reminder_3_ship":
      return 144;
    default:
      return null;
  }
}

function isStatusOverdue(
  status: Status | null | undefined,
  createdAt?: string | null
): boolean {
  const threshold = overdueThresholdHours(status);
  if (!threshold || !createdAt) return false;

  const createdMs = new Date(createdAt).getTime();
  if (!Number.isFinite(createdMs)) return false;

  const diffHours = (Date.now() - createdMs) / (1000 * 60 * 60);
  return diffHours >= threshold;
}

function hoursSinceCreated(createdAt?: string | null): number | null {
  if (!createdAt) return null;

  const createdMs = new Date(createdAt).getTime();
  if (!Number.isFinite(createdMs)) return null;

  const diffHours = (Date.now() - createdMs) / (1000 * 60 * 60);
  if (!Number.isFinite(diffHours) || diffHours < 0) return null;

  return Math.floor(diffHours);
}

export default async function LeadsPage({
  searchParams: incomingSearchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  await requirePageAccess('leads', false);
  const searchParams = await incomingSearchParams;

  const adminUser = await getCurrentAdminUser();

  if (!adminUser) {
    redirect("/admin/login?reason=not_logged_in");
  }

  if (!hasPermission(adminUser, "leads", "read")) {
    return (
      <div className="w-full p-6">
        <h1 className="text-2xl font-semibold mb-4">Leads</h1>
        <div className="p-3 bg-red-50 border border-red-200 rounded">
          <div className="text-red-700 font-medium">
            Je hebt geen rechten om deze pagina te bekijken.
          </div>
          <p className="text-xs text-red-600 mt-1">
            Vraag een beheerder om je &quot;leads&quot;-rechten aan te passen in
            de settings &gt; Users.
          </p>
        </div>
      </div>
    );
  }

  const canReadLeads = hasPermission(adminUser, "leads", "read");
  const canWriteLeads = hasPermission(adminUser, "leads", "write");
  const canFinalizeLeads = hasPermission(adminUser, "leads_finalize", "write");
  // Olivier 3/12: alleen admin-gebruikers mogen een lead annuleren.
  const canCancelLeads = (adminUser as any)?.role === "admin";

  if (!canReadLeads) {
    return (
      <div className="w-full p-6">
        <h1 className="text-2xl font-semibold mb-4">Leads</h1>
        <p className="text-sm text-gray-700">
          Je hebt geen rechten om deze pagina te bekijken.
        </p>
      </div>
    );
  }

  const q = (searchParams.q ?? "").trim();
  const from = (searchParams.from ?? "").trim();
  const to = (searchParams.to ?? "").trim();

  const order = (searchParams.order ?? "").trim();
  const customer = (searchParams.customer ?? "").trim();
  const modelF = (searchParams.model ?? "").trim();
  const variant = (searchParams.variant ?? "").trim();
  const statusF = (searchParams.status ?? "").trim();
  const method = (searchParams.method ?? "").trim() as "ship" | "dropoff" | "";
  const priceMin = (searchParams.price_min ?? "").trim();
  const priceMax = (searchParams.price_max ?? "").trim();
  const cityF = (searchParams.city ?? "").trim();
  const shop = (searchParams.shop ?? "").trim();
  const voucher = (searchParams.voucher ?? "").trim() as "yes" | "no" | "";
  const stageDef = [...STAGES, ...SIDE_STAGES].find((x) => x.key === (searchParams.stage ?? "").trim()) ?? null;
  const late = searchParams.late === "1";

  const sort = searchParams.sort ?? "created_at";
  const dir = (searchParams.dir ?? "desc") as "asc" | "desc";
  const page = Math.max(1, parseInt(searchParams.page ?? "1", 10) || 1);
  const limit = Math.min(
    200,
    Math.max(10, parseInt(searchParams.limit ?? "50", 10) || 50)
  );
  const offset = (page - 1) * limit;

  const defaultHideFinalStatuses = statusF === "" && !stageDef;

  const { data: shopRows, error: shopsErr } = await supabaseAdmin
    .from("buyback_shops")
    .select("id,name,city")
    .order("name", { ascending: true });

  const shops = (shopRows ?? []).map((s) => ({
    id: s.id as string,
    name: s.name as string,
    city: (s as any).city as string | null,
  }));

  const statusLabel = (s: Status | null | undefined) =>
    STATUS_OPTIONS.find((x) => x.value === s)?.label ?? "—";

  type Transition = {
    value: Status;
    label: string;
    ok: boolean;
    reason?: string;
  };

  function allowedTransitions(
    curr: Status | null | undefined,
    f: {
      customer_number?: string | null;
      sku?: string | null;
      imei_sn?: string | null;
      delivery_method?: "ship" | "dropoff" | null;
      proof_status?: string | null;
    }
  ): Transition[] {
    // Olivier 10/12: afkeuren zonder bewijs van eigendom kan zodra het toestel binnen is,
    // ook vanuit Goedgekeurd, zolang een gevraagd bewijs niet goedgekeurd is.
    const proofOpen = !!f.proof_status && f.proof_status !== "approved";
    const noProof: Transition = { value: "check_failed_ownership", label: "Afgekeurd, geen bewijs van eigendom", ok: proofOpen, reason: "Alleen als er een bewijs gevraagd is dat niet goedgekeurd is" };
    const hasCust = Boolean((f.customer_number ?? "").trim());
    const hasSKU = Boolean((f.sku ?? "").trim());
    const hasIMEI = Boolean((f.imei_sn ?? "").trim());
    const isDropoff = f.delivery_method === "dropoff";
    const isShip = f.delivery_method === "ship";

    switch (curr) {
      case "new": {
        const base: Transition[] = [
          {
            value: "cancelled",
            label: "Geannuleerd",
            ok: true,
          },
        ];

        if (isDropoff) {
          base.push(
            {
              value: "received_store",
              label: "Ontvangen in de winkel",
              ok: hasCust,
              reason: "Klantnummer vereist",
            },
            {
              value: "reminder_1_dropoff",
              label: "Reminder 1 Binnenbrengen",
              ok: hasCust,
              reason: "Klantnummer vereist",
            }
          );
        }

        if (isShip) {
          base.push({
            value: "label_created",
            label: "Verzendlabel aangemaakt",
            ok: hasCust,
            reason: "Klantnummer vereist",
          });
        }

        return base;
      }

      case "reminder_1_dropoff":
        return [
          {
            value: "reminder_2_dropoff",
            label: "Reminder 2 Binnenbrengen",
            ok: true,
          },
          {
            value: "received_store",
            label: "Ontvangen in de winkel",
            ok: true,
          },
          {
            value: "cancelled",
            label: "Geannuleerd",
            ok: true,
          },
        ];

      case "reminder_2_dropoff":
        return [
          {
            value: "reminder_3_dropoff",
            label: "Reminder 3 Binnenbrengen",
            ok: true,
          },
          {
            value: "received_store",
            label: "Ontvangen in de winkel",
            ok: true,
          },
          {
            value: "cancelled",
            label: "Geannuleerd",
            ok: true,
          },
        ];

      case "reminder_3_dropoff":
        return [
          {
            value: "received_store",
            label: "Ontvangen in de winkel",
            ok: true,
          },
          {
            value: "cancelled",
            label: "Geannuleerd",
            ok: true,
          },
        ];

      case "label_created":
        return [
          {
            value: "reminder_1_ship",
            label: "Reminder 1 Opzenden",
            ok: true,
          },
          {
            value: "shipment_received",
            label: "Zending ontvangen",
            ok: true,
          },
          {
            value: "cancelled",
            label: "Geannuleerd",
            ok: true,
          },
        ];

      case "reminder_1_ship":
        return [
          {
            value: "reminder_2_ship",
            label: "Reminder 2 Opzenden",
            ok: true,
          },
          {
            value: "shipment_received",
            label: "Zending ontvangen",
            ok: true,
          },
          {
            value: "cancelled",
            label: "Geannuleerd",
            ok: true,
          },
        ];

      case "reminder_2_ship":
        return [
          {
            value: "reminder_3_ship",
            label: "Reminder 3 Opzenden",
            ok: true,
          },
          {
            value: "shipment_received",
            label: "Zending ontvangen",
            ok: true,
          },
          {
            value: "cancelled",
            label: "Geannuleerd",
            ok: true,
          },
        ];

      case "reminder_3_ship":
        return [
          {
            value: "shipment_received",
            label: "Zending ontvangen",
            ok: true,
          },
          {
            value: "cancelled",
            label: "Geannuleerd",
            ok: true,
          },
        ];

      case "received_store":
      case "shipment_received":
        return [
          {
            value: "check_passed",
            label: "Goedgekeurd",
            ok: hasSKU && hasIMEI,
            reason: "SKU + IMEI/SN vereist",
          },
          {
            value: "check_failed_technical",
            label: "Afgekeurd, technisch defect",
            ok: hasIMEI,
            reason: "IMEI/SN vereist",
          },
          {
            value: "check_failed_grading",
            label: "Afgekeurd, gradering",
            ok: hasIMEI,
            reason: "IMEI/SN vereist",
          },
          noProof,
        ];

      case "check_failed_technical":
      case "check_failed_grading":
      case "check_failed_ownership":
        return [
          {
            value: "check_passed",
            label: "Goedgekeurd",
            ok: hasSKU && hasIMEI,
            reason: "SKU + IMEI/SN vereist",
          },
          ...(curr === "check_failed_ownership" ? [] : [noProof]),
          {
            value: "cancelled",
            label: "Geannuleerd",
            ok: true,
          },
        ];

      case "check_passed":
        return [
          {
            value: "done",
            label: "Afgewerkt",
            ok: true,
          },
          noProof,
        ];

      case "done":
      case "cancelled":
      default:
        return [];
    }
  }

  const effectiveFinalCents = (lead: Lead) => {
    if (lead.wants_voucher) {
      const v = lead.final_price_with_voucher_cents;
      if (typeof v === "number" && Number.isFinite(v)) return v;
    }
    const n = lead.final_price_cents;
    return typeof n === "number" && Number.isFinite(n) ? n : null;
  };

  let query = supabaseAdmin
    .from("buyback_leads")
    .select(
      [
        "id",
        "order_code",
        "source",
        "created_at",
        "model",
        "capacity_gb",
        "variant",
        "questions_answers_html",
        "base_price_cents",
        "final_price_cents",
        "final_price_with_voucher_cents",
        "first_name",
        "last_name",
        "email",
        "phone",
        "customer_number",
        "sku",
        "imei_sn",
        "battery_percentage",
        "used_parts_skus",
        "delivery_method",
        "shop_location",
        "street",
        "house_number",
        "postal_code",
        "city",
        "country",
        "iban",
        "status",
        "admin_note",
        "updated_at",
        "wants_voucher",
        "tracking_code",
        "tracking_url",
        "label_pdf_url",
        "cancel_reason",
        "status_history",
        "channel",
        "language",
        "proof_status",
        "proof_requested_at",
        "proof_requested_by",
        "proof_files",
        "proof_declared_at",
        "proof_declared_name",
        "proof_in_store",
        "proof_reviewed_at",
        "proof_reviewed_by",
        "proof_note",
      ].join(","),
      { count: "exact" }
    );

  if (defaultHideFinalStatuses) {
    query = query.not("status", "in", "(done,cancelled)");
  }
  if (stageDef && !statusF) query = query.in("status", stageDef.statuses);
  // Te laat: zelfde drempels als het rode uitroepteken (48 u nieuw, 96 u na reminder 1, 144 u na reminder 2/3).
  const lateBefore = (h: number) => new Date(Date.now() - h * 36e5).toISOString();
  if (late) {
    query = query.or([
      `and(status.eq.new,created_at.lt.${lateBefore(48)})`,
      `and(status.in.(reminder_1_dropoff,reminder_1_ship),created_at.lt.${lateBefore(96)})`,
      `and(status.in.(reminder_2_dropoff,reminder_2_ship,reminder_3_dropoff,reminder_3_ship),created_at.lt.${lateBefore(144)})`,
    ].join(","));
  }
  if (voucher === "yes") query = query.eq("wants_voucher", true);
  if (voucher === "no") query = query.or("wants_voucher.is.null,wants_voucher.eq.false");

  if (q) {
    query = query.or(
      [
        `order_code.ilike.%${q}%`,
        `model.ilike.%${q}%`,
        `first_name.ilike.%${q}%`,
        `last_name.ilike.%${q}%`,
        `email.ilike.%${q}%`,
        `phone.ilike.%${q}%`,
        `city.ilike.%${q}%`,
        `shop_location.ilike.%${q}%`,
      ].join(",")
    );
  }

  if (from) query = query.gte("created_at", `${from}T00:00:00Z`);
  if (to) query = query.lte("created_at", `${to}T23:59:59.999Z`);

  if (order) query = query.ilike("order_code", `%${order}%`);
  if (customer) {
    query = query.or(
      [
        `first_name.ilike.%${customer}%`,
        `last_name.ilike.%${customer}%`,
        `email.ilike.%${customer}%`,
        `phone.ilike.%${customer}%`,
      ].join(",")
    );
  }
  if (modelF) query = query.ilike("model", `%${modelF}%`);
  if (variant) {
    const n = parseInt(variant, 10);
    if (!Number.isNaN(n)) query = query.eq("capacity_gb", n);
  }
  if (statusF) query = query.eq("status", statusF);
  if (method === "ship" || method === "dropoff")
    query = query.eq("delivery_method", method);

  if (priceMin) {
    const cents = Math.round(parseFloat(priceMin.replace(",", ".")) * 100);
    if (!Number.isNaN(cents)) {
      query = query.or(
        [
          `and(wants_voucher.eq.true,final_price_with_voucher_cents.gte.${cents})`,
          `and(or(wants_voucher.is.null,wants_voucher.eq.false),final_price_cents.gte.${cents})`,
        ].join(",")
      );
    }
  }
  if (priceMax) {
    const cents = Math.round(parseFloat(priceMax.replace(",", ".")) * 100);
    if (!Number.isNaN(cents)) {
      query = query.or(
        [
          `and(wants_voucher.eq.true,final_price_with_voucher_cents.lte.${cents})`,
          `and(or(wants_voucher.is.null,wants_voucher.eq.false),final_price_cents.lte.${cents})`,
        ].join(",")
      );
    }
  }

  if (cityF) query = query.ilike("city", `%${cityF}%`);
  if (shop) query = query.ilike("shop_location", `%${shop}%`);

  const sortable = new Set([
    "order_code",
    "created_at",
    "model",
    "capacity_gb",
    "final_price_cents",
    "status",
  ]);
  const sortCol = sortable.has(sort) ? sort : "created_at";
  query = query.order(sortCol as any, { ascending: dir === "asc" });

  query = query.range(offset, offset + limit - 1);

  let data: Lead[] | null = null;
  let error: any = null;
  let count: number | null = null;
  try {
    const res = (await query) as unknown as {
      data: Lead[] | null;
      error: any;
      count: number | null;
    };
    data = res.data ?? [];
    error = res.error ?? null;
    count = res.count ?? 0;
  } catch (e: any) {
    error = e;
  }

  if (error) {
    return (
      <div className="w-full p-6">
        <h1 className="text-2xl font-semibold mb-4">Leads</h1>
        <div className="p-3 bg-red-50 border border-red-200 rounded">
          <div className="text-red-700 font-medium">Fout bij laden</div>
          <pre className="text-xs mt-2 text-red-800 whitespace-pre-wrap break-words">
            {error?.message || JSON.stringify(error)}
          </pre>
        </div>
      </div>
    );
  }

  const labelReadiness = await getLeadLabelReadiness(data ?? []);
  const total = count ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / limit));

  const qsBase: Record<string, string> = {};
  const kv: Record<string, string | undefined> = {
    q,
    from,
    to,
    order,
    customer,
    model: modelF,
    variant,
    status: statusF,
    method,
    price_min: priceMin,
    price_max: priceMax,
    city: cityF,
    shop,
    voucher,
    stage: stageDef?.key,
    late: late ? "1" : undefined,
    sort,
    dir,
    limit: String(limit),
  };
  Object.entries(kv).forEach(([k, v]) => {
    if (v && v !== "") qsBase[k] = v;
  });


  const makeSortHref = (col: string) => {
    const sp = new URLSearchParams(qsBase);
    const nextDir = sort === col && dir === "asc" ? "desc" : "asc";
    sp.set("sort", col);
    sp.set("dir", nextDir);
    sp.set("page", "1");
    return `?${sp.toString()}`;
  };
  const pageHref = (p: number) => {
    const sp = new URLSearchParams(qsBase);
    sp.set("page", String(p));
    return `?${sp.toString()}`;
  };


  // Pijplijn: aantallen per fase, te laat en openstaande waarde (alle leads, los van de filters hierboven).
  const { data: pipeRows } = await supabaseAdmin
    .from("buyback_leads")
    .select("status,created_at,final_price_cents,final_price_with_voucher_cents,wants_voucher,delivery_method,shop_location")
    .limit(10000);
  // Modellen waarvoor bewijs van eigendom voorgesteld wordt (instelling per model in de catalogus).
  const { data: proofModels } = await supabaseAdmin.from("buyback_catalog").select("model").eq("proof_mode", "suggest");
  const proofSuggested = new Set((proofModels ?? []).map((m: any) => String(m.model).trim().toLowerCase()));
  // Olivier 10/12: staat er nog een omschrijving in het SKU-veld en bestaat er nu een ERP-artikel met die omschrijving,
  // dan tonen we "SKU ✓" met de SKU die je kan overnemen. SKU's die al bij een andere lead staan, tellen niet mee.
  const skuAvailable = new Map<string, string[]>();
  {
    const isSku = (v: string) => /^\d{12}$/.test(v);
    const textLeads = ((data ?? []) as any[]).filter((l) => typeof l.sku === "string" && l.sku.trim() && !isSku(l.sku.trim()) && l.status !== "cancelled");
    if (textLeads.length) {
      const { data: arts } = await supabaseAdmin.from("erp_articles").select("sku,title").eq("refurbished_product", true).eq("vat_margin", true).eq("missing_from_erp", false).limit(5000);
      const norm = (v: string) => v.trim().replace(/\s+/g, " ").toLowerCase();
      const byTitle = new Map<string, string[]>();
      for (const a of arts ?? []) if (a.title && a.sku) { const k = norm(a.title); byTitle.set(k, [...(byTitle.get(k) ?? []), a.sku]); }
      const candidates = [...new Set(textLeads.flatMap((l) => byTitle.get(norm(l.sku)) ?? []))];
      const taken = new Set<string>();
      if (candidates.length) {
        const { data: used } = await supabaseAdmin.from("buyback_leads").select("sku").in("sku", candidates);
        for (const u of used ?? []) if (u.sku) taken.add(u.sku);
      }
      for (const l of textLeads) {
        const free = (byTitle.get(norm(l.sku)) ?? []).filter((x) => !taken.has(x));
        if (free.length) skuAvailable.set(l.id, free);
      }
    }
  }

  const stageCount: Record<string, number> = {};
  let lateCount = 0, openCount = 0, waitShip = 0;
  const waitShops = new Map<string, number>();
  for (const row of (pipeRows ?? []) as unknown as Lead[]) {
    const k = stageOf(row.status);
    stageCount[k] = (stageCount[k] ?? 0) + 1;
    if (k === "waiting") {
      // Olivier 10/12: "Wacht op toestel" opgesplitst in verzenden en binnenbrengen per winkel.
      const m = (row as any).delivery_method;
      if (m === "ship") waitShip++;
      else {
        const w = String((row as any).shop_location ?? "").replace(/^Microforce\s+/i, "").trim() || "Winkel onbekend";
        waitShops.set(w, (waitShops.get(w) ?? 0) + 1);
      }
    }
    if (!["done", "cancelled"].includes(k)) {
      openCount++;
      if (isStatusOverdue(row.status, row.created_at)) lateCount++;
    }
  }
  const pipeHref = (patch: Record<string, string | null>) =>
    qsWith(qsBase, { stage: null, status: null, late: null, page: "1", ...patch });
  const allOpenActive = !stageDef && !statusF && !late;

  const chipItems: { label: string; param: keyof SearchParams; value: string }[] = [];
  const pushChip = (label: string, param: keyof SearchParams, value?: string) => {
    if (value && value !== "") chipItems.push({ label, param, value });
  };
  pushChip(`Zoek: ${q}`, "q", q);
  pushChip(`Van ${from}`, "from", from);
  pushChip(`Tot ${to}`, "to", to);
  pushChip(`Order ${order}`, "order", order);
  pushChip(`Klant: ${customer}`, "customer", customer);
  pushChip(`Model: ${modelF}`, "model", modelF);
  pushChip(`${variant} GB`, "variant", variant);
  pushChip(`Status: ${statusLabel(statusF as Status)}`, "status", statusF);
  pushChip(method === "ship" ? "Verzenden" : "Binnenbrengen", "method", method);
  pushChip(`Vanaf € ${priceMin}`, "price_min", priceMin);
  pushChip(`Tot € ${priceMax}`, "price_max", priceMax);
  pushChip(`Stad: ${cityF}`, "city", cityF);
  pushChip(`Winkel: ${shop}`, "shop", shop);
  pushChip(voucher === "yes" ? "Met voucher" : "Zonder voucher", "voucher", voucher);
  const moreFilterCount = chipItems.filter((c) => !["q", "method", "shop"].includes(c.param)).length;

  const resetHref = qsWith(qsBase, {
    q: null, from: null, to: null, order: null, customer: null, model: null, variant: null,
    status: null, method: null, price_min: null, price_max: null, city: null, shop: null,
    voucher: null, stage: null, late: null, page: "1",
  });

  const fallbackTrackingUrl = (code?: string | null) =>
    code ? `https://tracking.sendcloud.com/tracking/${encodeURIComponent(code)}` : null;

  const sortLink = (col: string, label: string) => (
    <a href={makeSortHref(col)} className={styles.sort} aria-current={sort === col ? "true" : undefined}>
      {label}
      {sort === col && <span aria-hidden="true">{dir === "asc" ? " ↑" : " ↓"}</span>}
    </a>
  );

  const editable = (s: Status | null) => canWriteLeads && s !== "cancelled" && s !== "check_passed" && s !== "done";


  return (
    <div className={`${styles.workspace} ${uiFont.className}`}>
      <nav className={styles.headActions} aria-label="Leads-pagina's">
        {(adminUser as any)?.role === "admin" && <Link href="/admin/leads/analytics" className="bb-btn">Analyse</Link>}
        {(adminUser as any)?.role === "admin" && <Link href="/admin/leads/trustpilot" className="bb-btn">Trustpilot</Link>}
        <Link href="/admin/leads/help" className="bb-btn">Help</Link>
      </nav>

      <nav className={styles.pipeline} aria-label="Fases van een lead">
        <Link href={pipeHref({})} className={styles.stageAll} aria-current={allOpenActive ? "page" : undefined}>
          <span className={styles.stageNum}>{openCount}</span>
          <span className={styles.stageLabel}>Alle open</span>
        </Link>
        <ol className={styles.track}>
          {STAGES.map((st) => (
            <li key={st.key} data-stage={st.key}>
              <Link href={pipeHref(st.key === "waiting" ? { stage: st.key, method: null, shop: null } : { stage: st.key })} className={styles.stage} aria-current={stageDef?.key === st.key && !(st.key === "waiting" && (method || shop)) ? "page" : undefined} title={st.hint}>
                <span className={styles.stageNum}>{stageCount[st.key] ?? 0}</span>
                <span className={styles.stageLabel}>{st.label}</span>
              </Link>
              {st.key === "waiting" && (stageCount.waiting ?? 0) > 0 && (
                <div className={styles.split}>
                  <Link href={pipeHref({ stage: "waiting", method: "ship", shop: null })} aria-current={stageDef?.key === "waiting" && method === "ship" ? "page" : undefined}>Verzenden <strong>{waitShip}</strong></Link>
                  {[...waitShops.entries()].sort((a, b) => a[0].localeCompare(b[0], "nl")).map(([w, n]) => (
                    <Link key={w} href={pipeHref({ stage: "waiting", method: "dropoff", shop: w === "Winkel onbekend" ? null : w })} aria-current={stageDef?.key === "waiting" && method === "dropoff" && (shop || "Winkel onbekend").toLowerCase() === w.toLowerCase() ? "page" : undefined} title={`Binnenbrengen in ${w}`}>{w} <strong>{n}</strong></Link>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ol>
        <div className={styles.side}>
          {/* Geannuleerd = afgehandeld, niet in de pijplijn (Olivier 10/12). Blijft vindbaar via het statusfilter. */}
          {SIDE_STAGES.filter((st) => st.key !== "cancelled").map((st) => (
            <Link key={st.key} href={pipeHref({ stage: st.key })} className={styles.sideLink} data-stage={st.key} aria-current={stageDef?.key === st.key ? "page" : undefined}>
              {st.label} <strong>{stageCount[st.key] ?? 0}</strong>
            </Link>
          ))}
          <Link href={pipeHref({ late: "1" })} className={styles.sideLink} data-stage="late" aria-current={late ? "page" : undefined}>
            Te laat <strong>{lateCount}</strong>
          </Link>
        </div>
      </nav>

      <form className={styles.toolbar} role="search">
        {stageDef && <input type="hidden" name="stage" value={stageDef.key} />}
        {late && <input type="hidden" name="late" value="1" />}
        <input type="hidden" name="sort" value={sort} />
        <input type="hidden" name="dir" value={dir} />
        <label className={styles.search}>
          <span className="sr-only">Zoeken</span>
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" strokeWidth="2" /><path d="m20 20-3.5-3.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
          <input name="q" defaultValue={q} placeholder="Zoek op ordernummer, naam, e-mail, telefoon, model of stad" />
        </label>
        <select name="method" defaultValue={method} aria-label="Levering">
          <option value="">Verzenden en binnenbrengen</option>
          <option value="ship">Alleen verzenden</option>
          <option value="dropoff">Alleen binnenbrengen</option>
        </select>
        <select name="shop" defaultValue={shop} aria-label="Winkel">
          <option value="">{shopsErr ? "Winkels niet geladen" : "Alle winkels"}</option>
          {shops.map((s) => (
            <option key={s.id} value={s.name}>{s.city ? `${s.name} (${s.city})` : s.name}</option>
          ))}
        </select>
        <button className="bb-btn primary" type="submit">Zoeken</button>
        {/* Olivier 10/12: altijd terug naar de standaardweergave, ook als de gekozen filters nog niet toegepast zijn. */}
        <Link href="/admin/leads" className="bb-btn" title="Alle filters wissen en terug naar de standaardweergave">Filters wissen</Link>
        <details className={styles.more} open={moreFilterCount > 0 ? true : undefined}>
          <summary>Meer filters{moreFilterCount > 0 ? ` (${moreFilterCount})` : ""}</summary>
          <div className={styles.moreGrid}>
            <label>Van<input type="date" name="from" defaultValue={from} /></label>
            <label>Tot<input type="date" name="to" defaultValue={to} /></label>
            <label>Ordernummer<input name="order" defaultValue={order} placeholder="BB00000720" /></label>
            <label>Klant<input name="customer" defaultValue={customer} placeholder="Naam, e-mail of telefoon" /></label>
            <label>Model<input name="model" defaultValue={modelF} placeholder="iPhone 15" /></label>
            <label>Opslag (GB)<input name="variant" defaultValue={variant} inputMode="numeric" placeholder="128" /></label>
            <label>Status
              <select name="status" defaultValue={statusF}>
                <option value="">Alle open statussen</option>
                {STATUS_OPTIONS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            </label>
            <label>Bedrag vanaf (€)<input name="price_min" defaultValue={priceMin} inputMode="decimal" /></label>
            <label>Bedrag tot (€)<input name="price_max" defaultValue={priceMax} inputMode="decimal" /></label>
            <label>Stad<input name="city" defaultValue={cityF} /></label>
            <label>Uitbetaling
              <select name="voucher" defaultValue={voucher}>
                <option value="">Voucher en overschrijving</option>
                <option value="yes">Alleen voucher</option>
                <option value="no">Alleen overschrijving</option>
              </select>
            </label>
            <label>Per pagina
              <select name="limit" defaultValue={String(limit)}>
                <option value="25">25</option>
                <option value="50">50</option>
                <option value="100">100</option>
              </select>
            </label>
          </div>
        </details>
      </form>

      {chipItems.length > 0 && (
        <div className={styles.chips}>
          {chipItems.map((c) => (
            <Link key={`${c.param}:${c.value}`} href={qsWith(qsBase, { [c.param]: null, page: "1" })} className={styles.chip} title="Filter verwijderen">
              {c.label}<span aria-hidden="true">×</span>
            </Link>
          ))}
          <Link href={resetHref} className={styles.clear}>Alle filters wissen</Link>
        </div>
      )}

      {searchParams.msg && NOTICES[searchParams.msg] && (
        <div role={NOTICES[searchParams.msg].tone === "error" ? "alert" : "status"} className={NOTICES[searchParams.msg].tone === "error" ? styles.alert : styles.notice}>
          {NOTICES[searchParams.msg].text}
        </div>
      )}
      {searchParams.msg?.startsWith("proof_approved_mail_failed:") && (
        <div role="alert" className={styles.alert}>Bewijs goedgekeurd, maar de mail naar de verkoper is niet vertrokken: {searchParams.msg.slice("proof_approved_mail_failed:".length)}</div>
      )}
      {searchParams.msg?.startsWith("proof_mail_failed:") && (
        <div role="alert" className={styles.alert}>Bewijs niet gevraagd: {searchParams.msg.slice("proof_mail_failed:".length)}</div>
      )}
      {searchParams.msg === "forbidden:cancel_admin_only" && (
        <div role="alert" className={styles.alert}>Alleen een admin kan een lead op Geannuleerd zetten. De status is niet gewijzigd.</div>
      )}
      {searchParams.msg === "lead_validation_failed" && (
        <div role="alert" className={styles.alert}>{leadValidationMessage(searchParams.fields)}</div>
      )}

      <section className={styles.list} aria-label="Leads">
        <div className={styles.listHead} aria-hidden="true">
          <span>{sortLink("created_at", "Lead")}</span>
          <span>Klant</span>
          <span>{sortLink("model", "Toestel")}</span>
          <span>Levering en uitbetaling</span>
          <span className={styles.right}>{sortLink("final_price_cents", "Bedrag")}</span>
          <span>{sortLink("status", "Status")}</span>
          <span />
        </div>

        {(data ?? []).map((lead) => {
          const shownCents = effectiveFinalCents(lead);
          const overdue = isStatusOverdue(lead.status, lead.created_at);
          const overdueThreshold = overdueThresholdHours(lead.status);
          const elapsedHours = hoursSinceCreated(lead.created_at);
          const lateDays = overdue && elapsedHours != null ? Math.floor(elapsedHours / 24) : 0;
          const overdueTitle =
            overdue && overdueThreshold != null && elapsedHours != null
              ? `Wacht al ${elapsedHours >= 48 ? `${Math.floor(elapsedHours / 24)} dagen` : `${elapsedHours} uur`}, de grens is ${overdueThreshold >= 48 ? `${overdueThreshold / 24} dagen` : `${overdueThreshold} uur`}`
              : undefined;
          const curr = (lead.status ?? "new") as Status;
          const stage = stageOf(curr);
          const isFinal = curr === "done" || curr === "cancelled";
          const trans = isFinal
            ? []
            : allowedTransitions(curr, {
                customer_number: lead.customer_number,
                sku: lead.sku,
                imei_sn: lead.imei_sn,
                delivery_method: lead.delivery_method,
                proof_status: lead.proof_status ?? null,
              }).filter((t) => t.ok || ["check_passed", "check_failed_technical", "check_failed_grading"].includes(t.value));
          const trackingHref = lead.tracking_url || fallbackTrackingUrl(lead.tracking_code);
          let labelHref: string | null = null;
          if (lead.label_pdf_url) {
            labelHref = /^https?:\/\//i.test(lead.label_pdf_url)
              ? lead.label_pdf_url
              : `/api/admin/sendcloud/label?parcel_id=${encodeURIComponent(lead.label_pdf_url)}`;
          }
          const canEditStatusBase = canWriteLeads && !isFinal && trans.length > 0;
          const saveDisabled = !canEditStatusBase || (curr === "check_passed" && !canFinalizeLeads);
          const shippingVisible = lead.delivery_method === "ship" && ["label_created", "reminder_1_ship", "reminder_2_ship", "reminder_3_ship", "shipment_received", "check_passed", "check_failed_technical", "check_failed_grading", "check_failed_ownership", "done"].includes(curr);
          const canResync = lead.delivery_method === "ship" && ["label_created", "reminder_1_ship", "reminder_2_ship", "reminder_3_ship", "shipment_received"].includes(curr) && !lead.tracking_code && !lead.tracking_url && !lead.label_pdf_url;
          const history = Array.isArray(lead.status_history) ? lead.status_history.filter(Boolean) : [];
          const name = `${(lead.first_name ?? "").trim()} ${(lead.last_name ?? "").trim()}`.trim();
          const device = [lead.model, lead.capacity_gb ? `${lead.capacity_gb} GB` : null].filter(Boolean).join(" ");
          const proof = lead.proof_status ?? null;
          const proofAdvised = !proof && !isFinal && proofSuggested.has(String(lead.model ?? "").trim().toLowerCase());
          const proofBlocks = !!proof && proof !== "approved";
          const proofApproveBlock = !["received_store", "shipment_received", "check_failed_technical", "check_failed_grading", "check_failed_ownership"].includes(String(curr))
            ? "Goedkeuren kan pas als het toestel binnen is."
            : !(lead.imei_sn ?? "").trim() ? "Goedkeuren kan pas als het serienummer of IMEI van het toestel ingevuld is." : null;
          const proofFiles = Array.isArray(lead.proof_files) ? lead.proof_files : [];

          return (
            <details key={lead.id} className={styles.row} data-stage={stage} data-late={overdue ? "true" : undefined}>
              <summary className={styles.sum}>
                <span className={styles.sLead}>
                  <strong>{lead.order_code ?? "—"}{lead.source === "test" && <em className={styles.testTag}>test</em>}</strong>
                  <small title={lead.created_at ?? undefined}>{ago(lead.created_at)}</small>
                </span>
                <span className={styles.sCustomer}>
                  <span>{name || "Naam onbekend"}</span>
                  <small>{lead.customer_number ? `Klant ${lead.customer_number}` : "Nog geen klantnummer"}</small>
                </span>
                <span className={styles.sDevice}>
                  <span>{device || "—"}</span>
                  {lead.imei_sn && <small>{lead.imei_sn}</small>}
                </span>
                <span className={styles.tags}>
                  <span className={styles.tag}>{lead.delivery_method === "ship" ? "Verzenden" : lead.delivery_method === "dropoff" ? `Binnenbrengen${lead.shop_location ? `, ${lead.shop_location}` : ""}` : "Levering onbekend"}</span>
                  <span className={styles.tag} data-kind={lead.wants_voucher ? "voucher" : "transfer"}>{lead.wants_voucher ? "Voucher" : "Overschrijving"}</span>
                  {proof && <span className={styles.tag} data-kind={`proof-${proof}`}>{PROOF_LABEL[proof]}</span>}
                  {proofAdvised && <span className={styles.tag} data-kind="proof-advised">Bewijs aanbevolen</span>}
                  {skuAvailable.has(lead.id) && <span className={styles.tag} data-kind="sku-ok" title={`SKU nu beschikbaar in het ERP: ${skuAvailable.get(lead.id)!.join(", ")}`}>SKU ✓</span>}
                </span>
                <span className={styles.sAmount}>{euro(shownCents)}</span>
                <span className={styles.sStatus}>
                  <span>{statusLabel(curr)}</span>
                  {overdue && <small className={styles.late} title={overdueTitle}>{lateDays > 0 ? `Te laat, ${lateDays} ${lateDays === 1 ? "dag" : "dagen"}` : "Te laat"}</small>}
                </span>
                <span className={styles.chev} aria-hidden="true" />
              </summary>

              <div className={styles.panel}>
                <section className={styles.pBlock} aria-label="Klant">
                  <h3>Klant</h3>
                  <CustomerCell
                    expanded
                    id={lead.id}
                    customer_number={lead.customer_number}
                    iban={lead.iban}
                    last_name={lead.last_name}
                    first_name={lead.first_name}
                    street={lead.street}
                    house_number={lead.house_number}
                    postal_code={lead.postal_code}
                    city={lead.city}
                    country={lead.country}
                    phone={lead.phone}
                    email={lead.email}
                    canEdit={editable(lead.status)}
                  />
                </section>

                <section className={styles.pBlock} aria-label="Toestel">
                  <h3>Toestel</h3>
                  {skuAvailable.has(lead.id) && <SkuAvailable skus={skuAvailable.get(lead.id)!} />}
                  <DeviceCell
                    expanded
                    id={lead.id}
                    labelReady={labelReadiness[lead.id]?.canPrint ?? false}
                    labelIssues={labelReadiness[lead.id]?.issues ?? []}
                    partsWarning={labelReadiness[lead.id]?.partsWarning ?? ""}
                    model={lead.model}
                    variant={lead.variant}
                    capacity_gb={lead.capacity_gb}
                    sku={lead.sku}
                    imei_sn={lead.imei_sn}
                    questions_answers_html={lead.questions_answers_html}
                    battery_percentage={lead.battery_percentage}
                    used_parts_skus={lead.used_parts_skus}
                    status={lead.status as Status | null}
                    canEdit={editable(lead.status)}
                  />
                  {(curr === "check_passed" || curr === "done") && (
                    <BookkeepingBlock orderCode={lead.order_code} customerNumber={lead.customer_number} sku={lead.sku} imei={lead.imei_sn} parts={lead.used_parts_skus} />
                  )}
                </section>

                <section className={styles.pBlock} aria-label="Bedrag en status">
                  <h3>Bedrag</h3>
                  {editable(lead.status) ? (
                    <form action={updateLeadInlineAction} className={styles.priceForm}>
                      <input type="hidden" name="id" value={lead.id} />
                      <input type="hidden" name="change_type" value="price" />
                      <input type="hidden" name="update_voucher_price_too" value="1" />
                      <input type="hidden" name="previous_final_price_cents" value={shownCents ?? ""} />
                      <label className={styles.priceInput}>
                        <span aria-hidden="true">€</span>
                        <input name="final_price_eur" defaultValue={((shownCents ?? 0) / 100).toString()} inputMode="decimal" aria-label={`Bedrag voor ${lead.order_code ?? "deze lead"}`} />
                      </label>
                      <button className="bb-btn" type="submit">Opslaan</button>
                    </form>
                  ) : (
                    <div className={styles.amount}>{euro(shownCents)}</div>
                  )}

                  <h3>Status</h3>
                  {overdueTitle && <p className={styles.lateNote}>{overdueTitle}</p>}
                  {isFinal || !canWriteLeads ? (
                    <div className={styles.statusFinal} data-stage={stage}>
                      <strong>{statusLabel(curr)}</strong>
                      {curr === "cancelled" && lead.cancel_reason && <span>{lead.cancel_reason}</span>}
                    </div>
                  ) : (
                    <LeadStatusForm
                      key={`${lead.id}:${lead.updated_at}`}
                      id={lead.id}
                      currentStatus={curr}
                      currentLabel={statusLabel(curr)}
                      options={trans.map((t) => ({
                        value: t.value,
                        label: t.value === "cancelled" && !canCancelLeads ? `${t.label} (alleen admin)` : proofBlocks && (t.value === "check_passed" || t.value === "done") ? `${t.label} (eerst bewijs goedkeuren)` : t.label,
                        disabled: (curr === "check_passed" && (t.value === "done" || t.value === "cancelled") && !canFinalizeLeads) || (t.value === "cancelled" && !canCancelLeads) || (proofBlocks && (t.value === "check_passed" || t.value === "done")),
                      }))}
                      savedFields={{ model: lead.model, customer_number: lead.customer_number, sku: lead.sku, imei_sn: lead.imei_sn, battery_percentage: lead.battery_percentage, used_parts_skus: lead.used_parts_skus }}
                      canSave={!saveDisabled}
                      cancelReason={lead.cancel_reason ?? null}
                    />
                  )}

                  <h3>Bewijs van eigendom</h3>
                  <div className={styles.proof} data-proof={proof ?? (proofAdvised ? "advised" : "none")}>
                    {!proof && (
                      <p className={styles.proofText}>
                        {proofAdvised ? "Aanbevolen voor dit model: vraag een aankoopfactuur of bewijs van afbetaling." : "Niet gevraagd."}
                      </p>
                    )}
                    {proof === "requested" && (
                      <p className={styles.proofText}>Gevraagd {fmtDate(lead.proof_requested_at)}{lead.proof_requested_by ? ` door ${userName(lead.proof_requested_by)}` : ""}. De verkoper kan het opladen of in de winkel tonen.</p>
                    )}
                    {proof === "requested" && proofFiles.some((f) => f.rejected) && lead.proof_note && (
                      <p className={styles.proofText}>Vorig bewijs afgekeurd: {lead.proof_note}.</p>
                    )}
                    {proof === "rejected" && <p className={styles.proofText}>Afgekeurd{lead.proof_note ? `: ${lead.proof_note}` : ""}.</p>}
                    {proof === "approved" && (
                      <p className={styles.proofText}>
                        Goedgekeurd {fmtDate(lead.proof_reviewed_at)}{lead.proof_reviewed_by ? ` door ${userName(lead.proof_reviewed_by)}` : ""}.
                        {lead.proof_in_store && lead.proof_note ? ` ${lead.proof_note}` : ""}
                      </p>
                    )}
                    {proofFiles.length > 0 && (
                      <ul className={styles.proofFiles}>
                        {proofFiles.map((f) => (
                          <li key={f.path} className={f.rejected ? styles.proofRejected : undefined} title={f.rejected ? "Afgekeurd" : undefined}>
                            <a href={`/api/admin/leads/proof-file?id=${encodeURIComponent(lead.id)}&path=${encodeURIComponent(f.path)}`} target="_blank" rel="noopener noreferrer">{f.name}</a>
                            <small>{Math.max(1, Math.round((f.size || 0) / 1024))} kB</small>
                          </li>
                        ))}
                      </ul>
                    )}
                    {proofFiles.length > 0 && (
                      <p className={styles.proofTip}>Open een pdf in de browser. Niet downloaden en openen in Acrobat.</p>
                    )}
                    {lead.proof_declared_at && (
                      <p className={styles.proofDecl}>Verklaring op eer bevestigd door {lead.proof_declared_name || "de verkoper"}, {fmtDate(lead.proof_declared_at)}.</p>
                    )}
                    {canWriteLeads && proof === "received" && proofApproveBlock && <p className={styles.proofTip}>{proofApproveBlock}</p>}
                    {canWriteLeads && proof === "received" && !proofApproveBlock && <p className={styles.proofTip}>Vergelijk het serienummer of IMEI op het bewijs met {lead.imei_sn} voor je goedkeurt.</p>}
                    {canWriteLeads && proof === "received" && (
                      <div className={styles.proofActions}>
                        <form action={reviewProofAction}>
                          <input type="hidden" name="id" value={lead.id} />
                          <input type="hidden" name="decision" value="approved" />
                          <button type="submit" className="bb-btn primary" disabled={!!proofApproveBlock} title={proofApproveBlock ?? "Vergelijk eerst het serienummer of IMEI op het bewijs met het toestel"}>Bewijs goedkeuren</button>
                        </form>
                        <form action={reviewProofAction} className={styles.rejectForm}>
                          <input type="hidden" name="id" value={lead.id} />
                          <input type="hidden" name="decision" value="rejected" />
                          <select name="reason" required defaultValue="" aria-label="Reden van afkeuren">
                            <option value="" disabled>Reden van afkeuren…</option>
                            {Object.entries(PROOF_REJECT_REASONS).map(([k, r]) => <option key={k} value={k}>{r.label}</option>)}
                          </select>
                          <input name="note" maxLength={500} placeholder="Extra uitleg (bij Andere reden: tekst voor de klant)" aria-label="Extra uitleg" />
                          <button type="submit" className="bb-btn">Afkeuren</button>
                        </form>
                      </div>
                    )}
                    {canWriteLeads && !isFinal && proof !== "approved" && proof !== "received" && (
                      <div className={styles.proofActions}>
                        <form action={requestProofAction}>
                          <input type="hidden" name="id" value={lead.id} />
                          <button type="submit" className="bb-btn" disabled={!lead.email} title={lead.email ? "Mail met uploadlink sturen" : "Geen e-mailadres bij deze lead"}>
                            {proof === "requested" ? "Mail opnieuw sturen" : proof === "rejected" ? "Opnieuw vragen" : "Bewijs vragen"}
                          </button>
                        </form>
                        <details className={styles.storeProof}>
                          <summary>Getoond in de winkel</summary>
                          <form action={proofShownInStoreAction}>
                            <input type="hidden" name="id" value={lead.id} />
                            <label><input type="radio" name="kind" value="invoice" required /> Aankoopfactuur</label>
                            <label><input type="radio" name="kind" value="paid_off" /> Bewijs volledig afbetaald</label>
                            <label><input type="checkbox" name="serial" required /> Serienummer of IMEI op het bewijs komt overeen met het toestel</label>
                            <label><input type="checkbox" name="declared" required /> Verkoper bevestigt: toestel is van hem, niet gestolen, niet onder abonnement</label>
                            {proofApproveBlock && <p className={styles.proofTip}>{proofApproveBlock}</p>}
                            <button type="submit" className="bb-btn primary" disabled={!!proofApproveBlock} title={proofApproveBlock ?? "Vergelijk eerst het serienummer of IMEI op het bewijs met het toestel"}>Bewijs goedkeuren</button>
                          </form>
                        </details>
                      </div>
                    )}
                    {canWriteLeads && proof && proof !== "approved" && ["received_store", "shipment_received", "check_passed", "check_failed_technical", "check_failed_grading"].includes(String(curr)) && (
                      <details className={styles.storeProof}>
                        <summary>Klant kan geen bewijs voorleggen</summary>
                        <form action={updateLeadInlineAction}>
                          <input type="hidden" name="id" value={lead.id} />
                          <input type="hidden" name="change_type" value="status" />
                          <input type="hidden" name="previous_status" value={curr} />
                          <input type="hidden" name="status" value="check_failed_ownership" />
                          <p className={styles.proofTip}>De lead gaat naar "Afgekeurd, geen bewijs van eigendom". De klant krijgt een mail dat we het toestel niet aankopen{lead.delivery_method === "ship" ? " en dat we het terugsturen" : " en dat hij het in de winkel kan ophalen"}.</p>
                          <button type="submit" className="bb-btn">Lead afkeuren en klant mailen</button>
                        </form>
                      </details>
                    )}
                  </div>

                  {(shippingVisible || canResync) && (
                    <>
                      <h3>Verzending</h3>
                      <div className={styles.ship}>
                        {trackingHref ? (
                          <a href={trackingHref} target="_blank" rel="noopener noreferrer" className="bb-btn">Pakket volgen</a>
                        ) : (
                          <span className={styles.muted}>Nog geen tracking</span>
                        )}
                        {labelHref && <a href={labelHref} target="_blank" rel="noopener noreferrer" className="bb-btn">Verzendlabel</a>}
                        {canResync && (
                          <form action={resyncSendcloudLabelAction}>
                            <input type="hidden" name="id" value={lead.id} />
                            <button type="submit" className="bb-btn" title="Label en tracking opnieuw ophalen en de mail opnieuw sturen">Label opnieuw ophalen</button>
                          </form>
                        )}
                      </div>
                    </>
                  )}

                  <h3>Geschiedenis</h3>
                  <ol className={styles.log}>
                    <li><span>Aangemaakt</span><small>{fmtDate(lead.created_at)}</small></li>
                    {history.map((h, i) => {
                      const anyH: any = h;
                      const t = anyH.type as string | undefined;
                      const label =
                        t === "status" ? statusLabel(anyH.to as Status | null)
                        : t === "price" ? `Bedrag ${euro(Number(anyH.to ?? 0))}`
                        : t === "device" ? "Toestelgegevens aangepast"
                        : t === "proof" ? ({ requested: "Bewijs gevraagd", received: "Bewijs ontvangen van de verkoper", approved: "Bewijs goedgekeurd", rejected: "Bewijs afgekeurd" } as Record<string, string>)[String(anyH.to)] ?? "Bewijs"
                        : t ? `Wijziging (${t})` : "Wijziging";
                      return (
                        <li key={`${lead.id}-hist-${i}`}>
                          <span>{label}</span>
                          <small>{fmtDate(anyH.at ?? undefined)}{anyH.by ? `, ${userName(anyH.by)}` : ""}</small>
                        </li>
                      );
                    })}
                  </ol>
                </section>
              </div>
            </details>
          );
        })}

        {(!data || data.length === 0) && (
          <div className={styles.empty}>
            <strong>Geen leads in deze selectie.</strong>
            <span>Pas de zoekterm of filters aan, of <Link href={resetHref}>toon alle open leads</Link>.</span>
          </div>
        )}
      </section>

      {totalPages > 1 && (
        <nav className={styles.pager} aria-label="Paginering">
          {page > 1 ? <Link className="bb-btn" href={pageHref(page - 1)}>Vorige</Link> : <span className="bb-btn" aria-disabled="true">Vorige</span>}
          <span>Pagina {page} van {totalPages}, {total} leads</span>
          {page < totalPages ? <Link className="bb-btn" href={pageHref(page + 1)}>Volgende</Link> : <span className="bb-btn" aria-disabled="true">Volgende</span>}
        </nav>
      )}
    </div>
  );
}
