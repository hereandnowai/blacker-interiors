import { PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { CatalogItemForm } from "@/components/catalog-item-form";
import { apiFetch, getMe } from "@/lib/api";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("catalog"))("newTitle") };
}

export default async function NewCatalogItemPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const returnTo = `/t/${slug}/catalog/new`;
  const me = await getMe(slug, returnTo);
  if (!me.permissions.includes("catalog.manage")) forbidden();
  const t = await getTranslations("catalog");
  const workspace = await apiFetch<{ areaUnit: string }>("/tenant", { tenant: slug, returnTo });
  return (
    <>
      <PageHeader title={t("newTitle")} />
      <CatalogItemForm slug={slug} defaultUnit={workspace.areaUnit === "sqm" ? "sqm" : "sqft"} />
    </>
  );
}
