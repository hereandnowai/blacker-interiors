import { forbidden } from "next/navigation";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { apiFetch, getMyTenants } from "@/lib/api";
import { headers } from "next/headers";

export interface Me {
  userId: string;
  email: string;
  tenant: { id: string; slug: string; source: string };
  role: string;
  permissions: string[];
}

export default async function TenantLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const returnTo = `/t/${slug}`;
  const tenant = (await getMyTenants(returnTo)).find((x) => x.slug === slug);
  if (!tenant) forbidden();
  const me = await apiFetch<Me>("/me", { tenant: slug, returnTo });
  const t = await getTranslations("dashboard");
  const path = (await headers()).get("x-designos-path") ?? "";
  const links = [
    { href: `/t/${slug}`, label: t("title"), show: true },
    {
      href: `/t/${slug}/settings`,
      label: t("settings"),
      show: me.permissions.includes("tenant.settings.read"),
    },
    { href: `/t/${slug}/audit`, label: t("audit"), show: me.permissions.includes("audit.read") },
  ].filter((l) => l.show);
  return (
    <>
      <div className="mb-6 flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-slate-200 pb-3">
        <span className="text-lg font-semibold text-slate-900">{tenant.name}</span>
        <nav aria-label={tenant.name}>
          <ul className="flex flex-wrap gap-4">
            {links.map((l) => (
              <li key={l.href}>
                <Link
                  href={l.href}
                  aria-current={path === l.href ? "page" : undefined}
                  className={`text-sm underline-offset-4 hover:underline ${path === l.href ? "font-semibold text-teal-900" : "text-slate-800"}`}
                >
                  {l.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
      {children}
    </>
  );
}
