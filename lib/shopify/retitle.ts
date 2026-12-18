import { enrichMetafields, type MetafieldValue, type Reference } from '@/lib/shopify/enrich';
import { suggestSeoDescription, suggestSeoTitle } from '@/lib/shopify/seo';

// When the ERP corrects the title of an existing article (45mm -> 41mm, Green -> Blue), the properties and SEO texts
// that the sync derived from the old title must follow (Olivier, 18/12). Only values the tool itself wrote are
// replaced: a value someone changed by hand stays.

/** The words that differ between two titles: common leading and trailing words removed. Null when nothing was replaced. */
export function changedSegment(oldTitle: string, newTitle: string): { from: string; to: string } | null {
  const a = oldTitle.trim().split(/\s+/), b = newTitle.trim().split(/\s+/);
  let start = 0;
  while (start < a.length && start < b.length && a[start].toLowerCase() === b[start].toLowerCase()) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end].toLowerCase() === b[b.length - 1 - end].toLowerCase()) end++;
  const from = a.slice(start, a.length - end).join(' '), to = b.slice(start, b.length - end).join(' ');
  return from && to ? { from, to } : null;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wholeWords = (s: string) => new RegExp(`(?<![\\p{L}\\p{N}])${escape(s)}(?![\\p{L}\\p{N}])`, 'giu');

/** Replaces the old title words in a text, as whole words. Unchanged when the new words are already there. */
export function replaceSegment(text: string, seg: { from: string; to: string }): string {
  if (wholeWords(seg.to).test(text)) return text;
  return text.replace(wholeWords(seg.from), seg.to);
}

/** New SEO title and description after a title change, or null when they stay. */
export function retitleSeo(input: { oldTitle: string; newTitle: string; refurbished: boolean; warranty: string | null; seo: { title: string | null; description: string | null } }): { title: string; description: string } | null {
  const seg = changedSegment(input.oldTitle, input.newTitle);
  const next = (text: string | null, gen: (t: string) => string): string => {
    const t = (text ?? '').trim();
    if (!t) return t;
    if (t === gen(input.oldTitle)) return gen(input.newTitle);
    return seg ? replaceSegment(t, seg) : t;
  };
  const title = next(input.seo.title, t => suggestSeoTitle(t, input.refurbished));
  const description = next(input.seo.description, t => suggestSeoDescription(t, input.refurbished, input.warranty));
  return title !== (input.seo.title ?? '').trim() || description !== (input.seo.description ?? '').trim() ? { title, description } : null;
}

/**
 * Properties to write after a title change: what the sync gives for the new title, where the current value is empty
 * or still equal to what it gave for the old title. ERP fields are left to the regular sync.
 */
export function retitleMetafields(input: { oldTitle: string; newTitle: string; current: MetafieldValue[]; refs: Reference[]; erpFields: Set<string> }): { field: MetafieldValue; oldValue: string | null }[] {
  const id = (m: { namespace: string; key: string }) => `${m.namespace}.${m.key}`;
  const before = new Map(enrichMetafields(input.oldTitle, input.refs).metafields.map(m => [id(m), m.value]));
  const now = new Map(input.current.map(m => [id(m), m.value]));
  const out: { field: MetafieldValue; oldValue: string | null }[] = [];
  for (const m of enrichMetafields(input.newTitle, input.refs).metafields) {
    const k = id(m);
    if (input.erpFields.has(k)) continue;
    const have = now.get(k) ?? null;
    if (have === m.value) continue;
    if (have === null || have.trim() === '' || have === before.get(k)) out.push({ field: m, oldValue: have });
  }
  return out;
}
