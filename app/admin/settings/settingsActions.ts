"use server";
// Instellingen (Olivier 10/12): opslaan met duidelijke terugmelding.
import { revalidatePath } from "next/cache";
import { requireAccess } from "@/lib/security/access";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

export type SaveState = { ok: boolean; message: string; at?: number } | null;

const HEX = /^#[0-9a-f]{6}$/i;
const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;
const LANGS = ["nl", "fr", "en"];

export async function saveBrandingAction(_prev: SaveState, fd: FormData): Promise<SaveState> {
  await requireAccess("settings", "write", true);
  const brand_name = String(fd.get("brand_name") ?? "").trim().slice(0, 80);
  const brand_color = String(fd.get("brand_color") ?? "").trim();
  const logo_url = String(fd.get("logo_url") ?? "").trim().slice(0, 500);
  const email_disclaimer = String(fd.get("email_disclaimer") ?? "").slice(0, 2000);
  if (!brand_name) return { ok: false, message: "Vul een merknaam in." };
  if (brand_color && !HEX.test(brand_color)) return { ok: false, message: "De merkkleur moet een hexcode zijn, bv. #1FADE4." };
  if (logo_url && !/^https:\/\//i.test(logo_url)) return { ok: false, message: "De logo-URL moet met https:// beginnen." };
  const { error } = await supabaseAdmin.from("buyback_settings").upsert({ id: 1, brand_name, brand_color, logo_url, email_disclaimer, updated_at: new Date().toISOString() }, { onConflict: "id" });
  if (error) return { ok: false, message: "Opslaan mislukt. Probeer opnieuw." };
  revalidatePath("/admin/settings");
  return { ok: true, message: "Huisstijl opgeslagen.", at: Date.now() };
}

export async function saveNotificationsAction(_prev: SaveState, fd: FormData): Promise<SaveState> {
  await requireAccess("settings", "write", true);
  const finance_email = String(fd.get("finance_email") ?? "").trim() || null;
  const new_order_email = String(fd.get("new_order_email") ?? "").trim() || null;
  for (const v of [finance_email, new_order_email]) if (v && !EMAIL.test(v)) return { ok: false, message: `"${v}" is geen geldig e-mailadres.` };
  const { error } = await supabaseAdmin.from("buyback_settings").upsert({ id: 1, finance_email, new_order_email }, { onConflict: "id" });
  if (error) return { ok: false, message: "Opslaan mislukt. Probeer opnieuw." };
  revalidatePath("/admin/settings/email-templates");
  return { ok: true, message: "Meldingen opgeslagen.", at: Date.now() };
}

export async function saveTemplateAction(_prev: SaveState, fd: FormData): Promise<SaveState> {
  await requireAccess("settings", "write", true);
  const key = String(fd.get("key") ?? "").trim();
  const language = String(fd.get("language") ?? "").trim();
  const subject = String(fd.get("subject") ?? "").slice(0, 300);
  const body_html = String(fd.get("body_html") ?? "");
  if (!/^[a-z0-9_]{2,60}$/.test(key)) return { ok: false, message: "Ongeldige mailsleutel." };
  if (!LANGS.includes(language)) return { ok: false, message: "Ongeldige taal." };
  if (!subject.trim()) return { ok: false, message: "Vul een onderwerp in." };
  if (!body_html.trim()) return { ok: false, message: "De mail is leeg." };
  const { error } = await supabaseAdmin.from("buyback_email_templates").upsert({ key, language, subject, body_html, updated_at: new Date().toISOString() }, { onConflict: "key,language" });
  if (error) return { ok: false, message: "Opslaan mislukt. Probeer opnieuw." };
  revalidatePath("/admin/settings/email-templates");
  return { ok: true, message: `Mail opgeslagen (${language.toUpperCase()}).`, at: Date.now() };
}
