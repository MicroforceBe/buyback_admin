// Toon nooit een e-mailadres als gebruikersnaam in de admin (Olivier, herhaaldelijk; 10/12).
// "christophe@microforce.be" → "Christophe". Waarden zonder @ (bv. "automatisch (model)") blijven zoals ze zijn.
export function userName(value: string | null | undefined): string {
  const v = String(value ?? '').trim();
  if (!v.includes('@')) return v;
  const first = (v.split('@')[0] || '').split(/[._+-]/)[0] || '';
  return first ? first.charAt(0).toLocaleUpperCase('nl-BE') + first.slice(1).toLocaleLowerCase('nl-BE') : 'Medewerker';
}
