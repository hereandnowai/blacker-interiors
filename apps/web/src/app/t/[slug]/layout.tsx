import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { AppShell, type ShellLink } from "@/components/app-shell";
import { getMe, getMyTenants } from "@/lib/api";
import { unreadNotifications } from "@/lib/notifications";
import { headers } from "next/headers";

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
  const me = await getMe(slug, returnTo);
  const t = await getTranslations("dashboard");
  const path = (await headers()).get("x-designos-path") ?? "";
  const links: ShellLink[] = [{ href: `/t/${slug}`, label: t("title"), icon: "dashboard" }];
  if (me.permissions.includes("leads.read")) {
    links.push({ href: `/t/${slug}/leads`, label: t("leads"), icon: "leads" });
  }
  if (me.permissions.includes("clients.read")) {
    links.push({ href: `/t/${slug}/clients`, label: t("clients"), icon: "clients" });
  }
  if (me.permissions.includes("projects.read")) {
    links.push({ href: `/t/${slug}/projects`, label: t("projects"), icon: "projects" });
  }
  if (me.permissions.includes("catalog.read")) {
    links.push({ href: `/t/${slug}/catalog`, label: t("catalog"), icon: "catalog" });
  }
  if (me.permissions.includes("invoices.read")) {
    links.push({ href: `/t/${slug}/invoices`, label: t("invoices"), icon: "invoices" });
  }
  if (["vendors.read", "stock.read", "purchases.read"].some((p) => me.permissions.includes(p))) {
    links.push({ href: `/t/${slug}/buying`, label: t("buying"), icon: "buying" });
  }
  if (me.permissions.includes("production.read")) {
    links.push({ href: `/t/${slug}/production`, label: t("production"), icon: "production" });
  }
  if (me.permissions.includes("tenant.settings.read")) {
    links.push({ href: `/t/${slug}/settings`, label: t("settings"), icon: "settings" });
  }
  if (me.permissions.includes("audit.read")) {
    links.push({ href: `/t/${slug}/audit`, label: t("audit"), icon: "audit" });
  }
  return (
    <AppShell
      workspaceName={tenant.name}
      links={links}
      currentPath={path}
      notifications={{ href: `/t/${slug}/notifications`, unread: await unreadNotifications(slug) }}
    >
      {children}
    </AppShell>
  );
}
