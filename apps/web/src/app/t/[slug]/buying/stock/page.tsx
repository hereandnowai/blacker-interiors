import { INTL_TAG, type Locale } from "@designos/i18n";
import {
  Badge,
  buttonClass,
  Card,
  Field,
  focusRing,
  inputClass,
  PageHeader,
  Table,
  Td,
  Th,
} from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import { apiFetch, getMe } from "@/lib/api";
import type { CatalogItem } from "@/lib/catalog";
import type { StockLocation, StockRow } from "@/lib/stock";
import { addStore, switchPlace } from "@/lib/stock-actions";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("stock"))("title") };
}

/** What a firm buys rather than builds: offered first when an item is chosen. */
const BOUGHT = ["material", "finish", "hardware", "accessory", "appliance"];

/**
 * Stock (PRD M11): what is on hand of each material, where it is, and what is running low. The figures are the
 * exact sums of the ledger, added up by the database; nothing is added up here. Whoever manages stock adds stores
 * and opens an item to record what came in or went out.
 */
export default async function StockPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ q?: string; place?: string; low?: string }>;
}) {
  const { slug } = await params;
  const asked = await searchParams;
  const base = `/t/${slug}/buying/stock`;
  const t = await getTranslations("stock");
  const tc = await getTranslations("catalog");
  const locale = (await getLocale()) as Locale;
  const me = await getMe(slug, base);
  if (!me.permissions.includes("stock.read")) forbidden();
  const canManage = me.permissions.includes("stock.manage");
  const places = (
    await apiFetch<{ items: StockLocation[] }>("/stock/locations", { tenant: slug, returnTo: base })
  ).items;
  const text = asked.q?.trim() ?? "";
  const place = places.find((p) => p.id === asked.place)?.id ?? "";
  const low = asked.low === "1";
  const query = new URLSearchParams();
  if (text) query.set("q", text);
  if (place) query.set("locationId", place);
  if (low) query.set("low", "true");
  const { items } = await apiFetch<{ items: StockRow[] }>(`/stock?${query.toString()}`, {
    tenant: slug,
    returnTo: base,
  });
  // The items an entry can be started for: whoever manages stock and reads the catalogue chooses from it.
  const catalogue =
    canManage && me.permissions.includes("catalog.read")
      ? (
          await apiFetch<{ items: CatalogItem[] }>("/catalog/items?show=active&limit=500", {
            tenant: slug,
            returnTo: base,
          })
        ).items.sort(
          (a, b) =>
            Number(!BOUGHT.includes(a.category)) - Number(!BOUGHT.includes(b.category)) ||
            a.name.localeCompare(b.name, INTL_TAG[locale]),
        )
      : [];
  const filtered = text !== "" || place !== "" || low;
  const unit = (key: string): string => (tc.has(`units.${key}`) ? tc(`units.${key}`) : key);
  // A number and its unit, in that order in every language here.
  const amount = (quantity: string, key: string): string => `${quantity} ${unit(key)}`;
  const messages = {
    storeName: t("errors.storeName"),
    name_taken: t("errors.name_taken"),
    generic: t("errors.generic"),
  };

  return (
    <>
      <Link
        href={`/t/${slug}/buying`}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {t("backToBuying")}
      </Link>
      <PageHeader title={t("title")} description={t("subtitle")} />
      <form
        // Starts afresh with the filters of the address: "Reset" also clears what was typed and not applied.
        key={`${text}|${place}|${String(low)}`}
        role="search"
        method="get"
        className="mb-5 flex flex-wrap items-end gap-3"
      >
        <Field label={t("search")} htmlFor="stock-q">
          <input
            id="stock-q"
            name="q"
            type="search"
            maxLength={100}
            defaultValue={text}
            className={inputClass}
          />
        </Field>
        <Field label={t("place")} htmlFor="stock-place">
          <select id="stock-place" name="place" defaultValue={place} className={inputClass}>
            <option value="">{t("anyPlace")}</option>
            {places.map((p) => (
              <option key={p.id} value={p.id}>
                {p.kind === "site" ? t("siteOf", { name: p.name }) : p.name}
              </option>
            ))}
          </select>
        </Field>
        <label className="flex min-h-11 items-center gap-2 text-ink">
          <input type="checkbox" name="low" value="1" defaultChecked={low} className="size-5" />
          {t("onlyLow")}
        </label>
        <button type="submit" className={buttonClass("secondary")}>
          {t("apply")}
        </button>
        {filtered ? (
          <Link href={base} className={buttonClass("ghost")}>
            {t("reset")}
          </Link>
        ) : null}
      </form>
      {items.length === 0 ? (
        <p className="mb-6 text-muted">{t(filtered ? "noMatch" : "empty")}</p>
      ) : (
        <Table caption={t("title")}>
          <thead>
            <tr>
              <Th>{t("item")}</Th>
              <Th>{t("onHand")}</Th>
              <Th>{t("where")}</Th>
              <Th>{t("level")}</Th>
            </tr>
          </thead>
          <tbody>
            {items.map((row) => (
              <tr key={row.catalogItemId}>
                <Td>
                  <Link
                    href={`${base}/item?id=${row.catalogItemId}`}
                    className={`rounded font-semibold text-ink underline underline-offset-4 ${focusRing}`}
                  >
                    {row.itemName}
                  </Link>
                  <span className="block text-sm text-muted">{tc(`categories.${row.itemCategory}`)}</span>
                </Td>
                <Td>
                  <span className="font-semibold text-ink">{amount(row.quantity, row.itemUnit)}</span>
                  {row.low ? (
                    <span className="block">
                      <Badge tone="warn">{t("low")}</Badge>
                    </span>
                  ) : null}
                </Td>
                <Td>
                  {row.places.length === 0 ? (
                    <span className="text-muted">{t("nowhere")}</span>
                  ) : (
                    <ul className="flex flex-col">
                      {row.places.map((p) => (
                        <li key={p.locationId}>
                          {p.locationKind === "site" ? t("siteOf", { name: p.locationName }) : p.locationName}
                          : {amount(p.quantity, row.itemUnit)}
                        </li>
                      ))}
                    </ul>
                  )}
                </Td>
                <Td>
                  {row.reorderLevel === null ? (
                    <span className="text-muted">{t("noLevel")}</span>
                  ) : (
                    amount(row.reorderLevel, row.itemUnit)
                  )}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}

      <div className="mt-8 flex flex-col gap-6">
        {catalogue.length > 0 ? (
          <Card aria-labelledby="stock-open" className="max-w-3xl">
            <h2 id="stock-open" className="mb-2 text-lg font-bold text-ink">
              {t("open.title")}
            </h2>
            <p className="mb-3 text-ink-soft">{t("open.intro")}</p>
            {/* A plain form: it opens the page of the item that is chosen. */}
            <form method="get" action={`${base}/item`} className="flex flex-wrap items-end gap-3">
              <Field label={t("item")} htmlFor="stock-open-item">
                <select id="stock-open-item" name="id" required defaultValue="" className={inputClass}>
                  <option value="" disabled>
                    {t("open.choose")}
                  </option>
                  {catalogue.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} ({unit(item.unit)})
                    </option>
                  ))}
                </select>
              </Field>
              <button type="submit" className={buttonClass("secondary")}>
                {t("open.go")}
              </button>
            </form>
          </Card>
        ) : null}

        <Card aria-labelledby="stock-places" className="max-w-3xl">
          <h2 id="stock-places" className="mb-2 text-lg font-bold text-ink">
            {t("places.title")}
          </h2>
          <p className="mb-3 text-ink-soft">{t("places.intro")}</p>
          {places.length === 0 ? (
            <p className="text-muted">{t("places.none")}</p>
          ) : (
            <ul className="flex flex-col">
              {places.map((p) => (
                <li
                  key={p.id}
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line py-2 first:border-t-0"
                >
                  <span className="text-ink">
                    {p.kind === "site" ? t("siteOf", { name: p.name }) : p.name}
                  </span>
                  {p.active ? null : <Badge>{t("places.off")}</Badge>}
                  {canManage ? (
                    <form action={switchPlace} className="ms-auto">
                      <input type="hidden" name="slug" value={slug} />
                      <input type="hidden" name="id" value={p.id} />
                      <input type="hidden" name="active" value={String(!p.active)} />
                      <button
                        type="submit"
                        className={buttonClass("ghost", "min-h-9 px-2 text-sm")}
                        aria-label={t(p.active ? "places.switchOffNamed" : "places.switchOnNamed", {
                          name: p.name,
                        })}
                      >
                        {t(p.active ? "places.switchOff" : "places.switchOn")}
                      </button>
                    </form>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {canManage ? (
            <ActionForm
              // Starts afresh once a store is added; keeps what was typed when it was refused.
              key={places.length}
              action={addStore}
              messages={messages}
              className="mt-4 flex flex-col gap-3"
            >
              <input type="hidden" name="slug" value={slug} />
              <div className="flex flex-wrap items-end gap-3">
                <Field label={t("places.name")} htmlFor="stock-store-name">
                  <input
                    id="stock-store-name"
                    name="name"
                    required
                    maxLength={120}
                    autoComplete="off"
                    className={inputClass}
                  />
                </Field>
                <button type="submit" className={buttonClass("secondary")}>
                  {t("places.add")}
                </button>
              </div>
            </ActionForm>
          ) : null}
        </Card>
      </div>
    </>
  );
}
