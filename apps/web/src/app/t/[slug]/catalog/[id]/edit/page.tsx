import { buttonClass, focusRing, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { CatalogItemForm } from "@/components/catalog-item-form";
import { RecipeForm, type Recipe } from "@/components/recipe-form";
import { apiFetch, getMe } from "@/lib/api";
import type { CatalogItem } from "@/lib/catalog";
import { deleteCatalogItem } from "@/lib/catalog-actions";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("catalog"))("editTitle") };
}

export default async function EditCatalogItemPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; id: string }>;
  searchParams: Promise<{ recipe?: string; inUse?: string }>;
}) {
  const { slug, id } = await params;
  const said = await searchParams;
  const returnTo = `/t/${slug}/catalog/${id}/edit`;
  const me = await getMe(slug, returnTo);
  if (!me.permissions.includes("catalog.manage")) forbidden();
  const t = await getTranslations("catalog");
  const item = await apiFetch<CatalogItem>(`/catalog/items/${encodeURIComponent(id)}`, {
    tenant: slug,
    returnTo,
  });
  const recipe = await apiFetch<Recipe>(`/catalog/items/${item.id}/recipe`, { tenant: slug, returnTo });
  // What can be a material: everything else in the catalogue that is switched on.
  const materials = (
    await apiFetch<{ items: CatalogItem[] }>("/catalog/items?show=active&limit=500", {
      tenant: slug,
      returnTo,
    })
  ).items.filter((other) => other.id !== item.id);
  return (
    <>
      <PageHeader title={t("editTitle")} description={item.name} />
      {said.inUse ? (
        <p role="alert" className="mb-6 max-w-3xl rounded-lg bg-bad-tint p-3 font-semibold text-bad">
          {t("inUse")}
        </p>
      ) : null}
      <CatalogItemForm slug={slug} item={item} defaultUnit={item.unit} />
      <RecipeForm slug={slug} recipe={recipe} materials={materials} saved={said.recipe === "saved"} />
      <details className="mt-7 max-w-3xl rounded-xl border border-line bg-surface p-5">
        <summary className={`cursor-pointer rounded font-semibold text-bad ${focusRing}`}>
          {t("delete")}
        </summary>
        <p className="mt-3 text-ink-soft">{t("deleteConfirm")}</p>
        <form action={deleteCatalogItem} className="mt-4">
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="id" value={item.id} />
          <button type="submit" className={buttonClass("secondary", "border-bad text-bad")}>
            {t("deleteYes")}
          </button>
        </form>
      </details>
    </>
  );
}
