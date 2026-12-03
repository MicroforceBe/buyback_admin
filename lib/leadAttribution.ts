// Herkomst van buyback-leads (Olivier 3/12): vanwaar komt een lead, van A tot Z.
// Het formulier stuurt een eerste en een laatste bezoek mee; hier wordt dat opgeschoond en
// wordt er één kanaal uit afgeleid. Alleen hosts en paden, geen volledige URL's met persoonsgegevens.

export type Touch = {
  at?: string | null;
  landing?: string | null;   // pad van de eerste pagina, zonder querystring
  referrer?: string | null;  // alleen de host van de vorige website
  utm_source?: string | null;
  utm_medium?: string | null;
  utm_campaign?: string | null;
  utm_content?: string | null;
  utm_term?: string | null;
  gclid?: string | null;
  gbraid?: string | null;
  wbraid?: string | null;
  fbclid?: string | null;
  msclkid?: string | null;
};
export type Attribution = { first?: Touch | null; last?: Touch | null; consent_marketing?: boolean | null };

export const HEARD_VIA = ['google', 'social', 'ai', 'friend', 'store', 'newsletter', 'other'] as const;
export const HEARD_VIA_LABEL: Record<string, string> = {
  google: 'Google', social: 'Instagram of Facebook', ai: 'ChatGPT of andere AI', friend: 'Vrienden of familie',
  store: 'In de winkel', newsletter: 'Nieuwsbrief', other: 'Anders',
};

export const CHANNELS = ['google_ads', 'organic_search', 'ai', 'social_paid', 'social', 'email', 'google_business', 'referral', 'direct', 'store', 'unknown'] as const;
export type Channel = (typeof CHANNELS)[number];
export const CHANNEL_LABEL: Record<string, string> = {
  google_ads: 'Google Ads', organic_search: 'Zoekmachine (organisch)', ai: 'AI-assistent', social_paid: 'Sociale media (advertentie)',
  social: 'Sociale media', email: 'Nieuwsbrief / e-mail', google_business: 'Google-bedrijfsprofiel', referral: 'Andere website',
  direct: 'Direct', store: 'In de winkel', unknown: 'Onbekend',
};

const str = (v: unknown, max: number) => {
  if (typeof v !== 'string') return null;
  const s = v.trim().replace(/[\u0000-\u001f]/g, '');
  return s ? s.slice(0, max) : null;
};
const host = (v: unknown) => {
  const s = str(v, 300);
  if (!s) return null;
  try { return new URL(s.includes('://') ? s : 'https://' + s).hostname.toLowerCase().replace(/^www\./, '').slice(0, 120); } catch { return null; }
};
const path = (v: unknown) => {
  const s = str(v, 300);
  if (!s) return null;
  try { return new URL(s, 'https://microforce.be').pathname.slice(0, 200); } catch { return null; }
};

function cleanTouch(t: unknown, consent: boolean): Touch | null {
  if (!t || typeof t !== 'object') return null;
  const o = t as Record<string, unknown>;
  const at = str(o.at, 40);
  const out: Touch = {
    at: at && !Number.isNaN(Date.parse(at)) ? new Date(at).toISOString() : null,
    landing: path(o.landing),
    referrer: host(o.referrer),
    utm_source: str(o.utm_source, 100)?.toLowerCase() ?? null,
    utm_medium: str(o.utm_medium, 100)?.toLowerCase() ?? null,
    utm_campaign: str(o.utm_campaign, 150),
    utm_content: str(o.utm_content, 150),
    utm_term: str(o.utm_term, 150),
  };
  // Klik-ID's alleen met toestemming voor marketingcookies.
  if (consent) {
    out.gclid = str(o.gclid, 200); out.gbraid = str(o.gbraid, 200); out.wbraid = str(o.wbraid, 200);
    out.fbclid = str(o.fbclid, 300); out.msclkid = str(o.msclkid, 200);
  }
  for (const k of Object.keys(out) as (keyof Touch)[]) if (out[k] == null) delete out[k];
  return Object.keys(out).length ? out : null;
}

export function cleanAttribution(input: unknown): Attribution | null {
  if (!input || typeof input !== 'object') return null;
  const o = input as Record<string, unknown>;
  const consent = o.consent_marketing === true;
  const first = cleanTouch(o.first, consent), last = cleanTouch(o.last, consent);
  if (!first && !last) return null;
  return { first, last, consent_marketing: consent };
}

