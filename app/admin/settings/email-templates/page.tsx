// app/admin/settings/email-templates/page.tsx — Mails en meldingen (Olivier 10/12)
import { redirect } from "next/navigation";
import { requirePageAccess } from "@/lib/security/access";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getCurrentAdminUser } from "@/lib/getCurrentAdminUser";
import { hasPermission } from "@/lib/adminPermissions";
import { getNotificationSettings } from "@/lib/buybackSettings";
import MailEditor, { type Tpl } from "./MailEditor";
import NotifyForm from "./NotifyForm";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function MailSettingsPage() {
  await requirePageAccess("settings", true);
  const adminUser = await getCurrentAdminUser();
  if (!adminUser) redirect("/admin/login");
  if (!hasPermission(adminUser, "settings", "read")) return <p role="alert">Je hebt geen rechten om de instellingen te bekijken.</p>;
  const canEdit = hasPermission(adminUser, "settings", "write");
  const [notify, { data: rows, error }, { data: brand }] = await Promise.all([
    getNotificationSettings(),
    supabaseAdmin.from("buyback_email_templates").select("key, language, subject, body_html, updated_at").order("key"),
    supabaseAdmin.from("buyback_settings").select("logo_url").eq("id", 1).maybeSingle(),
  ]);
  const templates: Tpl[] = (rows ?? []).map((r) => ({ key: r.key, language: r.language, subject: r.subject ?? "", body_html: r.body_html ?? "", updated_at: r.updated_at ?? null }));
  return (
    <div style={{ display: "grid", gap: 16 }}>
      <NotifyForm canEdit={canEdit} finance={notify.finance_email ?? ""} newOrder={notify.new_order_email ?? ""} />
      {error ? <p role="alert">De mails konden niet geladen worden. Herlaad de pagina.</p> : <MailEditor templates={templates} canEdit={canEdit} logoUrl={brand?.logo_url ?? ""} />}
    </div>
  );
}
