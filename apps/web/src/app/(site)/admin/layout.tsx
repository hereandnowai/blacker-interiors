import { focusRing, PageHeader } from "@designos/ui";
import { headers } from "next/headers";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { apiFetch } from "@/lib/api";

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const t = await getTranslations("admin");
  // The API decides: a non-super-admin gets 403 here and the forbidden page renders; a signed-out user is sent to sign in.
  await apiFetch("/me/profile", { returnTo: "/admin" });
  await apiFetch("/platform/tenants", { returnTo: "/admin" });
  const path = (await headers()).get("x-designos-path") ?? "";
  const tabs = [
    { href: "/admin", label: t("tenants") },
    { href: "/admin/flags", label: t("flags") },
    { href: "/admin/backups", label: t("backups") },
  ];
  return (
    <>
      <PageHeader title={t("title")} />
      <nav aria-label={t("title")} className="mb-6 flex flex-wrap gap-1 border-b border-line pb-3">
        {tabs.map((tab) => {
          const active = path === tab.href;
          return (
            <Link
              key={tab.href}
              href={tab.href}
              aria-current={active ? "page" : undefined}
              className={`inline-flex min-h-11 items-center rounded-lg px-3 text-sm ${focusRing} ${
                active ? "bg-tint font-semibold text-accent" : "font-medium text-ink-soft hover:bg-tint"
              }`}
            >
              {tab.label}
            </Link>
          );
        })}
      </nav>
      {children}
    </>
  );
}
