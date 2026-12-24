"use client";

// Leads-analyse (Olivier 10/12). Alles wordt in de browser berekend uit de rijen van de server,
// zodat filters, vergelijking en weergave meteen reageren. De keuzes staan ook in de link.
import { Fragment, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Instrument_Sans } from "next/font/google";
import { Bar, BarChart, CartesianGrid, ComposedChart, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Row } from "./page";
import s from "./analytics.module.css";

const uiFont = Instrument_Sans({ subsets: ["latin"], weight: ["400", "500", "600", "700"], display: "swap" });

/* ---------- kleuren (gevalideerd met de dataviz-validator: adjacent CVD ΔE ≥ 26, zie commit) ---------- */
const C = {
  current: "#0a6fae",
  compare: "#9aa8b5",
  done: "#008a17",
  open: "#257de0",
  failed: "#f47230",
  cancelled: "#6a4ce2",
};
// Vergelijken: vaste volgorde, nooit herkleurd (eerste vier slots van het gevalideerde palet).
const SERIES = ["#257de0", "#f47230", "#00b894", "#f2a600"];
const HEAT = ["#eef4fa", "#cce3fd", "#9dc8f7", "#6aabf1", "#338ced", "#2370cd", "#1757ac", "#0e3d7e"];

/* ---------- datums in Brussel ---------- */
const TZ = "Europe/Brussels";
const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const partsFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, weekday: "short", hour: "2-digit", hourCycle: "h23" });
const dayKey = (iso: string) => dayFmt.format(new Date(iso));
const todayKey = () => dayFmt.format(new Date());
const addDays = (key: string, n: number) => {
  const d = new Date(`${key}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const addYears = (key: string, n: number) => {
  const d = new Date(`${key}T12:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() + n);
  return d.toISOString().slice(0, 10);
};
// Maanden verschuiven met klemmen op de laatste dag van de maand (31 mrt - 1 maand = 28/29 feb).
const addMonths = (key: string, n: number) => {
  const [y, m, d] = key.split("-").map(Number);
  const idx = y * 12 + (m - 1) + n;
  const ny = Math.floor(idx / 12), nm = idx % 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return `${ny}-${String(nm + 1).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
};
const daysBetween = (a: string, b: string) => Math.round((new Date(`${b}T12:00:00Z`).getTime() - new Date(`${a}T12:00:00Z`).getTime()) / 86400000);
const hoursBetween = (a: string, b: string) => (new Date(b).getTime() - new Date(a).getTime()) / 3600000;
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const WEEKDAY_NL = ["Ma", "Di", "Wo", "Do", "Vr", "Za", "Zo"];
const MONTHS_NL = ["jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];
const fmtDay = (key: string) => {
  const [y, m, d] = key.split("-");
  return `${Number(d)} ${MONTHS_NL[Number(m) - 1]} ${y}`;
};

type Gran = "day" | "week" | "month";
function bucketOf(key: string, g: Gran) {
  if (g === "day") return key;
  if (g === "month") return key.slice(0, 7);
  const d = new Date(`${key}T12:00:00Z`);
  const wd = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - wd);
  return d.toISOString().slice(0, 10);
}
function bucketList(from: string, to: string, g: Gran) {
  const out: string[] = [];
  let k = from;
  while (k <= to) {
    const b = bucketOf(k, g);
    if (out[out.length - 1] !== b) out.push(b);
    k = addDays(k, 1);
  }
  return out;
}
function bucketLabel(b: string, g: Gran) {
  if (g === "month") {
    const [y, m] = b.split("-");
    return `${MONTHS_NL[Number(m) - 1]} ${y.slice(2)}`;
  }
  const [, m, d] = b.split("-");
  return `${Number(d)} ${MONTHS_NL[Number(m) - 1]}`;
}

/* ---------- getallen ---------- */
const nf = new Intl.NumberFormat("nl-BE");
const euro = (cents: number) => `€ ${nf.format(Math.round(cents / 100))}`;
const pct = (v: number | null) => (v == null || !Number.isFinite(v) ? "–" : `${(v * 100).toFixed(v >= 0.1 || v === 0 ? 0 : 1).replace(".", ",")} %`);
const days = (v: number | null) => (v == null ? "–" : v < 1 ? `${Math.round(v * 24)} u` : `${v.toFixed(1).replace(".", ",")} d`);
function median(xs: number[]) {
  if (!xs.length) return null;
  const a = [...xs].sort((x, y) => x - y);
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}
function quantile(xs: number[], q: number) {
  if (!xs.length) return null;
  const a = [...xs].sort((x, y) => x - y);
  return a[Math.min(a.length - 1, Math.floor(q * (a.length - 1) + 0.5))];
}

/* ---------- uitkomst van een lead ---------- */
const FAILED = new Set(["check_failed_technical", "check_failed_grading", "check_failed_ownership"]);
const WAITING = new Set(["new", "label_created", "reminder_1_dropoff", "reminder_2_dropoff", "reminder_3_dropoff", "reminder_1_ship", "reminder_2_ship", "reminder_3_ship"]);
type Outcome = "done" | "open" | "failed" | "cancelled";
const outcome = (r: Row): Outcome => (r.status === "done" ? "done" : r.status === "cancelled" ? "cancelled" : FAILED.has(r.status) ? "failed" : "open");
const OUTCOME_LABEL: Record<Outcome, string> = { done: "Afgewerkt", open: "Lopend", failed: "Afgekeurd", cancelled: "Geannuleerd" };
const reached = {
  received: (r: Row) => !!r.receivedAt || ["received_store", "shipment_received", "check_passed", "done", ...FAILED].includes(r.status),
  approved: (r: Row) => !!r.approvedAt || r.status === "check_passed" || r.status === "done",
};

type Metrics = {
  n: number; received: number; approved: number; done: number; cancelled: number; failed: number; open: number;
  value: number; avg: number | null; conv: number | null; recRate: number | null; cancelRate: number | null;
  tReceive: number | null; tFinish: number | null;
};
function metrics(rows: Row[]): Metrics {
  let received = 0, approved = 0, done = 0, cancelled = 0, failed = 0, value = 0;
  const tr: number[] = [], tf: number[] = [];
  for (const r of rows) {
    if (reached.received(r)) received++;
    if (reached.approved(r)) approved++;
    const o = outcome(r);
    if (o === "done") { done++; value += r.value; }
    if (o === "cancelled") cancelled++;
    if (o === "failed") failed++;
    if (r.receivedAt) tr.push(hoursBetween(r.created, r.receivedAt) / 24);
    if (r.receivedAt && r.doneAt) tf.push(hoursBetween(r.receivedAt, r.doneAt) / 24);
  }
  const n = rows.length;
  return {
    n, received, approved, done, cancelled, failed, open: n - done - cancelled - failed, value,
    avg: done ? value / done : null, conv: n ? done / n : null, recRate: n ? received / n : null, cancelRate: n ? cancelled / n : null,
    tReceive: median(tr), tFinish: median(tf),
  };
}

/* ---------- dimensies ---------- */
type Dim = "cat" | "model" | "cap" | "channel" | "firstChannel" | "source" | "campaign" | "landing" | "heard" | "method" | "region" | "payout" | "lang";
const DIMS: { key: Dim; label: string }[] = [
  { key: "cat", label: "Categorie" },
  { key: "model", label: "Model" },
  { key: "cap", label: "Opslag" },
  { key: "channel", label: "Herkomst" },
  { key: "firstChannel", label: "Eerste kanaal" },
  { key: "source", label: "Bron" },
  { key: "campaign", label: "Campagne" },
  { key: "landing", label: "Landingspagina" },
  { key: "heard", label: "Hoe ken je ons?" },
  { key: "method", label: "Levering" },
  { key: "region", label: "Regio" },
  { key: "payout", label: "Uitbetaling" },
  { key: "lang", label: "Taal" },
];
function dimValue(r: Row, d: Dim, ch: Record<string, string>): string {
  switch (d) {
    case "cat": return r.cat;
    case "model": return r.model;
    case "cap": return r.cap == null ? "Onbekend" : r.cap >= 1000 ? `${Math.round(r.cap / 1024)} TB` : `${r.cap} GB`;
    case "channel": return ch[r.channel] ?? r.channel;
    case "firstChannel": return ch[r.firstChannel] ?? r.firstChannel;
    case "source": return r.source;
    case "campaign": return r.campaign ?? (r.tracked ? "(geen campagne)" : "(niet bijgehouden)");
    case "landing": return r.landing ?? (r.tracked ? "(onbekend)" : "(niet bijgehouden)");
    case "heard": return r.heardVia ?? "(niet ingevuld)";
    case "method": return r.method === "ship" ? "Verzenden" : r.shop ?? "Binnenbrengen";
    case "region": return r.region;
    case "payout": return r.voucher ? "Tegoedbon" : "Overschrijving";
    case "lang": return r.lang.toUpperCase();
  }
}

/* ---------- periode ---------- */
type Preset = "30d" | "90d" | "mtd" | "qtd" | "ytd" | "12m" | "all" | "custom";
const PRESETS: { key: Preset; label: string }[] = [
  { key: "30d", label: "30 dagen" },
  { key: "90d", label: "90 dagen" },
  { key: "mtd", label: "Huidige maand" },
  { key: "qtd", label: "Huidig kwartaal" },
  { key: "ytd", label: "Dit jaar" },
  { key: "12m", label: "12 maanden" },
  { key: "all", label: "Alles" },
  { key: "custom", label: "Aangepast" },
];
type Compare = "prev" | "year" | "none";

type Filters = { cat: string; channel: string; method: string; payout: string; lang: string };
const NO_FILTERS: Filters = { cat: "", channel: "", method: "", payout: "", lang: "" };

export default function AnalyticsClient({ rows, channelLabels, loadError, generatedAt }: { rows: Row[]; channelLabels: Record<string, string>; loadError: boolean; generatedAt: string }) {
  const firstKey = rows.length ? dayKey(rows[0].created) : todayKey();
  const [preset, setPreset] = useState<Preset>("90d");
  const [customFrom, setCustomFrom] = useState(addDays(todayKey(), -29));
  const [customTo, setCustomTo] = useState(todayKey());
  const [compare, setCompare] = useState<Compare>("prev");
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [trendMetric, setTrendMetric] = useState<"n" | "done" | "value">("n");
  const [dim, setDim] = useState<Dim>("cat");
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 }>({ key: "n", dir: -1 });
  const [showAll, setShowAll] = useState(false);
  const [showTrendTable, setShowTrendTable] = useState(false);
  const [vsDim, setVsDim] = useState<Dim>("method");
  const [vsSel, setVsSel] = useState<string[] | null>(null);
  const [vsMetric, setVsMetric] = useState<"n" | "done" | "value">("n");
  const [onlyTracked, setOnlyTracked] = useState(true);

  // Keuzes uit de link lezen (één keer) en daarna bijhouden, zodat je een weergave kan delen.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const p = q.get("p") as Preset | null;
    if (p && PRESETS.some((x) => x.key === p)) setPreset(p);
    if (q.get("from")) setCustomFrom(q.get("from")!);
    if (q.get("to")) setCustomTo(q.get("to")!);
    const c = q.get("vs") as Compare | null;
    if (c && ["prev", "year", "none"].includes(c)) setCompare(c);
    const d = q.get("dim") as Dim | null;
    if (d && DIMS.some((x) => x.key === d)) setDim(d);
    setFilters({ cat: q.get("cat") ?? "", channel: q.get("ch") ?? "", method: q.get("lev") ?? "", payout: q.get("pay") ?? "", lang: q.get("taal") ?? "" });
  }, []);
  useEffect(() => {
    const q = new URLSearchParams();
    if (preset !== "90d") q.set("p", preset);
    if (preset === "custom") { q.set("from", customFrom); q.set("to", customTo); }
    if (compare !== "prev") q.set("vs", compare);
    if (dim !== "cat") q.set("dim", dim);
    if (filters.cat) q.set("cat", filters.cat);
    if (filters.channel) q.set("ch", filters.channel);
    if (filters.method) q.set("lev", filters.method);
    if (filters.payout) q.set("pay", filters.payout);
    if (filters.lang) q.set("taal", filters.lang);
    const qs = q.toString();
    window.history.replaceState(null, "", qs ? `?${qs}` : window.location.pathname);
  }, [preset, customFrom, customTo, compare, dim, filters]);

  const range = useMemo(() => {
    const t = todayKey();
    let from = addDays(t, -89), to = t;
    if (preset === "30d") from = addDays(t, -29);
    else if (preset === "mtd") from = `${t.slice(0, 7)}-01`;
    else if (preset === "qtd") from = `${t.slice(0, 4)}-${String(Math.floor((Number(t.slice(5, 7)) - 1) / 3) * 3 + 1).padStart(2, "0")}-01`;
    else if (preset === "ytd") from = `${t.slice(0, 4)}-01-01`;
    else if (preset === "12m") from = addDays(addYears(t, -1), 1);
    else if (preset === "all") from = firstKey;
    else if (preset === "custom") { from = customFrom <= customTo ? customFrom : customTo; to = customFrom <= customTo ? customTo : customFrom; }
    const len = daysBetween(from, to) + 1;
    // Huidige maand/kwartaal tot vandaag: vergelijken met dezelfde dagen van de vorige maand/het vorige kwartaal.
    const shift = preset === "mtd" ? 1 : preset === "qtd" ? 3 : 0;
    const cmp = compare === "none" ? null : compare === "year" ? { from: addYears(from, -1), to: addYears(to, -1) } : shift ? { from: addMonths(from, -shift), to: addMonths(to, -shift) } : { from: addDays(from, -len), to: addDays(from, -1) };
    const gran: Gran = len <= 45 ? "day" : len <= 200 ? "week" : "month";
    return { from, to, len, cmp, gran };
  }, [preset, customFrom, customTo, compare, firstKey]);

  const options = useMemo(() => {
    const uniq = (f: (r: Row) => string) => [...new Set(rows.map(f))].sort((a, b) => a.localeCompare(b, "nl"));
    return {
      cat: uniq((r) => r.cat),
      channel: uniq((r) => r.channel),
      method: ["Verzenden", ...uniq((r) => r.shop ?? "").filter(Boolean)],
    };
  }, [rows]);

  const filtered = useMemo(() => rows.filter((r) =>
    (!filters.cat || r.cat === filters.cat) &&
    (!filters.channel || r.channel === filters.channel) &&
    (!filters.method || (filters.method === "Verzenden" ? r.method === "ship" : r.shop === filters.method)) &&
    (!filters.payout || (filters.payout === "voucher") === r.voucher) &&
    (!filters.lang || r.lang === filters.lang)
  ), [rows, filters]);

  const inRange = (key: string, f: string, t: string) => key >= f && key <= t;
  const cur = useMemo(() => filtered.filter((r) => inRange(dayKey(r.created), range.from, range.to)), [filtered, range]);
  const prev = useMemo(() => (range.cmp ? filtered.filter((r) => inRange(dayKey(r.created), range.cmp!.from, range.cmp!.to)) : []), [filtered, range]);
  const m = useMemo(() => metrics(cur), [cur]);
  const pm = useMemo(() => (range.cmp ? metrics(prev) : null), [prev, range]);

  // Stroom: wat in de periode afgewerkt werd (op afwerkdatum), ongeacht wanneer de aanvraag kwam.
  const flow = useMemo(() => {
    const calc = (f: string, t: string) => {
      const ds = filtered.filter((r) => r.status === "done" && r.doneAt && inRange(dayKey(r.doneAt), f, t));
      return { n: ds.length, value: ds.reduce((a, r) => a + r.value, 0) };
    };
    return { cur: calc(range.from, range.to), prev: range.cmp ? calc(range.cmp.from, range.cmp.to) : null };
  }, [filtered, range]);

  const openNow = useMemo(() => {
    const o = filtered.filter((r) => outcome(r) === "open");
    return { n: o.length, value: o.reduce((a, r) => a + r.value, 0), waiting: o.filter((r) => WAITING.has(r.status)).length };
  }, [filtered]);

  /* ---------- trend ---------- */
  const trend = useMemo(() => {
    const b = bucketList(range.from, range.to, range.gran);
    const bp = range.cmp ? bucketList(range.cmp.from, range.cmp.to, range.gran) : [];
    const agg = (rs: Row[], list: string[]) => {
      const map = new Map(list.map((k) => [k, { n: 0, done: 0, value: 0, o: { done: 0, open: 0, failed: 0, cancelled: 0 } as Record<Outcome, number> }]));
      for (const r of rs) {
        const k = bucketOf(dayKey(r.created), range.gran);
        const e = map.get(k);
        if (!e) continue;
        e.n++;
        const o = outcome(r);
        e.o[o]++;
        if (o === "done") { e.done++; e.value += r.value; }
      }
      return list.map((k) => ({ k, ...map.get(k)! }));
    };
    const a = agg(cur, b), p = agg(prev, bp);
    return a.map((x, i) => ({
      label: bucketLabel(x.k, range.gran),
      key: x.k,
      cur: trendMetric === "value" ? Math.round(x.value / 100) : x[trendMetric],
      cmp: p[i] ? (trendMetric === "value" ? Math.round(p[i].value / 100) : p[i][trendMetric]) : undefined,
      cmpKey: p[i]?.k,
      ...x.o,
    }));
  }, [cur, prev, range, trendMetric]);

  /* ---------- uitsplitsing ---------- */
  const breakdown = useMemo(() => {
    const group = (rs: Row[]) => {
      const g = new Map<string, Row[]>();
      for (const r of rs) {
        const k = dimValue(r, dim, channelLabels);
        g.set(k, [...(g.get(k) ?? []), r]);
      }
      return g;
    };
    const gc = group(cur), gp = group(prev);
    const list = [...gc.entries()].map(([k, rs]) => {
      const x = metrics(rs);
      const px = gp.get(k);
      return { k, ...x, prevN: px ? px.length : 0, share: cur.length ? rs.length / cur.length : 0 };
    });
    const val = (r: any) => (r[sort.key] ?? -Infinity) as number | string;
    list.sort((a, b) => {
      const va = val(a), vb = val(b);
      return (typeof va === "string" ? va.localeCompare(String(vb), "nl") : (va as number) - (vb as number)) * sort.dir;
    });
    return list;
  }, [cur, prev, dim, sort, channelLabels]);

  /* ---------- annulering, afkeuring, bewijs ---------- */
  const reasons = useMemo(() => {
    const cnt = (f: (r: Row) => string | null) => {
      const map = new Map<string, number>();
      for (const r of cur) { const k = f(r); if (k) map.set(k, (map.get(k) ?? 0) + 1); }
      return [...map.entries()].sort((a, b) => b[1] - a[1]);
    };
    const FAIL_LABEL: Record<string, string> = { check_failed_technical: "Technisch defect", check_failed_grading: "Gradering", check_failed_ownership: "Geen bewijs van eigendom" };
    const cancelBeforeReceipt = cur.filter((r) => r.status === "cancelled" && !r.receivedAt).length;
    return {
      cancel: cnt((r) => r.cancelReason),
      fail: cnt((r) => (r.failedAs ? FAIL_LABEL[r.failedAs] ?? r.failedAs : null)),
      proof: cnt((r) => (r.proof ? ({ requested: "Gevraagd, nog niet ontvangen", received: "Ontvangen, na te kijken", approved: "Goedgekeurd", rejected: "Afgekeurd" } as Record<string, string>)[r.proof] ?? r.proof : null)),
      cancelBeforeReceipt,
    };
  }, [cur]);

  /* ---------- doorlooptijden en ouderdom ---------- */
  const timing = useMemo(() => {
    const pairs = [
      { label: "Aanvraag → toestel binnen", vals: cur.filter((r) => r.receivedAt).map((r) => hoursBetween(r.created, r.receivedAt!) / 24) },
      { label: "Toestel binnen → goedgekeurd", vals: cur.filter((r) => r.receivedAt && r.approvedAt).map((r) => hoursBetween(r.receivedAt!, r.approvedAt!) / 24) },
      { label: "Goedgekeurd → afgewerkt", vals: cur.filter((r) => r.approvedAt && r.doneAt).map((r) => hoursBetween(r.approvedAt!, r.doneAt!) / 24) },
      { label: "Aanvraag → afgewerkt", vals: cur.filter((r) => r.doneAt).map((r) => hoursBetween(r.created, r.doneAt!) / 24) },
    ];
    const now = Date.now();
    const BUCKETS = [{ l: "0–2 dagen", max: 2 }, { l: "3–7 dagen", max: 7 }, { l: "8–14 dagen", max: 14 }, { l: "15–30 dagen", max: 30 }, { l: "Meer dan 30 dagen", max: Infinity }];
    const open = filtered.filter((r) => outcome(r) === "open");
    const age = (iso: string) => (now - new Date(iso).getTime()) / 86400000;
    const aging = BUCKETS.map((b, i) => {
      const lo = i ? BUCKETS[i - 1].max : -1;
      const inB = (d: number) => d > lo && d <= b.max;
      return {
        label: b.l,
        waiting: open.filter((r) => WAITING.has(r.status) && inB(age(r.created))).length,
        inside: open.filter((r) => !WAITING.has(r.status) && inB(age(r.receivedAt ?? r.created))).length,
      };
    });
    return { stages: pairs.map((p) => ({ label: p.label, n: p.vals.length, med: median(p.vals), p75: quantile(p.vals, 0.75) })), aging };
  }, [cur, filtered]);

  /* ---------- weekdag × uur ---------- */
  const heat = useMemo(() => {
    const grid = Array.from({ length: 7 }, () => Array(24).fill(0) as number[]);
    for (const r of cur) {
      const parts = partsFmt.formatToParts(new Date(r.created));
      const wd = WEEKDAYS.indexOf(parts.find((p) => p.type === "weekday")?.value ?? "");
      const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
      if (wd >= 0) grid[wd][h % 24]++;
    }
    const max = Math.max(1, ...grid.flat());
    return { grid, max };
  }, [cur]);

  /* ---------- prijsaanpassingen ---------- */
  const priceAdj = useMemo(() => {
    const adj = cur.filter((r) => r.priceChanges > 0 && r.priceFrom != null);
    const diffs = adj.map((r) => r.price - (r.priceFrom ?? r.price));
    const byModel = new Map<string, { n: number; diff: number }>();
    adj.forEach((r, i) => { const e = byModel.get(r.model) ?? { n: 0, diff: 0 }; e.n++; e.diff += diffs[i]; byModel.set(r.model, e); });
    const received = cur.filter((r) => reached.received(r)).length;
    return {
      n: adj.length,
      share: received ? adj.length / received : null,
      total: diffs.reduce((a, b) => a + b, 0),
      avgPct: adj.length ? adj.reduce((a, r, i) => a + diffs[i] / Math.max(1, r.priceFrom ?? 1), 0) / adj.length : null,
      models: [...byModel.entries()].sort((a, b) => a[1].diff - b[1].diff).slice(0, 6),
    };
  }, [cur]);

  /* ---------- team (alleen voornamen) ---------- */
  const team = useMemo(() => {
    const map = new Map<string, { received: number; approved: number; done: number }>();
    const add = (name: string | null, at: string | null, k: "received" | "approved" | "done") => {
      if (!name || !at || !inRange(dayKey(at), range.from, range.to)) return;
      const e = map.get(name) ?? { received: 0, approved: 0, done: 0 };
      e[k]++;
      map.set(name, e);
    };
    for (const r of filtered) { add(r.receivedBy, r.receivedAt, "received"); add(r.approvedBy, r.approvedAt, "approved"); add(r.doneBy, r.doneAt, "done"); }
    return [...map.entries()].sort((a, b) => (b[1].received + b[1].approved + b[1].done) - (a[1].received + a[1].approved + a[1].done));
  }, [filtered, range]);

  /* ---------- herkomst ---------- */
  const origin = useMemo(() => {
    const base = onlyTracked ? cur.filter((r) => r.tracked) : cur;
    const basePrev = onlyTracked ? prev.filter((r) => r.tracked) : prev;
    const label = (c: string) => channelLabels[c] ?? c;
    const table = (rs: Row[], ps: Row[], f: (r: Row) => string | null, limit = 12) => {
      const g = new Map<string, Row[]>(), gp = new Map<string, number>();
      for (const r of rs) { const k = f(r); if (k) g.set(k, [...(g.get(k) ?? []), r]); }
      for (const r of ps) { const k = f(r); if (k) gp.set(k, (gp.get(k) ?? 0) + 1); }
      return [...g.entries()].map(([k, list]) => ({ k, ...metrics(list), prevN: gp.get(k) ?? 0, share: rs.length ? list.length / rs.length : 0 })).sort((a, b) => b.n - a.n).slice(0, limit);
    };
    const channels = table(base, basePrev, (r) => label(r.channel), 20);
    const top = channels.slice(0, 4).map((c) => c.k);
    const b = bucketList(range.from, range.to, range.gran);
    const idx = new Map(b.map((k, i) => [k, i]));
    const series = b.map((k) => ({ label: bucketLabel(k, range.gran), key: k, ...Object.fromEntries([...top, "Andere"].map((t) => [t, 0])) })) as Record<string, number | string>[];
    for (const r of base) {
      const i = idx.get(bucketOf(dayKey(r.created), range.gran));
      if (i == null) continue;
      const k = top.includes(label(r.channel)) ? label(r.channel) : "Andere";
      series[i][k] = (series[i][k] as number) + 1;
    }
    const switches = new Map<string, number>();
    for (const r of base) if (r.tracked && r.firstChannel !== r.channel) { const k = `${label(r.firstChannel)} → ${label(r.channel)}`; switches.set(k, (switches.get(k) ?? 0) + 1); }
    const lag = base.map((r) => r.visitToLeadH).filter((x): x is number => x != null);
    return {
      base, channels, top, series,
      sources: table(base, basePrev, (r) => r.source),
      campaigns: table(base, basePrev, (r) => r.campaign),
      terms: table(base, basePrev, (r) => r.term),
      landings: table(base, basePrev, (r) => r.landing),
      heard: [...table(cur, prev, (r) => r.heardVia, 10).map((x) => [x.k, x.n] as [string, number])],
      heardMissing: cur.filter((r) => !r.heardVia).length,
      switches: [...switches.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8),
      tracked: cur.filter((r) => r.tracked).length,
      ads: base.filter((r) => r.clickAd).length,
      lagMed: median(lag) == null ? null : median(lag)! / 24,
      sameDay: lag.length ? lag.filter((h) => h < 24).length / lag.length : null,
      multiVisit: base.filter((r) => r.tracked && r.firstLanding != null && r.visitToLeadH != null && r.visitToLeadH >= 1).length,
    };
  }, [cur, prev, onlyTracked, channelLabels, range]);

  /* ---------- vergelijken: tot 4 waarden van één dimensie naast elkaar ---------- */
  const vs = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of cur) { const k = dimValue(r, vsDim, channelLabels); counts.set(k, (counts.get(k) ?? 0) + 1); }
    const all = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
    const sel = (vsSel ?? all.slice(0, 4)).filter((k) => all.includes(k)).slice(0, 4);
    const b = bucketList(range.from, range.to, range.gran);
    const series = b.map((k) => {
      const row: Record<string, number | string> = { label: bucketLabel(k, range.gran), key: k };
      sel.forEach((v) => { row[v] = 0; });
      return row;
    });
    const idx = new Map(b.map((k, i) => [k, i]));
    const groups = new Map<string, Row[]>(sel.map((v) => [v, []]));
    for (const r of cur) {
      const v = dimValue(r, vsDim, channelLabels);
      if (!groups.has(v)) continue;
      groups.get(v)!.push(r);
      const i = idx.get(bucketOf(dayKey(r.created), range.gran));
      if (i == null) continue;
      const add = vsMetric === "n" ? 1 : r.status === "done" ? (vsMetric === "done" ? 1 : Math.round(r.value / 100)) : 0;
      series[i][v] = (series[i][v] as number) + add;
    }
    const prevGroups = new Map<string, Row[]>(sel.map((v) => [v, []]));
    for (const r of prev) { const v = dimValue(r, vsDim, channelLabels); if (prevGroups.has(v)) prevGroups.get(v)!.push(r); }
    const stats = sel.map((v) => ({ v, m: metrics(groups.get(v) ?? []), pm: range.cmp ? metrics(prevGroups.get(v) ?? []) : null }));
    return { all, sel, series, stats };
  }, [cur, prev, vsDim, vsSel, vsMetric, range, channelLabels]);
  function toggleVs(v: string) {
    const curSel = vs.sel;
    if (curSel.includes(v)) setVsSel(curSel.filter((x) => x !== v));
    else if (curSel.length < 4) setVsSel([...curSel, v]);
  }

  /* ---------- export ---------- */
  function exportCsv() {
    const head = [DIMS.find((d) => d.key === dim)!.label, "Aanvragen", "Vorige periode", "Toestel binnen", "Afgewerkt", "Conversie", "Inkoopwaarde (EUR)", "Gemiddelde prijs (EUR)", "Geannuleerd"];
    const lines = breakdown.map((r) => [r.k, r.n, r.prevN, r.received, r.done, r.conv == null ? "" : (r.conv * 100).toFixed(1), (r.value / 100).toFixed(2), r.avg == null ? "" : (r.avg / 100).toFixed(2), r.cancelled]);
    const esc = (v: unknown) => `"${String(v).replace(/"/g, '""')}"`;
    const csv = [head, ...lines].map((l) => l.map(esc).join(";")).join("\n");
    const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `buyback-analyse-${dim}-${range.from}-${range.to}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const activeFilters = Object.values(filters).filter(Boolean).length;
  const cmpLabel = range.cmp ? `${fmtDay(range.cmp.from)} – ${fmtDay(range.cmp.to)}` : null;
  const shown = showAll ? breakdown : breakdown.slice(0, 15);
  const maxN = Math.max(1, ...breakdown.map((r) => r.n));
  const funnel = [
    { label: "Aanvragen", n: m.n },
    { label: "Toestel binnen", n: m.received },
    { label: "Goedgekeurd", n: m.approved },
    { label: "Afgewerkt", n: m.done },
  ];

  return (
    <div className={`${s.wrap} ${uiFont.className}`}>
      <header className={s.head}>
        <div>
          <Link href="/admin/leads" className={s.back}>← Leads</Link>
          <h1>Analyse buyback</h1>
          <p className={s.sub}>
            {fmtDay(range.from)} – {fmtDay(range.to)}
            {cmpLabel && <> · vergeleken met {cmpLabel}</>}
            {" · "}{nf.format(cur.length)} aanvragen
          </p>
        </div>
        <button type="button" className={s.ghost} onClick={exportCsv}>Exporteren (CSV)</button>
      </header>

      {loadError && <div role="alert" className={s.alert}>Niet alle leads konden geladen worden. Herlaad de pagina.</div>}

      <section className={s.controls} aria-label="Periode en filters">
        <div className={s.segment} role="group" aria-label="Periode">
          {PRESETS.map((p) => (
            <button key={p.key} type="button" aria-pressed={preset === p.key} onClick={() => setPreset(p.key)}>{p.label}</button>
          ))}
        </div>
        {preset === "custom" && (
          <div className={s.dates}>
            <label>Van<input type="date" value={customFrom} min={firstKey} max={todayKey()} onChange={(e) => setCustomFrom(e.target.value)} /></label>
            <label>Tot<input type="date" value={customTo} min={firstKey} max={todayKey()} onChange={(e) => setCustomTo(e.target.value)} /></label>
          </div>
        )}
        <label className={s.select}>Vergelijk met
          <select value={compare} onChange={(e) => setCompare(e.target.value as Compare)}>
            <option value="prev">Vorige periode</option>
            <option value="year">Zelfde periode vorig jaar</option>
            <option value="none">Niet vergelijken</option>
          </select>
        </label>
        <div className={s.filterRow}>
          <label className={s.select}>Categorie
            <select value={filters.cat} onChange={(e) => setFilters({ ...filters, cat: e.target.value })}>
              <option value="">Alle</option>
              {options.cat.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <label className={s.select}>Herkomst
            <select value={filters.channel} onChange={(e) => setFilters({ ...filters, channel: e.target.value })}>
              <option value="">Alle</option>
              {options.channel.map((c) => <option key={c} value={c}>{channelLabels[c] ?? c}</option>)}
            </select>
          </label>
          <label className={s.select}>Levering
            <select value={filters.method} onChange={(e) => setFilters({ ...filters, method: e.target.value })}>
              <option value="">Alle</option>
              {options.method.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <label className={s.select}>Uitbetaling
            <select value={filters.payout} onChange={(e) => setFilters({ ...filters, payout: e.target.value })}>
              <option value="">Alle</option>
              <option value="voucher">Tegoedbon</option>
              <option value="transfer">Overschrijving</option>
            </select>
          </label>
          <label className={s.select}>Taal
            <select value={filters.lang} onChange={(e) => setFilters({ ...filters, lang: e.target.value })}>
              <option value="">Alle</option>
              <option value="nl">NL</option>
              <option value="fr">FR</option>
              <option value="en">EN</option>
            </select>
          </label>
          {activeFilters > 0 && <button type="button" className={s.link} onClick={() => setFilters(NO_FILTERS)}>Filters wissen ({activeFilters})</button>}
        </div>
      </section>

      {/* ---------- kerncijfers ---------- */}
      <section className={s.kpis} aria-label="Kerncijfers">
        <Kpi label="Aanvragen" value={nf.format(m.n)} cur={m.n} prev={pm?.n} />
        <Kpi label="Toestel binnen" value={nf.format(m.received)} note={pct(m.recRate) + " van de aanvragen"} cur={m.received} prev={pm?.received} />
        <Kpi label="Afgewerkt" value={nf.format(m.done)} note={"conversie " + pct(m.conv)} cur={m.done} prev={pm?.done} />
        <Kpi label="Inkoopwaarde afgewerkt" value={euro(m.value)} cur={m.value} prev={pm?.value} />
        <Kpi label="Gemiddelde aankoopprijs" value={m.avg == null ? "–" : euro(m.avg)} cur={m.avg} prev={pm?.avg} />
        <Kpi label="Geannuleerd" value={pct(m.cancelRate)} note={nf.format(m.cancelled) + " aanvragen"} cur={m.cancelRate} prev={pm?.cancelRate} rate lowerIsBetter />
        <Kpi label="Aanvraag → toestel binnen" value={days(m.tReceive)} note="mediaan" cur={m.tReceive} prev={pm?.tReceive} lowerIsBetter />
        <Kpi label="Binnen → afgewerkt" value={days(m.tFinish)} note="mediaan" cur={m.tFinish} prev={pm?.tFinish} lowerIsBetter />
      </section>

      <section className={s.strip} aria-label="Stroom en openstaand">
        <div>
          <span className={s.stripLabel}>Afgewerkt in deze periode</span>
          <strong>{nf.format(flow.cur.n)} toestellen · {euro(flow.cur.value)}</strong>
          <small>op datum van afwerking, ook voor oudere aanvragen{flow.prev ? ` · vorige: ${nf.format(flow.prev.n)} · ${euro(flow.prev.value)}` : ""}</small>
        </div>
        <div>
          <span className={s.stripLabel}>Nu open</span>
          <strong>{nf.format(openNow.n)} leads · {euro(openNow.value)}</strong>
          <small>{nf.format(openNow.waiting)} wachten op het toestel, {nf.format(openNow.n - openNow.waiting)} zijn binnen</small>
        </div>
      </section>

      {/* ---------- trend ---------- */}
      <section className={s.card}>
        <div className={s.cardHead}>
          <h2>{trendMetric === "n" ? "Aanvragen" : trendMetric === "done" ? "Afgewerkt" : "Inkoopwaarde (€)"} per {range.gran === "day" ? "dag" : range.gran === "week" ? "week" : "maand"}</h2>
          <div className={s.segment} role="group" aria-label="Maat">
            {([["n", "Aanvragen"], ["done", "Afgewerkt"], ["value", "Inkoopwaarde"]] as const).map(([k, l]) => (
              <button key={k} type="button" aria-pressed={trendMetric === k} onClick={() => setTrendMetric(k)}>{l}</button>
            ))}
          </div>
        </div>
        <Legend items={[{ c: C.current, l: "Deze periode" }, ...(range.cmp ? [{ c: C.compare, l: compare === "year" ? "Vorig jaar" : "Vorige periode", dash: true }] : [])]} />
        <div className={s.chart} style={{ height: 300 }}>
          <ResponsiveContainer>
            <ComposedChart data={trend} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barCategoryGap="22%">
              <CartesianGrid vertical={false} stroke="#e9eef2" />
              <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: "#dce4eb" }} tick={{ fontSize: 12, fill: "#6f8293" }} interval="preserveStartEnd" minTickGap={16} />
              <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 12, fill: "#6f8293" }} width={48} tickFormatter={(v) => (trendMetric === "value" ? `€${nf.format(v)}` : nf.format(v))} />
              <Tooltip cursor={{ fill: "rgba(10,111,174,.06)" }} content={<TrendTip metric={trendMetric} gran={range.gran} />} />
              <Bar dataKey="cur" fill={C.current} radius={[4, 4, 0, 0]} maxBarSize={36} isAnimationActive={false} />
              {range.cmp && <Line dataKey="cmp" stroke={C.compare} strokeWidth={2} strokeDasharray="5 4" dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        <button type="button" className={s.link} onClick={() => setShowTrendTable((v) => !v)}>{showTrendTable ? "Tabel verbergen" : "Als tabel tonen"}</button>
        {showTrendTable && (
          <div className={s.tableWrap}>
            <table className={s.table}>
              <thead><tr><th>Periode</th><th className={s.num}>Deze periode</th>{range.cmp && <th className={s.num}>Vergelijking</th>}</tr></thead>
              <tbody>{trend.map((t) => <tr key={t.key}><td>{t.label}</td><td className={s.num}>{nf.format(t.cur)}</td>{range.cmp && <td className={s.num}>{t.cmp == null ? "–" : nf.format(t.cmp)}</td>}</tr>)}</tbody>
            </table>
          </div>
        )}
      </section>

      <div className={s.grid2}>
        {/* ---------- trechter ---------- */}
        <section className={s.card}>
          <div className={s.cardHead}><h2>Van aanvraag tot aankoop</h2></div>
          <ol className={s.funnel}>
            {funnel.map((f, i) => {
              const base = funnel[0].n || 1;
              const drop = i ? funnel[i - 1].n - f.n : 0;
              return (
                <li key={f.label}>
                  <div className={s.funnelTop}><span>{f.label}</span><strong>{nf.format(f.n)}</strong><em>{pct(f.n / base)}</em></div>
                  <div className={s.funnelTrack}><span style={{ width: `${(f.n / base) * 100}%` }} /></div>
                  {i > 0 && drop > 0 && <small>{nf.format(drop)} kwamen niet verder ({pct(drop / (funnel[i - 1].n || 1))})</small>}
                </li>
              );
            })}
          </ol>
          <p className={s.note}>{nf.format(m.open)} aanvragen lopen nog, {nf.format(m.failed)} werden afgekeurd en {nf.format(m.cancelled)} geannuleerd, waarvan {nf.format(reasons.cancelBeforeReceipt)} vóór het toestel binnen was.</p>
        </section>

        {/* ---------- uitkomst per periode ---------- */}
        <section className={s.card}>
          <div className={s.cardHead}><h2>Uitkomst van de aanvragen per {range.gran === "day" ? "dag" : range.gran === "week" ? "week" : "maand"}</h2></div>
          <Legend items={(["done", "open", "failed", "cancelled"] as Outcome[]).map((o) => ({ c: C[o], l: OUTCOME_LABEL[o] }))} />
          <div className={s.chart} style={{ height: 260 }}>
            <ResponsiveContainer>
              <BarChart data={trend} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barCategoryGap="22%">
                <CartesianGrid vertical={false} stroke="#e9eef2" />
                <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: "#dce4eb" }} tick={{ fontSize: 12, fill: "#6f8293" }} interval="preserveStartEnd" minTickGap={16} />
                <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 12, fill: "#6f8293" }} width={36} />
                <Tooltip cursor={{ fill: "rgba(10,111,174,.06)" }} content={<OutcomeTip />} />
                {(["done", "open", "failed", "cancelled"] as Outcome[]).map((o, i, arr) => (
                  <Bar key={o} dataKey={o} stackId="o" fill={C[o]} stroke="#fff" strokeWidth={1} radius={i === arr.length - 1 ? [4, 4, 0, 0] : 0} isAnimationActive={false} />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      {/* ---------- herkomst ---------- */}
      <section className={s.card}>
        <div className={s.cardHead}>
          <h2>Herkomst van de aanvragen</h2>
          <label className={s.check}><input type="checkbox" checked={onlyTracked} onChange={(e) => setOnlyTracked(e.target.checked)} /> Alleen aanvragen met herkomst</label>
        </div>
        <p className={s.note}>Herkomst wordt bijgehouden sinds 3 december 2026. {nf.format(origin.tracked)} van de {nf.format(cur.length)} aanvragen in deze periode hebben herkomst. Het kanaal is het laatste bezoek met een herkenbare bron, het eerste kanaal is het allereerste bezoek.</p>
        <div className={s.mini4}>
          <div><span>Met herkomst</span><strong>{nf.format(origin.tracked)}</strong><small>{pct(cur.length ? origin.tracked / cur.length : null)} van de aanvragen</small></div>
          <div><span>Via een Google Ads-klik</span><strong>{nf.format(origin.ads)}</strong><small>met klik-ID van Google</small></div>
          <div><span>Eerste bezoek → aanvraag</span><strong>{days(origin.lagMed)}</strong><small>mediaan</small></div>
          <div><span>Aanvraag op de dag van het eerste bezoek</span><strong>{pct(origin.sameDay)}</strong><small>de rest kwam later terug</small></div>
        </div>

        <div className={s.tableWrap}>
          <table className={s.table}>
            <thead><tr><th>Kanaal</th><th className={s.num}>Aanvragen</th>{range.cmp && <th className={s.num}>Δ vergelijking</th>}<th className={s.num}>Binnen</th><th className={s.num}>Afgewerkt</th><th className={s.num}>Conversie</th><th className={s.num}>Inkoopwaarde</th><th className={s.num}>Gem. prijs</th><th className={s.num}>Geannuleerd</th></tr></thead>
            <tbody>
              {origin.channels.map((r) => (
                <tr key={r.k}>
                  <td><div className={s.dimCell}><span>{r.k}</span><span className={s.shareBar} aria-hidden="true"><span style={{ width: `${r.share * 100}%` }} /></span></div></td>
                  <td className={s.num}>{nf.format(r.n)} <small className={s.muted}>{pct(r.share)}</small></td>
                  {range.cmp && <td className={s.num}><Delta cur={r.n} prev={r.prevN} /></td>}
                  <td className={s.num}>{nf.format(r.received)}</td>
                  <td className={s.num}>{nf.format(r.done)}</td>
                  <td className={s.num}>{pct(r.conv)}</td>
                  <td className={s.num}>{euro(r.value)}</td>
                  <td className={s.num}>{r.avg == null ? "–" : euro(r.avg)}</td>
                  <td className={s.num}>{pct(r.cancelRate)}</td>
                </tr>
              ))}
              {!origin.channels.length && <tr><td colSpan={9} className={s.empty}>Geen aanvragen met herkomst in deze periode.</td></tr>}
            </tbody>
          </table>
        </div>

        {origin.channels.length > 0 && (
          <>
            <h3 className={s.h3}>Aanvragen per kanaal per {range.gran === "day" ? "dag" : range.gran === "week" ? "week" : "maand"}</h3>
            <Legend items={[...origin.top.map((t, i) => ({ c: SERIES[i], l: t })), { c: "#9aa8b5", l: "Andere" }]} />
            <div className={s.chart} style={{ height: 240 }}>
              <ResponsiveContainer>
                <BarChart data={origin.series} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barCategoryGap="22%">
                  <CartesianGrid vertical={false} stroke="#e9eef2" />
                  <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: "#dce4eb" }} tick={{ fontSize: 12, fill: "#6f8293" }} interval="preserveStartEnd" minTickGap={16} />
                  <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 12, fill: "#6f8293" }} width={36} />
                  <Tooltip cursor={{ fill: "rgba(10,111,174,.06)" }} content={<VsTip sel={[...origin.top, "Andere"]} metric="n" colors={[...SERIES.slice(0, origin.top.length), "#9aa8b5"]} />} />
                  {[...origin.top, "Andere"].map((t, i, arr) => <Bar key={t} dataKey={t} stackId="c" fill={i < origin.top.length ? SERIES[i] : "#9aa8b5"} stroke="#fff" strokeWidth={1} radius={i === arr.length - 1 ? [4, 4, 0, 0] : 0} isAnimationActive={false} />)}
                </BarChart>
              </ResponsiveContainer>
            </div>
          </>
        )}

        <div className={s.grid2}>
          <OriginTable title="Bronnen" note="UTM-bron of de website waarvan de bezoeker kwam" rows={origin.sources} />
          <OriginTable title="Campagnes" note="UTM-campagne, bv. van Google Ads of de nieuwsbrief" rows={origin.campaigns} />
          <OriginTable title="Landingspagina's" note="eerste pagina van het laatste bezoek" rows={origin.landings} />
          {origin.terms.length > 0 ? <OriginTable title="Zoekwoorden" note="UTM-zoekwoord, als de advertentie dat meegeeft" rows={origin.terms} /> : (
            <div>
              <h3 className={s.h3}>Kanaalwissels</h3>
              <p className={s.note}>Eerste bezoek via het ene kanaal, aanvraag via een ander.</p>
              <BarList items={origin.switches} total={origin.switches.reduce((a, [, n]) => a + n, 0)} empty="Geen wissels: eerste en laatste kanaal waren telkens hetzelfde." />
            </div>
          )}
        </div>

        <div className={s.grid2}>
          {origin.terms.length > 0 && (
            <div>
              <h3 className={s.h3}>Kanaalwissels</h3>
              <p className={s.note}>Eerste bezoek via het ene kanaal, aanvraag via een ander.</p>
              <BarList items={origin.switches} total={origin.switches.reduce((a, [, n]) => a + n, 0)} empty="Geen wissels: eerste en laatste kanaal waren telkens hetzelfde." />
            </div>
          )}
          <div>
            <h3 className={s.h3}>Antwoord op "Hoe ken je ons?"</h3>
            <p className={s.note}>{nf.format(origin.heardMissing)} van de {nf.format(cur.length)} aanvragen hebben geen antwoord.</p>
            <BarList items={origin.heard} total={origin.heard.reduce((a, [, n]) => a + n, 0)} empty="Nog geen antwoorden in deze periode." />
          </div>
        </div>
      </section>

      {/* ---------- vergelijken ---------- */}
      <section className={s.card}>
        <div className={s.cardHead}>
          <h2>Vergelijken per {DIMS.find((d) => d.key === vsDim)!.label.toLowerCase()}</h2>
          <div className={s.segment} role="group" aria-label="Vergelijken per">
            {DIMS.map((d) => <button key={d.key} type="button" aria-pressed={vsDim === d.key} onClick={() => { setVsDim(d.key); setVsSel(null); }}>{d.label}</button>)}
          </div>
        </div>
        <div className={s.pickRow} role="group" aria-label="Kies tot vier waarden">
          {vs.all.slice(0, 30).map((v) => {
            const i = vs.sel.indexOf(v);
            return (
              <button key={v} type="button" className={s.pick} aria-pressed={i >= 0} disabled={i < 0 && vs.sel.length >= 4} onClick={() => toggleVs(v)}>
                {i >= 0 && <i style={{ background: SERIES[i] }} />}{v}
              </button>
            );
          })}
        </div>
        <p className={s.note}>Kies tot vier waarden. Standaard staan de vier grootste aangeduid.</p>
        {vs.sel.length > 0 ? (
          <>
            <div className={s.cardHead}>
              <Legend items={vs.sel.map((v, i) => ({ c: SERIES[i], l: v }))} />
              <div className={s.segment} role="group" aria-label="Maat">
                {([["n", "Aanvragen"], ["done", "Afgewerkt"], ["value", "Inkoopwaarde"]] as const).map(([k, l]) => (
                  <button key={k} type="button" aria-pressed={vsMetric === k} onClick={() => setVsMetric(k)}>{l}</button>
                ))}
              </div>
            </div>
            <div className={s.chart} style={{ height: 280 }}>
              <ResponsiveContainer>
                <LineChart data={vs.series} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                  <CartesianGrid vertical={false} stroke="#e9eef2" />
                  <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: "#dce4eb" }} tick={{ fontSize: 12, fill: "#6f8293" }} interval="preserveStartEnd" minTickGap={16} />
                  <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 12, fill: "#6f8293" }} width={48} tickFormatter={(v) => (vsMetric === "value" ? `€${nf.format(v)}` : nf.format(v))} />
                  <Tooltip content={<VsTip sel={vs.sel} metric={vsMetric} />} />
                  {vs.sel.map((v, i) => <Line key={v} dataKey={v} stroke={SERIES[i]} strokeWidth={2} dot={false} activeDot={{ r: 4, stroke: "#fff", strokeWidth: 2 }} isAnimationActive={false} />)}
                </LineChart>
              </ResponsiveContainer>
            </div>
            <div className={s.tableWrap}>
              <table className={s.table}>
                <thead>
                  <tr><th />{vs.stats.map((x, i) => <th key={x.v} className={s.num}><span className={s.vsHead}><i style={{ background: SERIES[i] }} />{x.v}</span></th>)}</tr>
                </thead>
                <tbody>
                  {([
                    ["Aanvragen", (q: Metrics) => q.n, (v: number | null) => nf.format(v ?? 0), false, false],
                    ["Toestel binnen", (q: Metrics) => q.received, (v: number | null) => nf.format(v ?? 0), false, false],
                    ["Afgewerkt", (q: Metrics) => q.done, (v: number | null) => nf.format(v ?? 0), false, false],
                    ["Conversie", (q: Metrics) => q.conv, pct, true, false],
                    ["Inkoopwaarde", (q: Metrics) => q.value, (v: number | null) => euro(v ?? 0), false, false],
                    ["Gemiddelde prijs", (q: Metrics) => q.avg, (v: number | null) => (v == null ? "–" : euro(v)), false, false],
                    ["Geannuleerd", (q: Metrics) => q.cancelRate, pct, true, true],
                    ["Aanvraag → binnen", (q: Metrics) => q.tReceive, days, false, true],
                    ["Binnen → afgewerkt", (q: Metrics) => q.tFinish, days, false, true],
                  ] as [string, (q: Metrics) => number | null, (v: number | null) => string, boolean, boolean][]).map(([label, get, fmt, rate, lower]) => {
                    const vals = vs.stats.map((x) => get(x.m));
                    const nums = vals.filter((v): v is number => v != null);
                    const best = nums.length > 1 ? (lower ? Math.min(...nums) : Math.max(...nums)) : null;
                    return (
                      <tr key={label}>
                        <td>{label}</td>
                        {vs.stats.map((x, i) => (
                          <td key={x.v} className={s.num}>
                            <span className={vals[i] != null && vals[i] === best ? s.best : undefined}>{fmt(vals[i])}</span>
                            {x.pm && <span className={s.vsDelta}><Delta cur={vals[i]} prev={get(x.pm)} rate={rate} lowerIsBetter={lower} /></span>}
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className={s.note}>Vetgedrukt = beste waarde van de gekozen kolommen. De pijltjes vergelijken elke kolom met {compare === "year" ? "dezelfde periode vorig jaar" : "de vorige periode"}.</p>
          </>
        ) : <p className={s.empty}>Kies minstens één waarde.</p>}
      </section>

      {/* ---------- uitsplitsing ---------- */}
      <section className={s.card}>
        <div className={s.cardHead}>
          <h2>Uitgesplitst per {DIMS.find((d) => d.key === dim)!.label.toLowerCase()}</h2>
          <div className={s.segment} role="group" aria-label="Uitsplitsen per">
            {DIMS.map((d) => <button key={d.key} type="button" aria-pressed={dim === d.key} onClick={() => { setDim(d.key); setShowAll(false); }}>{d.label}</button>)}
          </div>
        </div>
        {dim === "channel" && <p className={s.note}>Herkomst wordt bijgehouden sinds 3 december 2026. Oudere aanvragen staan onder Onbekend.</p>}
        <div className={s.tableWrap}>
          <table className={s.table}>
            <thead>
              <tr>
                {([["k", DIMS.find((d) => d.key === dim)!.label, false], ["n", "Aanvragen", true], ["prevN", range.cmp ? "Δ vergelijking" : "", true], ["received", "Binnen", true], ["done", "Afgewerkt", true], ["conv", "Conversie", true], ["value", "Inkoopwaarde", true], ["avg", "Gem. prijs", true], ["cancelRate", "Geannuleerd", true]] as const)
                  .filter(([k]) => k !== "prevN" || range.cmp)
                  .map(([k, l, num]) => (
                    <th key={k} className={num ? s.num : undefined} aria-sort={sort.key === k ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
                      <button type="button" onClick={() => setSort({ key: k, dir: sort.key === k ? (sort.dir === 1 ? -1 : 1) : k === "k" ? 1 : -1 })}>{l}{sort.key === k ? (sort.dir === 1 ? " ↑" : " ↓") : ""}</button>
                    </th>
                  ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.k}>
                  <td>
                    <div className={s.dimCell}><span>{r.k}</span><span className={s.shareBar} aria-hidden="true"><span style={{ width: `${(r.n / maxN) * 100}%` }} /></span></div>
                  </td>
                  <td className={s.num}>{nf.format(r.n)} <small className={s.muted}>{pct(r.share)}</small></td>
                  {range.cmp && <td className={s.num}><Delta cur={r.n} prev={r.prevN} /></td>}
                  <td className={s.num}>{nf.format(r.received)}</td>
                  <td className={s.num}>{nf.format(r.done)}</td>
                  <td className={s.num}>{pct(r.conv)}</td>
                  <td className={s.num}>{euro(r.value)}</td>
                  <td className={s.num}>{r.avg == null ? "–" : euro(r.avg)}</td>
                  <td className={s.num}>{pct(r.cancelRate)}</td>
                </tr>
              ))}
              {!breakdown.length && <tr><td colSpan={9} className={s.empty}>Geen aanvragen in deze periode.</td></tr>}
            </tbody>
            {breakdown.length > 1 && (
              <tfoot>
                <tr>
                  <td>Totaal</td>
                  <td className={s.num}>{nf.format(m.n)}</td>
                  {range.cmp && <td className={s.num}><Delta cur={m.n} prev={pm?.n ?? 0} /></td>}
                  <td className={s.num}>{nf.format(m.received)}</td>
                  <td className={s.num}>{nf.format(m.done)}</td>
                  <td className={s.num}>{pct(m.conv)}</td>
                  <td className={s.num}>{euro(m.value)}</td>
                  <td className={s.num}>{m.avg == null ? "–" : euro(m.avg)}</td>
                  <td className={s.num}>{pct(m.cancelRate)}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        {breakdown.length > 15 && <button type="button" className={s.link} onClick={() => setShowAll((v) => !v)}>{showAll ? "Toon de top 15" : `Toon alle ${breakdown.length}`}</button>}
      </section>

      <div className={s.grid3}>
        <section className={s.card}>
          <div className={s.cardHead}><h2>Redenen van annulatie</h2></div>
          <BarList items={reasons.cancel} total={m.cancelled} empty="Geen annulaties in deze periode." />
        </section>
        <section className={s.card}>
          <div className={s.cardHead}><h2>Afgekeurd na controle</h2></div>
          <BarList items={reasons.fail} total={m.failed} empty="Geen afkeuringen in deze periode." />
        </section>
        <section className={s.card}>
          <div className={s.cardHead}><h2>Bewijs van eigendom</h2></div>
          <BarList items={reasons.proof} total={reasons.proof.reduce((a, [, n]) => a + n, 0)} empty="Nog geen bewijs gevraagd in deze periode." />
        </section>
      </div>

      <div className={s.grid2}>
        <section className={s.card}>
          <div className={s.cardHead}><h2>Doorlooptijden</h2></div>
          <div className={s.tableWrap}>
            <table className={s.table}>
              <thead><tr><th>Stap</th><th className={s.num}>Mediaan</th><th className={s.num}>3 op 4 binnen</th><th className={s.num}>Leads</th></tr></thead>
              <tbody>{timing.stages.map((t) => <tr key={t.label}><td>{t.label}</td><td className={s.num}><strong>{days(t.med)}</strong></td><td className={s.num}>{days(t.p75)}</td><td className={s.num}>{nf.format(t.n)}</td></tr>)}</tbody>
            </table>
          </div>
          <h3 className={s.h3}>Open leads volgens ouderdom</h3>
          <div className={s.tableWrap}>
            <table className={s.table}>
              <thead><tr><th>Ouderdom</th><th className={s.num}>Wacht op toestel</th><th className={s.num}>Toestel binnen</th></tr></thead>
              <tbody>{timing.aging.map((a) => <tr key={a.label}><td>{a.label}</td><td className={s.num}>{nf.format(a.waiting)}</td><td className={s.num}>{nf.format(a.inside)}</td></tr>)}</tbody>
            </table>
          </div>
          <p className={s.note}>Wachten op toestel telt vanaf de aanvraag, binnen vanaf de ontvangst. Alle open leads, los van de gekozen periode.</p>
        </section>

        <section className={s.card}>
          <div className={s.cardHead}><h2>Wanneer komen de aanvragen binnen?</h2></div>
          <div className={s.heat} role="table" aria-label="Aanvragen per weekdag en uur">
            <div role="row" className={s.heatRow}>
              <span role="columnheader" />
              {Array.from({ length: 24 }, (_, h) => <span key={h} role="columnheader" className={s.heatHour}>{h % 3 === 0 ? h : ""}</span>)}
            </div>
            {heat.grid.map((row, d) => (
              <div role="row" key={d} className={s.heatRow}>
                <span role="rowheader" className={s.heatDay}>{WEEKDAY_NL[d]}</span>
                {row.map((v, h) => {
                  const step = v ? Math.min(HEAT.length - 1, 1 + Math.floor((v / heat.max) * (HEAT.length - 2))) : 0;
                  return <span key={h} role="cell" className={s.heatCell} style={{ background: HEAT[step] }} title={`${WEEKDAY_NL[d]} ${h}:00–${h}:59: ${v} aanvragen`} aria-label={`${WEEKDAY_NL[d]} ${h} uur: ${v}`} />;
                })}
              </div>
            ))}
          </div>
          <div className={s.heatScale}><span>Minder</span>{HEAT.map((c) => <i key={c} style={{ background: c }} />)}<span>Meer</span></div>
          <p className={s.note}>Tijd in België. Beweeg over een vakje voor het aantal.</p>
        </section>
      </div>

      <div className={s.grid2}>
        <section className={s.card}>
          <div className={s.cardHead}><h2>Prijsaanpassingen na controle</h2></div>
          <div className={s.mini}>
            <div><span>Aangepast</span><strong>{nf.format(priceAdj.n)}</strong><small>{pct(priceAdj.share)} van de binnengekomen toestellen</small></div>
            <div><span>Verschil in totaal</span><strong>{priceAdj.total ? (priceAdj.total > 0 ? "+" : "−") + euro(Math.abs(priceAdj.total)) : "€ 0"}</strong><small>tegenover het eerste bod</small></div>
            <div><span>Gemiddeld per toestel</span><strong>{priceAdj.avgPct == null ? "–" : (priceAdj.avgPct > 0 ? "+" : "") + pct(priceAdj.avgPct)}</strong><small>van het eerste bod</small></div>
          </div>
          {priceAdj.models.length > 0 && (
            <div className={s.tableWrap}>
              <table className={s.table}>
                <thead><tr><th>Model</th><th className={s.num}>Aangepast</th><th className={s.num}>Verschil</th></tr></thead>
                <tbody>{priceAdj.models.map(([k, v]) => <tr key={k}><td>{k}</td><td className={s.num}>{v.n}</td><td className={s.num}>{v.diff > 0 ? "+" : "−"}{euro(Math.abs(v.diff))}</td></tr>)}</tbody>
              </table>
            </div>
          )}
        </section>

        <section className={s.card}>
          <div className={s.cardHead}><h2>Team in deze periode</h2></div>
          {team.length ? (
            <div className={s.tableWrap}>
              <table className={s.table}>
                <thead><tr><th>Medewerker</th><th className={s.num}>Ontvangen</th><th className={s.num}>Goedgekeurd</th><th className={s.num}>Afgewerkt</th></tr></thead>
                <tbody>{team.map(([k, v]) => <tr key={k}><td>{k}</td><td className={s.num}>{v.received}</td><td className={s.num}>{v.approved}</td><td className={s.num}>{v.done}</td></tr>)}</tbody>
              </table>
            </div>
          ) : <p className={s.empty}>Geen handelingen in deze periode.</p>}
          <p className={s.note}>Telt wie de status als eerste zette, op de datum van die stap.</p>
        </section>
      </div>

      <p className={s.foot}>Testaanvragen tellen niet mee. Bijgewerkt {new Date(generatedAt).toLocaleString("nl-BE", { timeZone: TZ })}.</p>
    </div>
  );
}

/* ---------- onderdelen ---------- */
function Delta({ cur, prev, rate, lowerIsBetter }: { cur: number | null | undefined; prev: number | null | undefined; rate?: boolean; lowerIsBetter?: boolean }) {
  if (cur == null || prev == null) return <span className={s.muted}>–</span>;
  if (rate) {
    const d = (cur - prev) * 100;
    if (Math.abs(d) < 0.05) return <span className={s.flat}>= gelijk</span>;
    const good = lowerIsBetter ? d < 0 : d > 0;
    return <span className={good ? s.up : s.down}>{d > 0 ? "▲" : "▼"} {Math.abs(d).toFixed(1).replace(".", ",")} ptn</span>;
  }
  if (!prev) return cur ? <span className={s.flat}>nieuw</span> : <span className={s.muted}>–</span>;
  const d = (cur - prev) / prev;
  if (Math.abs(d) < 0.005) return <span className={s.flat}>= gelijk</span>;
  const good = lowerIsBetter ? d < 0 : d > 0;
  return <span className={good ? s.up : s.down}>{d > 0 ? "▲" : "▼"} {Math.abs(d * 100).toFixed(0)} %</span>;
}

function Kpi({ label, value, note, cur, prev, rate, lowerIsBetter }: { label: string; value: string; note?: string; cur: number | null | undefined; prev: number | null | undefined; rate?: boolean; lowerIsBetter?: boolean }) {
  return (
    <div className={s.kpi}>
      <span className={s.kpiLabel}>{label}</span>
      <strong className={s.kpiValue}>{value}</strong>
      <span className={s.kpiFoot}>
        {prev !== undefined && <Delta cur={cur} prev={prev} rate={rate} lowerIsBetter={lowerIsBetter} />}
        {note && <span className={s.muted}>{note}</span>}
      </span>
    </div>
  );
}

function Legend({ items }: { items: { c: string; l: string; dash?: boolean }[] }) {
  return (
    <ul className={s.legend}>
      {items.map((i) => <li key={i.l}><i style={i.dash ? { background: "none", borderTop: `2px dashed ${i.c}`, height: 0 } : { background: i.c }} />{i.l}</li>)}
    </ul>
  );
}

function BarList({ items, total, empty }: { items: [string, number][]; total: number; empty: string }) {
  if (!items.length) return <p className={s.empty}>{empty}</p>;
  const max = Math.max(...items.map(([, n]) => n));
  return (
    <ul className={s.barList}>
      {items.map(([k, n]) => (
        <li key={k}>
          <div className={s.barTop}><span>{k}</span><strong>{n}</strong><em>{pct(total ? n / total : 0)}</em></div>
          <div className={s.barTrack}><span style={{ width: `${(n / max) * 100}%` }} /></div>
        </li>
      ))}
    </ul>
  );
}

function TrendTip({ active, payload, metric, gran }: any) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  const f = (v: number | undefined) => (v == null ? "–" : metric === "value" ? `€ ${nf.format(v)}` : nf.format(v));
  return (
    <div className={s.tip}>
      <strong>{gran === "week" ? `Week van ${p.label}` : p.label}</strong>
      <div><i style={{ background: C.current }} />Deze periode <b>{f(p.cur)}</b></div>
      {p.cmp !== undefined && <div><i style={{ background: C.compare }} />Vergelijking{p.cmpKey ? ` (${gran === "month" ? bucketLabel(p.cmpKey, "month") : bucketLabel(p.cmpKey, "day")})` : ""} <b>{f(p.cmp)}</b></div>}
    </div>
  );
}

function OutcomeTip({ active, payload }: any) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className={s.tip}>
      <strong>{p.label}</strong>
      {(["done", "open", "failed", "cancelled"] as Outcome[]).map((o) => (
        <Fragment key={o}><div><i style={{ background: C[o] }} />{OUTCOME_LABEL[o]} <b>{p[o]}</b></div></Fragment>
      ))}
    </div>
  );
}

function VsTip({ active, payload, sel, metric, colors }: any) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className={s.tip}>
      <strong>{p.label}</strong>
      {(sel as string[]).map((v, i) => <div key={v}><i style={{ background: colors?.[i] ?? SERIES[i] }} />{v} <b>{metric === "value" ? `€ ${nf.format(p[v] ?? 0)}` : nf.format(p[v] ?? 0)}</b></div>)}
    </div>
  );
}

function OriginTable({ title, note, rows }: { title: string; note: string; rows: (Metrics & { k: string; prevN: number; share: number })[] }) {
  return (
    <div>
      <h3 className={s.h3}>{title}</h3>
      <p className={s.note}>{note}</p>
      {rows.length ? (
        <div className={s.tableWrap}>
          <table className={s.table}>
            <thead><tr><th>{title.replace(/s$|'s$/, "")}</th><th className={s.num}>Aanvragen</th><th className={s.num}>Afgewerkt</th><th className={s.num}>Conversie</th><th className={s.num}>Waarde</th></tr></thead>
            <tbody>{rows.map((r) => <tr key={r.k}><td className={s.wrapCell}>{r.k}</td><td className={s.num}>{nf.format(r.n)}</td><td className={s.num}>{nf.format(r.done)}</td><td className={s.num}>{pct(r.conv)}</td><td className={s.num}>{euro(r.value)}</td></tr>)}</tbody>
          </table>
        </div>
      ) : <p className={s.empty}>Geen gegevens in deze periode.</p>}
    </div>
  );
}
