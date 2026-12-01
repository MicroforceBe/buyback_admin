type Bucket = { key: string; label: string };
type Row = {
  key: string; name: string; total: number; measured: number; newCount: number;
  newPercent: number; avgOriginal: number | null; under85: number; buckets: Record<string, number>;
};
export type BatteryData = { buckets: Bucket[]; total: Row; byModel: Row[]; bySupplier: Row[] };

const COLORS: Record<string, string> = { new: '#16a34a', '95': '#4ade80', '90': '#a3e635', '85': '#facc15', '80': '#fb923c', low: '#ef4444' };
const pct = (v: number) => new Intl.NumberFormat('nl-BE', { maximumFractionDigits: 0 }).format(v) + '%';
const pct1 = (v: number) => new Intl.NumberFormat('nl-BE', { maximumFractionDigits: 1 }).format(v) + '%';
const cell = 'border-b px-3 py-2';

function StackBar({ row, buckets }: { row: Row; buckets: Bucket[] }) {
  return <div className="flex h-3 w-full min-w-40 overflow-hidden rounded-full bg-slate-100" role="img"
    aria-label={buckets.map(b => `${b.label}: ${row.buckets[b.key] ?? 0}`).join(', ')}>
    {buckets.map(b => {
      const n = row.buckets[b.key] ?? 0;
      if (!n) return null;
      return <div key={b.key} style={{ width: `${(n / row.measured) * 100}%`, backgroundColor: COLORS[b.key] }} title={`${b.label}: ${n}`} />;
    })}
  </div>;
}

function BatteryTable({ title, first, rows, buckets }: { title: string; first: string; rows: Row[]; buckets: Bucket[] }) {
  return <section className="rounded-md border bg-white">
    <h3 className="border-b p-3 text-sm font-semibold">{title}</h3>
    {rows.length ? <div className="overflow-x-auto"><table className="w-full text-sm">
      <caption className="sr-only">{title}</caption>
      <thead className="bg-slate-50"><tr>
        <th scope="col" className={cell + ' text-left'}>{first}</th>
        <th scope="col" className={cell + ' text-right'}>Gemeten</th>
        <th scope="col" className={cell + ' text-right'}>Nieuwe batterij</th>
        <th scope="col" className={cell + ' text-right'}>Gem. originele batterij</th>
        <th scope="col" className={cell + ' text-right'}>Onder 85%</th>
        <th scope="col" className={cell + ' text-left'}>Verdeling</th>
      </tr></thead>
      <tbody>{rows.map(row => <tr key={row.key}>
        <th scope="row" className={cell + ' text-left font-medium'}>{row.name}{row.total > row.measured && <span className="block text-xs font-normal text-slate-500">{row.total - row.measured} zonder meting</span>}</th>
        <td className={cell + ' text-right tabular-nums'}>{row.measured}</td>
        <td className={cell + ' whitespace-nowrap text-right tabular-nums'}>{row.newCount} · {pct(row.newPercent)}</td>
        <td className={cell + ' text-right tabular-nums'}>{row.avgOriginal === null ? '–' : pct1(row.avgOriginal)}</td>
        <td className={cell + ' text-right tabular-nums'}>{row.under85}</td>
        <td className={cell + ' w-64'}><StackBar row={row} buckets={buckets} /></td>
      </tr>)}</tbody>
    </table></div> : <p className="p-3 text-sm text-slate-500">Nog geen batterijpercentages binnen deze selectie.</p>}
  </section>;
}

export default function BatteryAnalysis({ data }: { data: BatteryData }) {
  const t = data.total;
  let start = 0;
  const stops = data.buckets.map(b => {
    const n = t.buckets[b.key] ?? 0;
    const deg = t.measured ? (n / t.measured) * 360 : 0;
    const stop = `${COLORS[b.key]} ${start}deg ${start + deg}deg`;
    start += deg;
    return stop;
  }).join(', ');
  const donut = t.measured ? { background: `conic-gradient(${stops})` } : { background: '#f1f5f9' };
  return <section aria-labelledby="battery-title" className="space-y-3">
    <div>
      <h2 id="battery-title" className="text-base font-semibold">Batterijanalyse</h2>
      <p className="text-xs text-slate-500">Volgt de filters hierboven (periode en leverancier). Voorlopig telt batterij 100% als nieuwe batterij. Artikelen zonder batterijpercentage tellen niet mee in de percentages.</p>
    </div>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <div className="rounded-md border bg-white p-4"><div className="text-xs text-slate-500">Met batterijmeting</div><div className="mt-1 text-2xl font-semibold tabular-nums">{t.measured}</div><div className="text-xs text-slate-500">{t.total - t.measured} zonder meting</div></div>
      <div className="rounded-md border border-emerald-200 bg-emerald-50 p-4"><div className="text-xs text-emerald-800">Nieuwe batterij</div><div className="mt-1 text-2xl font-semibold tabular-nums text-emerald-900">{pct(t.newPercent)}</div><div className="text-xs text-emerald-800">{t.newCount} artikelen</div></div>
      <div className="rounded-md border bg-white p-4"><div className="text-xs text-slate-500">Gemiddelde originele batterij</div><div className="mt-1 text-2xl font-semibold tabular-nums">{t.avgOriginal === null ? '–' : pct1(t.avgOriginal)}</div><div className="text-xs text-slate-500">zonder de nieuwe batterijen</div></div>
      <div className="rounded-md border border-amber-200 bg-amber-50 p-4"><div className="text-xs text-amber-800">Originele batterij onder 85%</div><div className="mt-1 text-2xl font-semibold tabular-nums text-amber-900">{t.under85}</div><div className="text-xs text-amber-800">{t.measured ? pct(t.under85 / t.measured * 100) : '–'} van de gemeten artikelen</div></div>
    </div>
    <div className="flex flex-wrap items-center gap-6 rounded-md border bg-white p-4">
      <div className="relative h-32 w-32 shrink-0 rounded-full" style={donut} role="img" aria-label={`${pct(t.newPercent)} met nieuwe batterij`}>
        <div className="absolute inset-5 flex flex-col items-center justify-center rounded-full bg-white">
          <span className="text-xl font-semibold tabular-nums">{t.measured ? pct(t.newPercent) : '–'}</span>
          <span className="text-[10px] text-slate-500">nieuw</span>
        </div>
      </div>
      <ul className="grid gap-1 text-sm sm:grid-cols-2">
        {data.buckets.map(b => <li key={b.key} className="flex items-center gap-2">
          <span className="inline-block h-3 w-3 rounded-full" style={{ backgroundColor: COLORS[b.key] }} />
          <span className="w-28">{b.label}</span>
          <span className="tabular-nums text-slate-700">{t.buckets[b.key] ?? 0}{t.measured ? ` · ${pct((t.buckets[b.key] ?? 0) / t.measured * 100)}` : ''}</span>
        </li>)}
      </ul>
    </div>
    <div className="grid gap-3 2xl:grid-cols-2">
      <BatteryTable title="Batterij per model" first="Model" rows={data.byModel} buckets={data.buckets} />
      <BatteryTable title="Batterij per leverancier" first="Leverancier" rows={data.bySupplier} buckets={data.buckets} />
    </div>
  </section>;
}
