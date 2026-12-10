//app/admin/catalog/actions.ts
'use server';
import { requireAccess } from '@/lib/security/access';


import { revalidatePath } from 'next/cache';
import { refreshSellPagesInBackground } from '@/lib/shopify/sellPagesRun';
import { supabaseAdmin as supabaseAdminExport } from '@/lib/supabaseAdmin';

// Sommige projecten exporteren een client, andere een factory.
function sbClient() {
  const anySb: any = supabaseAdminExport as any;
  return typeof anySb === 'function' ? anySb() : anySb;
}

/* ==== Types die we in de UI nodig hebben ==== */
export type CatalogRow = {
  id: number;
  brand: string;
  category: string | null;
  model: string;
  submodel: string | null;
  variant: string | null;
  year: number | null;
  capacity_gb: number;
  connectivity: string | null;
  cpu: string | null;
  ram_gb: number | null;
  ssd_gb: number | null;
  base_price_cents: number;
  image_url: string | null;
  search_terms: string | null; // 🔹 extra veld per model(groep)
  proof_mode?: 'off' | 'suggest' | 'auto'; // bewijs van eigendom per model (Olivier 10/12)
  active: boolean;
  created_at: string;
  updated_at: string;
};

/* === Mapping om automatisch het merk te bepalen uit de category-tab === */
const BRAND_BY_CATEGORY: Record<string, string> = {
  iPad: 'Apple',
  iPhone: 'Apple',
  Samsung: 'Samsung',
};

/* Kleine helper om categorie naar een veilige slug te krijgen voor bestandsnamen */
function slugifyCategory(category: string): string {
  return (
    category
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'category'
  );
}

/* =========================================================
 *  CATEGORIES + ROWS
 * =======================================================*/

export async function getCategories(): Promise<string[]> {
  await requireAccess('catalog', 'read', false);

  const sb = sbClient();
  const { data, error } = await sb
    .from('buyback_catalog')
    .select('category')
    .not('category', 'is', null)
    .order('category', { ascending: true });

  if (error) throw new Error(error.message);
  const cats = Array.from(
    new Set((data || []).map((r: any) => r.category).filter(Boolean)),
  );
  return cats as string[];
}

export async function getCatalogRows(opts?: {
  category?: string | null;
  q?: string | null;
}): Promise<CatalogRow[]> {
  await requireAccess('catalog', 'read', false);

  const sb = sbClient();
  const { category, q } = opts || {};
  let query = sb.from('buyback_catalog').select(
    `
      id, brand, category, model, submodel, variant,
      year, capacity_gb, connectivity, cpu, ram_gb, ssd_gb,
      base_price_cents, image_url, search_terms, proof_mode, active, created_at, updated_at
    `,
  );

  if (category && category !== '__ALL__') {
    query = query.eq('category', category);
  }

  if (q && q.trim()) {
    // Meerdere woorden => AND-match op model
    const terms = q
      .trim()
      .split(/\s+/)
      .filter(Boolean);

    if (terms.length === 1) {
      const like = `%${terms[0]}%`;
      query = query.or(`model.ilike.${like},brand.ilike.${like}`);
    } else {
      for (const term of terms) {
        const like = `%${term}%`;
        query = query.ilike('model', like);
      }
    }
  }

  // Sortering:
  // - in een specifieke categorie: eerst variant, dan capaciteit
  // - in "Alle": sorteren op brand, model, capaciteit
  if (category && category !== '__ALL__') {
    query = query
      .order('variant', { ascending: true, nullsFirst: true })
      .order('capacity_gb', { ascending: true });
  } else {
    query = query
      .order('brand', { ascending: true })
      .order('model', { ascending: true })
      .order('capacity_gb', { ascending: true });
  }

  const { data, error } = await query;

  if (error) throw new Error(error.message);
  return (data || []) as CatalogRow[];
}

/* =========================================================
 *  CRUD ACTIES
 * =======================================================*/

const ALLOWED_UPDATE_FIELDS = new Set([
  'brand',
  'category',
  'model',
  'submodel',
  'variant',
  'year',
  'capacity_gb',
  'base_price_cents',
  'image_url',
  'search_terms', // 🔹 mag inline geüpdatet worden
  'active',
]);

