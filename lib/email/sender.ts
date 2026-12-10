// Afzender van klantmails: altijd met de naam "Microforce" (Olivier 9/12), zodat mailprogramma's
// niet alleen "klantenservice" tonen. Een naam die al in MAIL_FROM staat, wordt vervangen.
export function customerMailFrom(raw: string | undefined = process.env.MAIL_FROM): string {
  const value = (raw || '').trim();
  const m = /<([^<>\s]+@[^<>\s]+)>/.exec(value);
  const addr = m ? m[1] : value;
  return /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(addr) ? `Microforce <${addr}>` : value;
}

// E-mailadres afschermen in logboeken (Olivier 10/12): "olivier@gmail.com" → "o…@gmail.com".
export function maskEmail(value: unknown): string | null {
  if (value == null || value === '') return null;
  const one = (s: string) => {
    const t = s.trim();
    const at = t.lastIndexOf('@');
    return at > 0 ? `${t[0]}…${t.slice(at)}` : '…';
  };
  return Array.isArray(value) ? value.map((v) => one(String(v))).join(', ') : one(String(value));
}
