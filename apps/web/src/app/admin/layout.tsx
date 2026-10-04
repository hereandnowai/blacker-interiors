import { PageHeader } from "@designos/ui";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { apiFetch } from "@/lib/api";

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const t = await getTranslations("admin");
  // The API decides: a non-super-admin gets 403 here and the forbidden page renders; a signed-out user is sent to sign in.
  await apiFetch("/me/profile", { returnTo: "/admin" });
  await apiFetch("/platform/tenants", { returnTo: "/admin" });
  return (
    <>
      <PageHeader title={t("title")} />
      <nav aria-label={t("title")} className="mb-6 flex gap-4 border-b border-slate-200 pb-3">
        <Link href="/admin" className="text-sm text-slate-800 underline-offset-4 hover:underline">
          {t("tenants")}
        </Link>
        <Link href="/admin/flags" className="text-sm text-slate-800 underline-offset-4 hover:underline">
          {t("flags")}
        </Link>
        <Link href="/admin/backups" className="text-sm text-slate-800 underline-offset-4 hover:underline">
          {t("backups")}
        </Link>
      </nav>
      {children}
    </>
  );
}
