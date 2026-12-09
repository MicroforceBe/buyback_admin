// Afzender van klantmails: altijd met de naam "Microforce" (Olivier 9/12), zodat mailprogramma's
// niet alleen "klantenservice" tonen. Een naam die al in MAIL_FROM staat, wordt vervangen.
export function customerMailFrom(raw: string | undefined = process.env.MAIL_FROM): string {
  const value = (raw || '').trim();
  const m = /<([^<>\s]+@[^<>\s]+)>/.exec(value);
  const addr = m ? m[1] : value;
  return /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(addr) ? `Microforce <${addr}>` : value;
}
