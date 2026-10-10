import { Badge, buttonClass, Field, focusRing, inputClass, PageHeader, Table, Td, Th } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { apiFetch, getMe } from "@/lib/api";
import { CATALOG_CATEGORIES, type CatalogItem } from "@/lib/catalog";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("catalog"))("title") };
}

/**
 * The catalogue (PRD M7): what the firm sells and builds with, and how each thing is priced. Everyone who quotes or
 * designs reads it; whoever keeps it (`catalog.manage`) adds and changes items. Prices are on the price lists.
 */
export default async function CatalogPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ q?: string; category?: string; show?: string; cursor?: string }>;
}) {
  const { slug } = await params;
  const q = await searchParams;
  const base = `/t/${slug}/catalog`;
  const t = await getTranslations("catalog");
  const tqt = await getTranslations("quoteTemplates");
  const me = await getMe(slug, base);
  const canManage = me.permissions.includes("catalog.manage");
  const category = CATALOG_CATEGORIES.find((c) => c === q.category);
  const show = q.show === "all" && canManage ? "all" : "active";
  const text = q.q?.trim() ?? "";
  const query = new URLSearchParams({ show, limit: "100" });
  if (text) query.set("q", text);
  if (category) query.set("category", category);
  if (q.cursor) query.set("cursor", q.cursor);
  const page = await apiFetch<{ items: CatalogItem[]; nextCursor: string | null }>(
    `/catalog/items?${query.toString()}`,
    { tenant: slug, returnTo: base },
  );
  const filtered = text !== "" || category !== undefined || show === "all";
  const more = new URLSearchParams();
  if (text) more.set("q", text);
  if (category) more.set("category", category);
  if (show === "all") more.set("show", "all");
  if (page.nextCursor) more.set("cursor", page.nextCursor);

  return (
    <>
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          <>
            <Link href={`${base}/price-lists`} className={buttonClass("secondary")}>
              {t("priceLists")}
            </Link>
            {me.permissions.includes("quotes.read") ? (
              <Link href={`${base}/quote-templates`} className={buttonClass("secondary")}>
                {tqt("open")}
              </Link>
            ) : null}
            {canManage ? (
              <Link href={`${base}/new`} className={buttonClass("primary")}>
                {t("add")}
              </Link>
            ) : null}
          </>
        }
      />
      <form
        // Starts afresh with the filters of the address: "Reset" also clears what was typed and not applied.
        key={`${text}|${category ?? ""}|${show}`}
        role="search"
        method="get"
        className="mb-5 flex flex-wrap items-end gap-3"
      >
        <Field label={t("search")} htmlFor="catalog-q">
          <input
            id="catalog-q"
            type="search"
            name="q"
            defaultValue={text}
            maxLength={100}
            className={inputClass}
          />
        </Field>
        <Field label={t("category")} htmlFor="catalog-category">
          <select id="catalog-category" name="category" defaultValue={category ?? ""} className={inputClass}>
            <option value="">{t("anyCategory")}</option>
            {CATALOG_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {t(`categories.${c}`)}
              </option>
            ))}
          </select>
        </Field>
        {canManage ? (
          <Field label={t("show")} htmlFor="catalog-show">
            <select id="catalog-show" name="show" defaultValue={show} className={inputClass}>
              <option value="active">{t("showActive")}</option>
              <option value="all">{t("showAll")}</option>
            </select>
          </Field>
        ) : null}
        <button type="submit" className={buttonClass("secondary")}>
          {t("apply")}
        </button>
        {filtered ? (
          <Link href={base} className={buttonClass("ghost")}>
            {t("reset")}
          </Link>
        ) : null}
      </form>
      {page.items.length === 0 ? (
        <p className="text-muted">{t(filtered ? "noMatch" : "empty")}</p>
      ) : (
        <Table caption={t("title")}>
          <thead>
            <tr>
              <Th>{t("name")}</Th>
              <Th>{t("code")}</Th>
              <Th>{t("category")}</Th>
              <Th>{t("pricing")}</Th>
              <Th>{t("unit")}</Th>
              <Th>{t("tags")}</Th>
            </tr>
          </thead>
          <tbody>
            {page.items.map((item) => (
              <tr key={item.id}>
                <Td>
                  <span className="flex flex-wrap items-center gap-2">
                    {canManage ? (
                      <Link
                        href={`${base}/${item.id}/edit`}
                        className={`rounded font-semibold text-ink underline-offset-4 hover:underline ${focusRing}`}
                      >
                        {item.name}
                      </Link>
                    ) : (
                      <span className="font-semibold text-ink">{item.name}</span>
                    )}
                    {item.active ? null : <Badge tone="warn">{t("off")}</Badge>}
                  </span>
                </Td>
                <Td>{item.code ?? ""}</Td>
                <Td>{t(`categories.${item.category}`)}</Td>
                <Td>{t(`pricingKinds.${item.pricing}`)}</Td>
                <Td>{t.has(`units.${item.unit}`) ? t(`units.${item.unit}`) : item.unit}</Td>
                <Td>{item.tags.join(", ")}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {page.nextCursor ? (
        <p className="mt-4">
          <Link href={`${base}?${more.toString()}`} className={buttonClass("secondary")}>
            {t("more")}
          </Link>
        </p>
      ) : null}
    </>
  );
}
