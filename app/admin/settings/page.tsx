// app/admin/settings/page.tsx — Huisstijl (Olivier 10/12)
import { redirect } from "next/navigation";
import { requirePageAccess } from "@/lib/security/access";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getCurrentAdminUser } from "@/lib/getCurrentAdminUser";
import { hasPermission } from "@/lib/adminPermissions";
import BrandingForm from "./BrandingForm";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function SettingsBrandingPage() {
  await requirePageAccess("settings", true);
  const adminUser = await getCurrentAdminUser();
  if (!adminUser) redirect("/admin/login");
  if (!hasPermission(adminUser, "settings", "read")) return <p role="alert">Je hebt geen rechten om de instellingen te bekijken.</p>;
  const { data } = await supabaseAdmin.from("buyback_settings").select("brand_name, brand_color, logo_url, email_disclaimer, updated_at").eq("id", 1).maybeSingle();
  return (
    <BrandingForm
      canEdit={hasPermission(adminUser, "settings", "write")}
      initial={{
        brand_name: data?.brand_name ?? "",
        brand_color: data?.brand_color ?? "",
        logo_url: data?.logo_url ?? "",
        email_disclaimer: data?.email_disclaimer ?? "",
        updated_at: data?.updated_at ?? null,
      }}
    />
  );
}
