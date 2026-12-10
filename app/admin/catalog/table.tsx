//app/admin/catalog/table.tsx
'use client';

import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import type { CatalogRow } from './actions';
import { saveProofModeForModel,
  saveCatalogRowField,
  uploadCatalogRowImage,
  deleteCatalogRow,
  createCatalogRow,
  saveSearchTermsForModel,
  uploadCategoryImage, // 👈 categorie-image upload
} from './actions';

/* Zelfde mapping als in actions.ts */
const BRAND_BY_CATEGORY: Record<string, string> = {
  iPad: 'Apple',
  iPhone: 'Apple',
  Samsung: 'Samsung',
};

type Props = {
  category: string | null;
  rows: CatalogRow[];
  allCategories: string[];
  categoryImageUrl?: string | null; // 👈 nieuwe prop
};

type Draft = {
  brand: string;
  category: string; // als string in UI
  model: string;
  variant: string | null;
  capacity_gb: string; // als string in UI, naar number bij save
  base_price_cents: string; // idem
  active: boolean;
};

type SortKey = 'model' | 'variant' | 'capacity_gb' | 'base_price_cents';
type SortDir = 'asc' | 'desc';

function inferBrand(category: string | null, currentBrand: string): string {
  if (currentBrand?.trim()) return currentBrand.trim();
  if (category && BRAND_BY_CATEGORY[category]) return BRAND_BY_CATEGORY[category];
  return 'Apple'; // veilige default
}