export async function saveCatalogRowField(
  id: number,
  key: string,
  value: unknown,
) {
  await requireAccess('catalog', 'write', false);


  if (!ALLOWED_UPDATE_FIELDS.has(key)) {
    throw new Error(`Veld '${key}' mag niet geüpdatet worden.`);
  }
  const sb = sbClient();

  const patch: Record<string, any> = {
    updated_at: new Date().toISOString(),
  };

  if (key === 'year' || key === 'capacity_gb' || key === 'base_price_cents') {
    const n = value === null || value === '' ? null : Number(value);
    if (key !== 'base_price_cents' && n === null) {
      patch[key] = null;
    } else {
      if (Number.isNaN(n))
        throw new Error(`Ongeldige numerieke waarde voor '${key}'.`);
      patch[key] = n;
    }
  } else if (key === 'active') {
    patch[key] = Boolean(value);
  } else if (key === 'image_url' || key === 'search_terms') {
    patch[key] = (value ?? null) as string | null;
  } else {
    patch[key] = value ?? null;
  }

  const { error } = await sb.from('buyback_catalog').update(patch).eq('id', id);
  if (error) throw new Error(error.message);

  revalidatePath('/admin/catalog');
  refreshSellPagesInBackground();
  return { ok: true };
}

export async function createCatalogRow(payload: Partial<CatalogRow>) {
  await requireAccess('catalog', 'write', false);



  // brand is NIET meer verplicht; we leiden het af uit category indien leeg.
  const required = ['model', 'capacity_gb', 'base_price_cents'] as const;
  for (const k of required) {
    if (
      payload[k] === undefined ||
      payload[k] === null ||
      payload[k] === ''
    ) {
      throw new Error(`Veld '${k}' is verplicht.`);
    }
  }

  // Merk afleiden uit category als niet gezet
  let brand = (payload.brand ?? '').toString().trim();
  const category = (payload.category ?? null) as string | null;
  if (!brand && category && BRAND_BY_CATEGORY[category]) {
    brand = BRAND_BY_CATEGORY[category];
  }
  if (!brand) {
    // laatste fallback (kan je aanpassen naar bv. 'Onbekend')
    brand = 'Apple';
  }

  const now = new Date().toISOString();

  const row: Partial<CatalogRow> = {
    brand,
    model: String(payload.model),
    capacity_gb: Number(payload.capacity_gb),
    base_price_cents: Number(payload.base_price_cents),
    category,
    submodel: payload.submodel ?? null,
    variant: payload.variant ?? null,
    year: payload.year ?? null,
    connectivity: payload.connectivity ?? null,
    cpu: payload.cpu ?? null,
    ram_gb: payload.ram_gb ?? null,
    ssd_gb: payload.ssd_gb ?? null,
    image_url: payload.image_url ?? null,
    search_terms: payload.search_terms ?? null,
    active: payload.active ?? true,
    created_at: now,
    updated_at: now,
  };

  const sb = sbClient();
  const { data, error } = await sb
    .from('buyback_catalog')
    .insert(row)
    .select('id')
    .single();
  if (error) throw new Error(error.message);

  revalidatePath('/admin/catalog');
  refreshSellPagesInBackground();
  return { ok: true, id: data?.id as number };
}

export async function deleteCatalogRow(id: number) {
  await requireAccess('catalog', 'write', false);


  const sb = sbClient();
  const { error } = await sb.from('buyback_catalog').delete().eq('id', id);
  if (error) throw new Error(error.message);
  revalidatePath('/admin/catalog');
  refreshSellPagesInBackground();
  return { ok: true };
}

/* =========================================================
 *  IMAGE UPLOAD (Supabase Storage) – MODEL
 * =======================================================*/

export async function uploadCatalogRowImage(form: FormData) {
  await requireAccess('catalog', 'write', false);



  const file = form.get('file') as File | null;
  const rowIdRaw = form.get('rowId');

  if (!file) throw new Error('Geen bestand ontvangen.');
  if (file.size > 2 * 1024 * 1024) {
    return { ok: false as const, error: 'Deze afbeelding is te groot. Kies een afbeelding van maximaal 2 MB.' };
  }
  if (!rowIdRaw) throw new Error('rowId ontbreekt.');

  const rowId = Number(rowIdRaw);
  if (!Number.isFinite(rowId)) throw new Error('Ongeldige rowId.');

  const bucket =
    process.env.NEXT_PUBLIC_SUPABASE_CATALOG_BUCKET || 'buyback-catalog';
  const sb = sbClient();

  const mime = file.type || 'application/octet-stream';
  const ext = (mime.split('/')[1] || 'bin').toLowerCase();
  const path = `models/${rowId}/main.${ext}`;

  const { error: upErr } = await sb.storage.from(bucket).upload(path, file, {
    contentType: mime,
    upsert: true,
  });

  if (upErr) {
    const anyErr = upErr as any;
    throw new Error(
      `Upload mislukt: ${
        anyErr?.message || 'unknown'
      } (bucket=${bucket}, path=${path})`,
    );
  }

  const { data: pub } = sb.storage.from(bucket).getPublicUrl(path);
  const publicUrl = pub?.publicUrl || null;

  const { error: updErr } = await sb
    .from('buyback_catalog')
    .update({ image_url: publicUrl, updated_at: new Date().toISOString() })
    .eq('id', rowId);

  if (updErr) {
    throw new Error(`Upload OK, maar DB-update faalde: ${updErr.message}`);
  }

  revalidatePath('/admin/catalog');
  refreshSellPagesInBackground();
  return { ok: true as const, url: publicUrl, path };
}

