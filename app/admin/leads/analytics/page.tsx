import { CHANNEL_LABEL, HEARD_VIA_LABEL } from "@/lib/leadAttribution";
import { requirePageAccess } from '@/lib/security/access';
// app/admin/leads/analytics/page.tsx

import { redirect } from "next/navigation";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getCurrentAdminUser } from "@/lib/getCurrentAdminUser";
import AnalyticsClient from "./AnalyticsClient";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type SearchParams = {
  from?: string;
  to?: string;
  preset?: string;
};

export type AnalyticsLead = {
  id: string;
  order_code: string | null;
  created_at: string | null;
  updated_at: string | null;
  status: string | null;
  delivery_method: string | null;
  shop_location: string | null;
  city: string | null;
  country: string | null;
  postal_code: string | null;
  model: string | null;
  capacity_gb: number | null;
  variant: string | null;
  sku: string | null;
  imei_sn: string | null;
  final_price_cents: number | null;
  final_price_with_voucher_cents: number | null;
  wants_voucher: boolean | null;
  cancel_reason: string | null;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  status_history: any[] | null;
  channel?: string | null;
  heard_via?: string | null;
};

function toIsoDate(d: Date) {
  return d.toISOString().slice(0, 10);
}

function shiftYear(date: string, years: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() + years);
  return toIsoDate(d);
}

function getDateRange(searchParams: SearchParams) {
  const now = new Date();
  const preset = searchParams.preset || "this_year";

  let from = searchParams.from || "";
  let to = searchParams.to || "";

  if (!from && !to) {
    if (preset === "all_time") {
      from = "";
      to = toIsoDate(now);
    } else if (preset === "this_month") {
      from = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
      to = toIsoDate(now);
    } else if (preset === "last_60_days") {
      const d = new Date(now);
      d.setDate(d.getDate() - 60);
      from = toIsoDate(d);
      to = toIsoDate(now);
    } else if (preset === "last_90_days") {
      const d = new Date(now);
      d.setDate(d.getDate() - 90);
      from = toIsoDate(d);
      to = toIsoDate(now);
    } else if (preset === "last_12_months") {
      const d = new Date(now);
      d.setMonth(d.getMonth() - 12);
      from = toIsoDate(d);
      to = toIsoDate(now);
    } else {
      from = `${now.getFullYear()}-01-01`;
      to = toIsoDate(now);
    }
  }

  const previousFrom = from ? shiftYear(from, -1) : "";
  const previousTo = to && from ? shiftYear(to, -1) : "";

  return {
    from,
    to,
    preset,
    previousFrom,
    previousTo,
  };
}

async function getLeads(from: string, to: string): Promise<AnalyticsLead[]> {
  let query = supabaseAdmin
    .from("buyback_leads")
    .select(
      [
        "id",
        "order_code",
        "created_at",
        "updated_at",
        "status",
        "delivery_method",
        "shop_location",
        "city",
        "country",
        "postal_code",
        "model",
        "capacity_gb",
        "variant",
        "sku",
        "imei_sn",
        "final_price_cents",
        "final_price_with_voucher_cents",
        "wants_voucher",
        "cancel_reason",
        "first_name",
        "last_name",
        "email",
        "status_history",
        "channel",
        "heard_via",
      ].join(",")
    )
    .order("created_at", { ascending: false })
    .limit(10000);

  if (from) query = query.gte("created_at", `${from}T00:00:00Z`);
  if (to) query = query.lte("created_at", `${to}T23:59:59.999Z`);

  const { data, error } = await query;

  if (error) {
    console.error("[LEADS ANALYTICS] fetch error", error);
    return [];
  }

  return (data || []) as unknown as AnalyticsLead[];
}

export default async function LeadsAnalyticsPage({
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

  if ((adminUser as any).role !== "admin") {
    return (
      <div className="p-6">
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          Alleen admins mogen deze analyse bekijken.
        </div>
      </div>
    );
  }

  const { from, to, preset, previousFrom, previousTo } =
    getDateRange(searchParams);

  const [leads, previousLeads] = await Promise.all([
    getLeads(from, to),
    previousFrom && previousTo
      ? getLeads(previousFrom, previousTo)
      : Promise.resolve([]),
  ]);

  return (
    <>
      <AnalyticsClient
        leads={leads}
        previousLeads={previousLeads}
        from={from}
        to={to}
        preset={preset}
        previousFrom={previousFrom}
        previousTo={previousTo}
      />
      <LeadChannels leads={leads} />
    </>
  );
}

// Herkomst per kanaal (Olivier 3/12): leads, afgerond en uitbetaald bedrag per kanaal in de gekozen periode.
function LeadChannels({ leads }: { leads: AnalyticsLead[] }) {
  const rows = new Map<string, { leads: number; done: number; cancelled: number; cents: number }>();
  for (const l of leads) {
    const k = l.channel || "unknown";
    const r = rows.get(k) || { leads: 0, done: 0, cancelled: 0, cents: 0 };
    r.leads += 1;
    if (l.status === "done") { r.done += 1; r.cents += (l.wants_voucher ? l.final_price_with_voucher_cents : l.final_price_cents) ?? l.final_price_cents ?? 0; }
    if (l.status === "cancelled") r.cancelled += 1;
    rows.set(k, r);
  }
  const list = [...rows.entries()].sort((a, b) => b[1].leads - a[1].leads);
  const heard = new Map<string, number>();
  for (const l of leads) if (l.heard_via) heard.set(l.heard_via, (heard.get(l.heard_via) || 0) + 1);
  const eur = (c: number) => `€${Math.round(c / 100).toLocaleString("nl-BE")}`;
  return (
    <section className="mx-auto mt-6 max-w-6xl rounded-3xl border bg-white p-5 shadow-sm">
      <h2 className="text-lg font-semibold">Herkomst van de leads</h2>
      <p className="mt-1 text-xs text-slate-500">
        Kanaal = laatste bezoek met een herkenbare bron (UTM, klik-ID of vorige website), anders het eerste bezoek, anders wat de klant zelf koos. Leads van voor 3 december 2026 hebben geen herkomst en staan onder Onbekend.
      </p>
      <table className="mt-3 w-full text-sm">
        <thead><tr className="text-left text-slate-500"><th className="py-1">Kanaal</th><th className="py-1 text-right">Leads</th><th className="py-1 text-right">Afgerond</th><th className="py-1 text-right">Van lead naar aankoop</th><th className="py-1 text-right">Geannuleerd</th><th className="py-1 text-right">Uitbetaald</th></tr></thead>
        <tbody>
          {list.map(([k, r]) => (
            <tr key={k} className="border-t">
              <td className="py-1">{CHANNEL_LABEL[k] ?? k}</td>
              <td className="py-1 text-right">{r.leads}</td>
              <td className="py-1 text-right">{r.done}</td>
              <td className="py-1 text-right">{r.leads ? Math.round((r.done / r.leads) * 100) : 0} %</td>
              <td className="py-1 text-right">{r.cancelled}</td>
              <td className="py-1 text-right">{eur(r.cents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {heard.size > 0 && (
        <p className="mt-3 text-xs text-slate-600">
          Zelf opgegeven bij &quot;Hoe ken je ons?&quot;: {[...heard.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${HEARD_VIA_LABEL[k] ?? k} ${n}`).join(", ")}.
        </p>
      )}
    </section>
  );
}