export default function Table({
  category,
  rows,
  allCategories,
  categoryImageUrl: initialCategoryImageUrl,
}: Props) {
  const [localRows, setLocalRows] = useState<CatalogRow[]>(rows);
  const [pendingId, setPendingId] = useState<number | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  const [savingNew, startSavingNew] = useTransition();

  const [sortKey, setSortKey] = useState<SortKey | null>(null);
  const [sortDir, setSortDir] = useState<SortDir>('asc');

  // 🔹 zoektermen-draft per modelnaam
  const [searchDrafts, setSearchDrafts] = useState<Record<string, string>>({});
  // 🔹 zoektermen-blok inklapbaar, standaard dicht
  const [searchBlockOpen, setSearchBlockOpen] = useState(false);

  // 🔹 categorie-afbeelding (voor widget categorie-tegel)
  const [categoryImageUrl, setCategoryImageUrl] = useState<string | null>(
    initialCategoryImageUrl ?? null,
  );
  const [categoryImagePending, setCategoryImagePending] = useState(false);
  const categoryFileInputRef = useRef<HTMLInputElement | null>(null);

  // Nieuw-model draft state
  const [draft, setDraft] = useState<Draft>({
    brand: inferBrand(category, ''),
    category: category ?? '',
    model: '',
    variant: null,
    capacity_gb: '',
    base_price_cents: '',
    active: true,
  });

  // Sync houden met props.rows (bij filter/zoeken)
  useMemo(() => {
    setLocalRows(rows);
    setSortKey(null);
    setSortDir('asc');

    // zoektermen initialiseren per model
    const byModel: Record<string, string> = {};
    for (const r of rows) {
      if (!byModel[r.model]) {
        byModel[r.model] = r.search_terms ?? '';
      }
    }
    setSearchDrafts(byModel);

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);

  // categorie-image syncen met serverprop (bij refresh of cat-wissel)
  useEffect(() => {
    setCategoryImageUrl(initialCategoryImageUrl ?? null);
  }, [initialCategoryImageUrl]);

  // File inputs per rij (voor image upload)
  const fileInputs = useRef<Record<number, HTMLInputElement | null>>({});

  const showingAllCategories = !category;
  const showSearchTermsBlock = !!category; // alleen binnen specifieke categorie

  function toggleSort(column: SortKey) {
    setSortKey((prevKey) => {
      if (prevKey === column) {
        setSortDir((prevDir) => (prevDir === 'asc' ? 'desc' : 'asc'));
        return prevKey;
      }
      setSortDir('asc');
      return column;
    });
  }

  function sortIcon(column: SortKey) {
    if (sortKey !== column) return '⇅';
    return sortDir === 'asc' ? '▲' : '▼';
  }

  const displayRows = useMemo(() => {
    if (!sortKey) return localRows;

    const sorted = [...localRows].sort((a, b) => {
      let av: any;
      let bv: any;

      if (sortKey === 'model') {
        av = (a.model || '').toString().toLowerCase();
        bv = (b.model || '').toString().toLowerCase();
      } else if (sortKey === 'variant') {
        av = (a.variant || '').toString().toLowerCase();
        bv = (b.variant || '').toString().toLowerCase();
      } else if (sortKey === 'capacity_gb') {
        av = a.capacity_gb ?? 0;
        bv = b.capacity_gb ?? 0;
      } else {
        // base_price_cents
        av = a.base_price_cents ?? 0;
        bv = b.base_price_cents ?? 0;
      }

      if (av < bv) return -1;
      if (av > bv) return 1;
      return 0;
    });

    return sortDir === 'asc' ? sorted : sorted.reverse();
  }, [localRows, sortKey, sortDir]);

  async function onToggleActive(row: CatalogRow, next: boolean) {
    try {
      setPendingId(row.id);
      setLocalRows((prev) =>
        prev.map((r) => (r.id === row.id ? { ...r, active: next } : r)),
      );
      await saveCatalogRowField(row.id, 'active', next);
    } catch (e: any) {
      alert(e?.message || 'Opslaan mislukt');
      setLocalRows((prev) =>
        prev.map((r) => (r.id === row.id ? { ...r, active: row.active } : r)),
      );
    } finally {
      setPendingId(null);
    }
  }

  async function onEditNumber(
    row: CatalogRow,
    key: 'capacity_gb' | 'base_price_cents',
    value: string,
  ) {
    const n = value.trim() === '' ? null : Number(value);
    if (value.trim() !== '' && Number.isNaN(n)) return;
    try {
      setPendingId(row.id);
      setLocalRows((prev) =>
        prev.map((r) =>
          r.id === row.id
            ? {
                ...r,
                [key]:
                  n == null
                    ? key === 'capacity_gb'
                      ? r.capacity_gb
                      : r.base_price_cents
                    : n,
              }
            : r,
        ),
      );
      if (n != null) await saveCatalogRowField(row.id, key, n);
    } catch (e: any) {
      alert(e?.message || 'Opslaan mislukt');
    } finally {
      setPendingId(null);
    }
  }

  async function onEditText(
    row: CatalogRow,
    key: 'brand' | 'model' | 'variant' | 'category',
    value: string,
  ) {
    const v = value.trim();
    try {
      setPendingId(row.id);
      setLocalRows((prev) =>
        prev.map((r) =>
          r.id === row.id
            ? { ...r, [key]: v || (key === 'category' ? null : '') }
            : r,
        ),
      );
      await saveCatalogRowField(row.id, key, v || null);
    } catch (e: any) {
      alert(e?.message || 'Opslaan mislukt');
    } finally {
      setPendingId(null);
    }
  }

  async function onDelete(row: CatalogRow) {
    if (
      !confirm(`Model "${row.model}" (${row.capacity_gb} GB) verwijderen?`)
    )
      return;
    try {
      setPendingId(row.id);
      await deleteCatalogRow(row.id);
      setLocalRows((prev) => prev.filter((r) => r.id !== row.id));
    } catch (e: any) {
      alert(e?.message || 'Verwijderen mislukt');
    } finally {
      setPendingId(null);
    }
  }

  async function onPickImage(row: CatalogRow) {
    const input = fileInputs.current[row.id];
    if (!input) return;
    input.value = '';
    input.click();
  }

  async function onFileChange(row: CatalogRow, file?: File | null) {
    const f = file ?? fileInputs.current[row.id]?.files?.[0] ?? null;
    if (!f) return;
    if (f.size > 2 * 1024 * 1024) {
      alert('Deze afbeelding is te groot. Kies een afbeelding van maximaal 2 MB.');
      return;
    }
    try {
      setPendingId(row.id);
      const fd = new FormData();
      fd.append('rowId', String(row.id));
      fd.append('file', f);
      const res = await uploadCatalogRowImage(fd);
      if (!res.ok) {
        alert(res.error);
        return;
      }
      const newUrl = (res && (res as any).url) as string | null;
      if (typeof newUrl === 'string' && newUrl.length > 0) {
        setLocalRows((prev) =>
          prev.map((r) => (r.id === row.id ? { ...r, image_url: newUrl } : r)),
        );
      }
    } catch (e: any) {
      alert(e?.message || 'Upload mislukt');
    } finally {
      setPendingId(null);
    }
  }

  // === categorie-afbeelding uploaden ===
  function onPickCategoryImage() {
    if (!category) return;
    if (!categoryFileInputRef.current) return;
    categoryFileInputRef.current.value = '';
    categoryFileInputRef.current.click();
  }

  async function onCategoryFileChange(file?: File | null) {
    if (!category) {
      alert('Geen categorie geselecteerd.');
      return;
    }
    const f = file ?? categoryFileInputRef.current?.files?.[0] ?? null;
    if (!f) return;
    if (f.size > 2 * 1024 * 1024) {
      alert('Deze afbeelding is te groot. Kies een afbeelding van maximaal 2 MB.');
      return;
    }
    try {
      setCategoryImagePending(true);
      const fd = new FormData();
      fd.append('category', category);
      fd.append('file', f);
      const res = await uploadCategoryImage(fd);
      if (!res.ok) {
        alert(res.error);
        return;
      }
      const newUrl = (res && (res as any).url) as string | null;
      if (typeof newUrl === 'string' && newUrl.length > 0) {
        setCategoryImageUrl(newUrl);
      }
    } catch (e: any) {
      alert(e?.message || 'Categorie-afbeelding uploaden mislukt');
    } finally {
      setCategoryImagePending(false);
    }
  }

  // === Nieuw model toevoegen ===
  function openAddRow() {
    setDraft({
      brand: inferBrand(category, ''),
      category: category ?? '',
      model: '',
      variant: null,
      capacity_gb: '',
      base_price_cents: '',
      active: true,
    });
    setIsAdding(true);
  }

  function cancelAddRow() {
    setIsAdding(false);
  }

  const addValid = useMemo(() => {
    const cap =
      draft.capacity_gb.trim() === '' ? NaN : Number(draft.capacity_gb);
    const price =
      draft.base_price_cents.trim() === ''
        ? NaN
        : Number(draft.base_price_cents);
    return (
      draft.model.trim().length > 0 &&
      Number.isFinite(cap) &&
      Number.isFinite(price)
    );
  }, [draft]);

  async function saveAddRow() {
    if (!addValid) return;
    startSavingNew(async () => {
      try {
        const payload = {
          brand: inferBrand(draft.category || null, draft.brand),
          category: draft.category.trim() || (category ?? null),
          model: draft.model.trim(),
          variant: draft.variant?.trim() || null,
          capacity_gb: Number(draft.capacity_gb),
          base_price_cents: Number(draft.base_price_cents),
          active: draft.active,
        } as Partial<CatalogRow>;

        const created = await createCatalogRow(payload);
        const id = (created as any)?.id as number | undefined;

        const nowIso = new Date().toISOString();
        const newRow: CatalogRow = {
          id: id ?? Math.floor(Math.random() * 1e9),
          brand: payload.brand as string,
          category: payload.category ?? null,
          model: payload.model as string,
          submodel: null,
          variant: payload.variant ?? null,
          year: null,
          capacity_gb: payload.capacity_gb as number,
          connectivity: null,
          cpu: null,
          ram_gb: null,
          ssd_gb: null,
          base_price_cents: payload.base_price_cents as number,
          image_url: null,
          search_terms: null,
          active: payload.active ?? true,
          created_at: nowIso,
          updated_at: nowIso,
        };

        setLocalRows((prev) => [newRow, ...prev]);
        setIsAdding(false);
      } catch (e: any) {
        alert(e?.message || 'Aanmaken mislukt');
      }
    });
  }

  // 🔹 Zoektermen per model opslaan
  async function saveSearchTerms(modelName: string) {
    if (!category) {
      alert('Zoektermen per model werken alleen binnen een specifieke categorie.');
      return;
    }
    const value = searchDrafts[modelName] ?? '';
    try {
      await saveSearchTermsForModel({
        category,
        model: modelName,
        search_terms: value,
      });
      // lokale rows updaten zodat UI klopt
      setLocalRows((prev) =>
        prev.map((r) =>
          r.model === modelName && r.category === category
            ? { ...r, search_terms: value.trim() || null }
            : r,
        ),
      );
      alert('Zoektermen bewaard voor alle varianten van dit model.');
    } catch (e: any) {
      alert(e?.message || 'Opslaan van zoektermen mislukt');
    }
  }

  // models gesorteerd voor het blok
  const modelsForSearchBlock = useMemo(() => {
    if (!category) return [];
    const uniqueModels = Array.from(
      new Set(localRows.map((r) => r.model)),
    ).sort((a, b) => a.localeCompare(b));
    return uniqueModels;
  }, [category, localRows]);

  return (
    <div className="bb-card overflow-x-auto p-0">
      {/* Toolbar */}
      <div className="flex items-center justify-between p-3">
        <div className="text-sm text-gray-600">
          {category ? (
            <>
              Categorie:{' '}
              <span className="font-medium">
                {category}
              </span>
            </>
          ) : (
            'Alle categorieën'
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="bb-btn"
            onClick={openAddRow}
            disabled={isAdding}
          >
            + Model toevoegen
          </button>
        </div>
      </div>

      {/* 🔹 categorie-afbeelding blok (alleen binnen specifieke categorie) */}
      {category && (
        <div className="border-t border-gray-100 bg-gray-50/70 px-3 py-3">
          <div className="flex items-start gap-3">
            <div className="w-16 h-16 rounded border bg-white overflow-hidden flex items-center justify-center">
              {categoryImageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={categoryImageUrl}
                  alt={`Categorie ${category}`}
                  className="w-full h-full object-contain"
                />
              ) : (
                <span className="text-[11px] text-gray-400 text-center px-1">
                  geen categorie-foto
                </span>
              )}
            </div>
            <div className="flex-1 flex flex-col gap-1">
              <div className="text-sm font-semibold">
                Afbeelding voor categorie “{category}”
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <input
                  ref={categoryFileInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={() => onCategoryFileChange()}
                />
                <button
                  type="button"
                  className="bb-btn"
                  onClick={onPickCategoryImage}
                  disabled={categoryImagePending}
                >
                  {categoryImagePending ? 'Uploading…' : 'Categorie-afbeelding uploaden'}
                </button>
                <span className="text-xs text-gray-500">
                  Deze foto verschijnt op de categorie-tegel in de widget.
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 🔹 Apart blok: zoektermen per model (alleen binnen een categorie) */}
      {showSearchTermsBlock && (
        <div className="border-t border-gray-100 bg-gray-50/60 px-3 py-2">
          <button
            type="button"
            className="w-full flex items-center justify-between text-left"
            onClick={() => setSearchBlockOpen((open) => !open)}
          >
            <div className="flex items-center gap-2">
              <span className="text-xs">
                {searchBlockOpen ? '▾' : '▸'}
              </span>
              <h3 className="text-sm font-semibold">
                Zoektermen en bewijs van eigendom per model
              </h3>
            </div>
            <span className="text-xs text-gray-500">
              Deze zoektermen gelden voor alle GB/varianten van hetzelfde model.
            </span>
          </button>

          {searchBlockOpen && (
            <div className="mt-2 max-h-72 overflow-auto space-y-2 pr-1">
              {modelsForSearchBlock.map((modelName) => (
                <div
                  key={modelName}
                  className="flex items-start gap-2 border border-gray-200 rounded-lg bg-white px-2 py-2"
                >
                  <div className="w-1/3 text-xs sm:text-sm font-medium truncate">
                    {modelName}
                  </div>
                  <div className="flex-1 flex flex-col sm:flex-row gap-2 items-start sm:items-center">
                    <input
                      className="bb-input text-xs sm:text-sm"
                      value={searchDrafts[modelName] ?? ''}
                      onChange={(e) =>
                        setSearchDrafts((prev) => ({
                          ...prev,
                          [modelName]: e.target.value,
                        }))
                      }
                      placeholder="bv. air 2020, a2179, 13 inch"
                    />
                    <button
                      type="button"
                      className="bb-btn text-xs sm:text-sm"
                      onClick={() => saveSearchTerms(modelName)}
                    >
                      Bewaar
                    </button>
                    <label className="inline-flex items-center gap-2 text-xs whitespace-nowrap" title="Bewijs van eigendom (aankoopfactuur of bewijs van afbetaling) bij leads van dit model">
                      Bewijs van eigendom
                      <select
                        className="border rounded px-2 py-1 text-xs"
                        value={localRows.find((r) => r.model === modelName && r.proof_mode && r.proof_mode !== 'off')?.proof_mode ?? 'off'}
                        onChange={async (e) => {
                          const value = e.target.value as 'off' | 'suggest' | 'auto';
                          const before = localRows;
                          setLocalRows((prev) => prev.map((r) => (r.model === modelName && r.category === category ? { ...r, proof_mode: value } : r)));
                          try {
                            await saveProofModeForModel({ category, model: modelName, value });
                          } catch (err: any) {
                            setLocalRows(before);
                            alert(err?.message || 'Opslaan mislukt');
                          }
                        }}
                      >
                        <option value="off">Niet</option>
                        <option value="suggest">Voorstellen</option>
                        <option value="auto">Automatisch vragen</option>
                      </select>
                    </label>
                  </div>
                </div>
              ))}
              {modelsForSearchBlock.length === 0 && (
                <div className="text-xs text-gray-500 italic">
                  Geen modellen in deze categorie.
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <table className="min-w-full text-sm">
        <thead className="bg-gray-50 text-gray-700">
          <tr>
            <th className="px-3 py-2 text-left">Foto</th>
            <th className="px-3 py-2 text-left">Brand</th>
            {showingAllCategories && (
              <th className="px-3 py-2 text-left">Categorie</th>
            )}
            <th className="px-3 py-2 text-left">
              <button
                type="button"
                className="inline-flex items-center gap-1"
                onClick={() => toggleSort('model')}
              >
                <span>Model</span>
                <span className="text-[10px]">{sortIcon('model')}</span>
              </button>
            </th>
            <th className="px-3 py-2 text-left">
              <button
                type="button"
                className="inline-flex items-center gap-1"
                onClick={() => toggleSort('variant')}
              >
                <span>Variant</span>
                <span className="text-[10px]">{sortIcon('variant')}</span>
              </button>
            </th>
            <th className="px-3 py-2 text-left">
              <button
                type="button"
                className="inline-flex items-center gap-1"
                onClick={() => toggleSort('capacity_gb')}
              >
                <span>Cap. (GB)</span>
                <span className="text-[10px]">{sortIcon('capacity_gb')}</span>
              </button>
            </th>
            <th className="px-3 py-2 text-left">
              <button
                type="button"
                className="inline-flex items-center gap-1"
                onClick={() => toggleSort('base_price_cents')}
              >
                <span>Basisprijs (€)</span>
                <span className="text-[10px]">
                  {sortIcon('base_price_cents')}
                </span>
              </button>
            </th>
            <th className="px-3 py-2 text-left">Actief</th>
            <th className="px-3 py-2 text-left">Acties</th>
          </tr>
        </thead>

        <tbody>
          {/* Invoegstrook voor nieuw model */}
          {isAdding && (
            <tr className="bg-amber-50 border-b border-amber-200/60">
              <td className="px-3 py-2 text-gray-400 italic">—</td>
              <td className="px-3 py-2">
                <input
                  className="bb-input bb-input-brand"
                  value={draft.brand}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, brand: e.target.value }))
                  }
                  placeholder="bv. Apple"
                  maxLength={50}
                />
              </td>
              {showingAllCategories && (
                <td className="px-3 py-2">
                  <input
                    className="bb-input"
                    value={draft.category}
                    onChange={(e) =>
                      setDraft((d) => ({ ...d, category: e.target.value }))
                    }
                    placeholder="bv. iPhone, iPad, Watch…"
                  />
                </td>
              )}
              <td className="px-3 py-2">
                <input
                  className="bb-input bb-input-wide"
                  value={draft.model}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, model: e.target.value }))
                  }
                  placeholder="bv. iPad 10.2 (9th)"
                  maxLength={50}
                />
              </td>
              <td className="px-3 py-2">
                <input
                  className="bb-input"
                  value={draft.variant ?? ''}
                  onChange={(e) =>
                    setDraft((d) => ({
                      ...d,
                      variant: e.target.value || null,
                    }))
                  }
                  placeholder="(optioneel)"
                />
              </td>
              <td className="px-3 py-2">
                <input
                  className="bb-input"
                  inputMode="numeric"
                  value={draft.capacity_gb}
                  onChange={(e) =>
                    setDraft((d) => ({
                      ...d,
                      capacity_gb: e.target.value,
                    }))
                  }
                  placeholder="64"
                />
              </td>
              <td className="px-3 py-2">
                <div className="flex items-center gap-1">
                  <input
                    className="bb-input"
                    inputMode="numeric"
                    value={draft.base_price_cents}
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        base_price_cents: e.target.value,
                      }))
                    }
                    placeholder="bv. 12000 (voor €120)"
                    title="Prijs in centen"
                  />
                </div>
              </td>
              <td className="px-3 py-2">
                <label className="inline-flex items-center cursor-pointer">
                  <input
                    type="checkbox"
                    className="sr-only peer"
                    checked={draft.active}
                    onChange={(e) =>
                      setDraft((d) => ({ ...d, active: e.target.checked }))
                    }
                  />
                  <div className="w-10 h-5 bg-gray-300 rounded-full peer-checked:bg-green-600 relative transition-colors">
                    <span className="absolute left-0.5 top-0.5 w-4 h-4 bg-white rounded-full transition-transform peer-checked:translate-x-5" />
                  </div>
                </label>
              </td>
              <td className="px-3 py-2">
                <div className="flex items-center gap-2">
                  <button
                    className={`bb-btn border is-active ${
                      !addValid || savingNew
                        ? 'opacity-60 cursor-not-allowed'
                        : ''
                    }`}
                    disabled={!addValid || savingNew}
                    onClick={saveAddRow}
                  >
                    Opslaan
                  </button>
                  <button
                    className="bb-btn"
                    onClick={cancelAddRow}
                    disabled={savingNew}
                  >
                    Annuleren
                  </button>
                </div>
              </td>
            </tr>
          )}

          {/* Bestaande rijen */}
          {displayRows.map((row) => {
            const isPending = pendingId === row.id;
            return (
              <tr key={row.id} className="border-b last:border-0">
                <td className="px-3 py-2">
                  <div className="flex items-center gap-2">
                    <div className="w-12 h-12 rounded border bg-white overflow-hidden flex items-center justify-center">
                      {row.image_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={row.image_url}
                          alt=""
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <span className="text-[10px] text-gray-400">
                          geen foto
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        ref={(el) => {
                          fileInputs.current[row.id] = el;
                          return undefined;
                        }}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={() => onFileChange(row)}
                      />
                      <button
                        type="button"
                        className="bb-btn"
                        onClick={() => onPickImage(row)}
                        disabled={isPending}
                        title="Foto uploaden"
                      >
                        Upload
                      </button>
                    </div>
                  </div>
                </td>

                <td className="px-3 py-2">
                  <input
                    className="bb-input bb-input-brand"
                    defaultValue={row.brand}
                    onBlur={(e) => onEditText(row, 'brand', e.target.value)}
                    disabled={isPending}
                    maxLength={50}
                  />
                </td>
                {showingAllCategories && (
                  <td className="px-3 py-2">
                    <input
                      className="bb-input"
                      defaultValue={row.category ?? ''}
                      onBlur={(e) =>
                        onEditText(row, 'category', e.target.value)
                      }
                      disabled={isPending}
                      placeholder="bv. iPhone"
                    />
                  </td>
                )}
                <td className="px-3 py-2">
                  <input
                    className="bb-input bb-input-wide"
                    defaultValue={row.model}
                    onBlur={(e) => onEditText(row, 'model', e.target.value)}
                    disabled={isPending}
                    maxLength={50}
                  />
                </td>
                <td className="px-3 py-2">
                  <input
                    className="bb-input"
                    defaultValue={row.variant ?? ''}
                    onBlur={(e) => onEditText(row, 'variant', e.target.value)}
                    disabled={isPending}
                  />
                </td>
                <td className="px-3 py-2">
                  <input
                    className="bb-input"
                    inputMode="numeric"
                    defaultValue={String(row.capacity_gb)}
                    onBlur={(e) =>
                      onEditNumber(row, 'capacity_gb', e.target.value)
                    }
                    disabled={isPending}
                  />
                </td>
                <td className="px-3 py-2">
                  <input
                    className="bb-input"
                    inputMode="numeric"
                    defaultValue={String(row.base_price_cents)}
                    onBlur={(e) =>
                      onEditNumber(row, 'base_price_cents', e.target.value)
                    }
                    disabled={isPending}
                    title="Prijs in centen"
                  />
                </td>
                <td className="px-3 py-2">
                  <label className="inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      className="sr-only peer"
                      checked={row.active}
                      onChange={(e) => onToggleActive(row, e.target.checked)}
                      disabled={isPending}
                    />
                    <div className="w-10 h-5 bg-gray-300 rounded-full peer-checked:bg-green-600 relative transition-colors">
                      <span className="absolute left-0.5 top-0.5 w-4 h-4 bg-white rounded-full transition-transform peer-checked:translate-x-5" />
                    </div>
                  </label>
                </td>
                <td className="px-3 py-2">
                  <button
                    className="bb-btn"
                    onClick={() => onDelete(row)}
                    disabled={isPending}
                    title="Verwijderen"
                  >
                    🗑️
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <style jsx>{`
        .bb-input {
          width: 100%;
          padding: 6px 10px;
          border: 1px solid #e5e7eb;
          border-radius: 8px;
          background: #fff;
          outline: none;
        }
        .bb-input-wide {
          width: 100%;
          min-width: 260px;
          max-width: 420px;
        }
        .bb-input-brand {
          width: auto;
          min-width: 80px;
          max-width: 220px;
        }
        .bb-input:focus {
          border-color: #10b981;
          box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.15);
        }
        .bb-btn {
          border: 1px solid #e5e7eb;
          padding: 6px 10px;
          border-radius: 8px;
          background: #fff;
        }
        .bb-btn:hover {
          background: #f9fafb;
        }
        .bb-btn.is-active {
          background: #10b981;
          color: #fff;
          border-color: #10b981;
        }
        .bb-card {
          border: 1px solid #e5e7eb;
          border-radius: 12px;
          background: #fff;
        }
      `}</style>
    </div>
  );
}