/* =========================================================
 *  IMAGE UPLOAD – CATEGORIE
 * =======================================================*/

export async function uploadCategoryImage(form: FormData) {
  await requireAccess('catalog', 'write', false);



  const file = form.get('file') as File | null;
  const categoryRaw = form.get('category');

  if (!file) throw new Error('Geen bestand ontvangen.');
  if (file.size > 2 * 1024 * 1024) {
    return { ok: false as const, error: 'Deze afbeelding is te groot. Kies een afbeelding van maximaal 2 MB.' };
  }
  if (!categoryRaw) throw new Error('category ontbreekt.');

  const category = String(categoryRaw).trim();
  if (!category) throw new Error('Ongeldige category.');

  const bucket =
    process.env.NEXT_PUBLIC_SUPABASE_CATALOG_BUCKET || 'buyback-catalog';
  const sb = sbClient();

  const mime = file.type || 'application/octet-stream';
  const ext = (mime.split('/')[1] || 'bin').toLowerCase();
  const slug = slugifyCategory(category);
  const path = `categories/${slug}/main.${ext}`;

  const { error: upErr } = await sb.storage.from(bucket).upload(path, file, {
    contentType: mime,
    upsert: true,
  });

  if (upErr) {
    const anyErr = upErr as any;
    throw new Error(
      `Upload mislukt: ${
        anyErr?.message || 'unknown'
      } (bucket=${bucket}, path=${path})`,
    );
  }

  const { data: pub } = sb.storage.from(bucket).getPublicUrl(path);
  const publicUrl = pub?.publicUrl || null;

  // Upsert in buyback_category_meta: per category één record
  const { error: upsertErr } = await sb
    .from('buyback_category_meta')
    .upsert(
      { category, image_url: publicUrl },
      { onConflict: 'category' },
    );

  if (upsertErr) {
    throw new Error(
      `Upload OK, maar wegschrijven van categorie-afbeelding faalde: ${upsertErr.message}`,
    );
  }

  revalidatePath('/admin/catalog');
  refreshSellPagesInBackground();
  return { ok: true as const, url: publicUrl, path };
}

/* =========================================================
 *  CATEGORIE-IMAGE OPHALEN
 * =======================================================*/

export async function getCategoryImage(category: string): Promise<string | null> {
  await requireAccess('catalog', 'read', false);


  const sb = sbClient();

  const { data, error } = await sb
    .from('buyback_category_meta')
    .select('image_url')
    .eq('category', category)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return (data?.image_url as string | null) ?? null;
}

/* =========================================================
 *  SEARCH TERMS PER MODEL (alle varianten tegelijk)
 * =======================================================*/

export async function saveSearchTermsForModel(params: {
  category: string | null;
  model: string;
  search_terms: string;
}) {
  await requireAccess('catalog', 'write', false);


  const { category, model, search_terms } = params;
  const sb = sbClient();

  const patch = {
    search_terms: search_terms.trim() ? search_terms.trim() : null,
    updated_at: new Date().toISOString(),
  };

  let query = sb.from('buyback_catalog').update(patch).eq('model', model);

  // per categorie werken: alleen rijen binnen deze category updaten
  if (category && category !== '__ALL__') {
    query = query.eq('category', category);
  }

  const { error } = await query;
  if (error) throw new Error(error.message);

  revalidatePath('/admin/catalog');
  return { ok: true };
}


/* =========================================================
 *  BEWIJS VAN EIGENDOM VOORSTELLEN PER MODEL (Olivier 9/12)
 * =======================================================*/
export async function saveProofModeForModel(params: { category: string | null; model: string; value: 'off' | 'suggest' | 'auto' }) {
  await requireAccess('catalog', 'write', false);
  if (!['off', 'suggest', 'auto'].includes(params.value)) throw new Error('Ongeldige keuze');
  const sb = sbClient();
  let query = sb.from('buyback_catalog').update({ proof_mode: params.value, updated_at: new Date().toISOString() }).eq('model', params.model);
  if (params.category && params.category !== '__ALL__') query = query.eq('category', params.category);
  const { error } = await query;
  if (error) throw new Error(error.message);
  revalidatePath('/admin/catalog');
}
