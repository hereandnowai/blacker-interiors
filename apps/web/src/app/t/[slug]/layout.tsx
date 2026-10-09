import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { AppShell, type ShellLink } from "@/components/app-shell";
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
  const links: ShellLink[] = [{ href: `/t/${slug}`, label: t("title"), icon: "dashboard" }];
  if (me.permissions.includes("tenant.settings.read")) {
    links.push({ href: `/t/${slug}/settings`, label: t("settings"), icon: "settings" });
  }
  if (me.permissions.includes("audit.read")) {
    links.push({ href: `/t/${slug}/audit`, label: t("audit"), icon: "audit" });
  }
  return (
    <AppShell workspaceName={tenant.name} links={links} currentPath={path}>
      {children}
    </AppShell>
  );
}
