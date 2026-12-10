// app/admin/leads/analytics/page.tsx
// Leads-analyse (Olivier 10/12): alle leads één keer ophalen, zonder persoonsgegevens,
// en in de browser filteren en vergelijken. Medewerkers alleen met voornaam.
import { redirect } from "next/navigation";
import { requirePageAccess } from "@/lib/security/access";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getCurrentAdminUser } from "@/lib/getCurrentAdminUser";
import { CHANNEL_LABEL, HEARD_VIA_LABEL, channelOfTouch, type Attribution } from "@/lib/leadAttribution";
import { userName } from "@/lib/userName";
import AnalyticsClient from "./AnalyticsClient";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export type Row = {
  id: string;
  code: string;
  created: string; // ISO
  status: string;
  method: "ship" | "dropoff" | "other";
  shop: string | null;
  channel: string;
  model: string;
  cat: string;
  cap: number | null;
  value: number; // effectieve prijs in cent (tegoedbon of overschrijving)
  price: number; // bod zonder tegoedbon-bonus (cent)
  voucher: boolean;
  lang: string;
  region: string;
  cancelReason: string | null;
  proof: string | null;
  receivedAt: string | null;
  approvedAt: string | null;
  doneAt: string | null;
  cancelledAt: string | null;
  failedAt: string | null;
  failedAs: string | null;
  priceFrom: number | null; // eerste bod vóór een prijsaanpassing (cent)
  priceChanges: number;
  // Herkomst (Olivier 10/12): alleen bron, campagne, zoekwoord en pagina, geen persoonsgegevens.
  firstChannel: string;
  source: string;
  campaign: string | null;
  term: string | null;
  landing: string | null;
  firstLanding: string | null;
  clickAd: boolean;
  visitToLeadH: number | null; // uren tussen eerste bezoek en aanvraag
  heardVia: string | null;
  tracked: boolean;
  receivedBy: string | null;
  approvedBy: string | null;
  doneBy: string | null;
};

const RECEIVED = new Set(["received_store", "shipment_received"]);
const FAILED = new Set(["check_failed_technical", "check_failed_grading", "check_failed_ownership"]);

function region(postal: string | null, country: string | null): string {
  const c = String(country || "").trim().toLowerCase();
  if (["nl", "nederland", "netherlands"].includes(c)) return "Nederland";
  if (c && !["be", "belgië", "belgie", "belgium", "belgique"].includes(c)) return "Ander land";
  const p = String(postal || "").trim();
  if (!/^\d{4}$/.test(p)) return "Onbekend";
  const n = Number(p);
  if (n < 1300) return "Brussel";
  if (n < 1500) return "Waals-Brabant";
  if (n < 2000) return "Vlaams-Brabant";
  if (n < 3000) return "Antwerpen";
  if (n < 3500) return "Vlaams-Brabant";
  if (n < 4000) return "Limburg";
  if (n < 5000) return "Luik";
  if (n < 6000) return "Namen";
  if (n < 6600) return "Henegouwen";
  if (n < 7000) return "Luxemburg";
  if (n < 8000) return "Henegouwen";
  if (n < 9000) return "West-Vlaanderen";
  return "Oost-Vlaanderen";
}

type Hist = { type?: string; to?: unknown; from?: unknown; at?: string; by?: string };