export function cleanHeardVia(v: unknown): string | null {
  return typeof v === 'string' && (HEARD_VIA as readonly string[]).includes(v) ? v : null;
}

const SEARCH = /(^|\.)(google\.[a-z.]+|bing\.com|duckduckgo\.com|yahoo\.com|ecosia\.org|qwant\.com|startpage\.com|search\.brave\.com)$/;
const AI = /(^|\.)(chatgpt\.com|openai\.com|perplexity\.ai|gemini\.google\.com|copilot\.microsoft\.com|claude\.ai|you\.com|mistral\.ai|chat\.mistral\.ai)$/;
const SOCIAL = /(^|\.)(facebook\.com|instagram\.com|tiktok\.com|linkedin\.com|lnkd\.in|t\.co|x\.com|twitter\.com|pinterest\.[a-z.]+|youtube\.com|reddit\.com|snapchat\.com|whatsapp\.com)$/;
const EMAIL = /(^|\.)(mail\.google\.com|outlook\.live\.com|outlook\.office\.com|mail\.yahoo\.com|mailchimp\.com|list-manage\.com)$/;
const OWN = /(^|\.)(microforce\.(be|nl)|myshopify\.com|shopify\.com|vercel\.app|checkout\.shopify\.com)$/;

export function channelOfTouch(t: Touch | null | undefined): Channel | null {
  if (!t) return null;
  const src = t.utm_source || '', med = t.utm_medium || '', ref = t.referrer || '';
  const paid = /(cpc|ppc|paid|ads?|display|cpm)/.test(med);
  if (t.gclid || t.gbraid || t.wbraid || (/google|adwords/.test(src) && paid)) return 'google_ads';
  if (/(gbp|google_business|googlebusiness|gmb|maps)/.test(src) || /(gbp|business_profile|local)/.test(med)) return 'google_business';
  if (/(email|e-mail|newsletter|nieuwsbrief|mail)/.test(med) || /(mailchimp|shopify_email|newsletter|nieuwsbrief|klaviyo)/.test(src) || EMAIL.test(ref)) return 'email';
  if (/(chatgpt|openai|perplexity|gemini|copilot|claude)/.test(src) || AI.test(ref)) return 'ai';
  if (t.fbclid || /(facebook|instagram|meta|fb|ig|tiktok|linkedin|youtube|pinterest|snapchat|whatsapp)/.test(src) || SOCIAL.test(ref)) {
    return paid || /paid/.test(med) ? 'social_paid' : 'social';
  }
  if (t.msclkid || (src && paid)) return 'referral'; // andere betaalde bron (bv. Microsoft Ads): tonen als andere website
  if (SEARCH.test(ref) || /(google|bing|duckduckgo|ecosia)/.test(src)) return 'organic_search';
  if (ref && !OWN.test(ref)) return 'referral';
  if (src) return 'referral';
  return null;
}

// Laatste bezoek met een herkenbare bron telt; anders het eerste; anders wat de klant zelf koos; anders direct.
export function deriveChannel(a: Attribution | null, heardVia: string | null): Channel {
  const last = channelOfTouch(a?.last ?? null);
  if (last) return last;
  const first = channelOfTouch(a?.first ?? null);
  if (first) return first;
  if (heardVia === 'store') return 'store';
  if (heardVia === 'newsletter') return 'email';
  if (heardVia === 'ai') return 'ai';
  if (heardVia === 'social') return 'social';
  if (a) return 'direct';
  return 'unknown';
}

export function attributionSummary(a: Attribution | null | undefined): string {
  if (!a) return '';
  const parts: string[] = [];
  const add = (label: string, t?: Touch | null) => {
    if (!t) return;
    const bits = [t.utm_source && `bron ${t.utm_source}`, t.utm_medium && `medium ${t.utm_medium}`, t.utm_campaign && `campagne ${t.utm_campaign}`,
      t.utm_term && `zoekwoord ${t.utm_term}`, t.referrer && `via ${t.referrer}`, t.landing && `pagina ${t.landing}`,
      (t.gclid || t.gbraid || t.wbraid) && 'Google-klik-ID', t.fbclid && 'Meta-klik-ID', t.at && `op ${t.at.slice(0, 10)}`].filter(Boolean);
    if (bits.length) parts.push(`${label}: ${bits.join(', ')}`);
  };
  add('Eerste bezoek', a.first);
  add('Laatste bezoek', a.last);
  return parts.join(' · ');
}