export default async function LeadsAnalyticsPage() {
  await requirePageAccess("leads", false);
  const adminUser = await getCurrentAdminUser();
  if (!adminUser) redirect("/admin/login?reason=not_logged_in");
  if ((adminUser as any).role !== "admin") {
    return (
      <div className="p-6">
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">Alleen admins mogen deze analyse bekijken.</div>
      </div>
    );
  }

  const [{ data: leads, error }, { data: catalog }] = await Promise.all([
    supabaseAdmin
      .from("buyback_leads")
      .select("id,order_code,created_at,status,source,delivery_method,shop_location,channel,model,capacity_gb,final_price_cents,final_price_with_voucher_cents,wants_voucher,cancel_reason,language,proof_status,postal_code,country,status_history,attribution,heard_via")
      .neq("source", "test")
      .order("created_at", { ascending: true })
      .limit(20000),
    supabaseAdmin.from("buyback_catalog").select("model,category"),
  ]);

  const catOf = new Map<string, string>();
  for (const c of catalog ?? []) if (c.model && c.category && !catOf.has(c.model)) catOf.set(c.model, c.category);

  const rows: Row[] = (leads ?? []).map((l: any) => {
    const hist: Hist[] = Array.isArray(l.status_history) ? l.status_history : [];
    const firstTo = (pred: (to: string) => boolean) => hist.find((h) => h.type === "status" && typeof h.to === "string" && pred(h.to));
    const rec = firstTo((t) => RECEIVED.has(t));
    const appr = firstTo((t) => t === "check_passed");
    const done = firstTo((t) => t === "done");
    const canc = firstTo((t) => t === "cancelled");
    const fail = firstTo((t) => FAILED.has(t));
    const prices = hist.filter((h) => h.type === "price" && typeof h.from === "number");
    const value = (l.wants_voucher && typeof l.final_price_with_voucher_cents === "number" ? l.final_price_with_voucher_cents : l.final_price_cents) ?? 0;
    const att = (l.attribution ?? null) as Attribution | null;
    const lt = att?.last ?? null, ft = att?.first ?? null;
    const srcOf = (t: typeof lt) => (t?.utm_source ? t.utm_source : t?.referrer ? t.referrer : null);
    const source = srcOf(lt) ?? srcOf(ft) ?? (att ? "(geen bron: direct)" : "(niet bijgehouden)");
    const firstAt = ft?.at ?? lt?.at ?? null;
    const visitToLeadH = firstAt ? Math.max(0, (new Date(l.created_at).getTime() - new Date(firstAt).getTime()) / 3600000) : null;
    const method = l.delivery_method === "ship" ? "ship" : l.delivery_method === "dropoff" || l.delivery_method === "store" ? "dropoff" : "other";
    return {
      id: l.id,
      code: l.order_code ?? "",
      created: l.created_at,
      status: l.status ?? "new",
      method,
      shop: method === "dropoff" ? l.shop_location ?? "Winkel onbekend" : null,
      channel: l.channel || "unknown",
      model: l.model || "Onbekend model",
      cat: catOf.get(l.model) ?? "Andere",
      cap: typeof l.capacity_gb === "number" ? l.capacity_gb : null,
      value,
      price: l.final_price_cents ?? 0,
      voucher: !!l.wants_voucher,
      lang: ["nl", "fr", "en"].includes(l.language) ? l.language : "nl",
      region: region(l.postal_code, l.country),
      cancelReason: l.status === "cancelled" ? l.cancel_reason ?? "Geen reden opgegeven" : null,
      proof: l.proof_status ?? null,
      receivedAt: rec?.at ?? null,
      approvedAt: appr?.at ?? null,
      doneAt: done?.at ?? null,
      cancelledAt: canc?.at ?? null,
      failedAt: fail?.at ?? null,
      failedAs: typeof fail?.to === "string" ? fail.to : null,
      priceFrom: prices.length ? (prices[0].from as number) : null,
      priceChanges: prices.length,
      firstChannel: att ? channelOfTouch(ft) ?? channelOfTouch(lt) ?? "direct" : "unknown",
      source,
      campaign: lt?.utm_campaign ?? ft?.utm_campaign ?? null,
      term: lt?.utm_term ?? ft?.utm_term ?? null,
      landing: lt?.landing ?? ft?.landing ?? null,
      firstLanding: ft?.landing ?? null,
      clickAd: !!(lt?.gclid || lt?.gbraid || lt?.wbraid || ft?.gclid || ft?.gbraid || ft?.wbraid),
      visitToLeadH,
      heardVia: l.heard_via ? HEARD_VIA_LABEL[l.heard_via] ?? l.heard_via : null,
      tracked: !!att,
      receivedBy: rec?.by ? userName(rec.by) : null,
      approvedBy: appr?.by ? userName(appr.by) : null,
      doneBy: done?.by ? userName(done.by) : null,
    };
  });

  return <AnalyticsClient rows={rows} channelLabels={CHANNEL_LABEL} loadError={!!error} generatedAt={new Date().toISOString()} />;
}
