import { formatMoney, INTL_TAG, minorDigits, type Locale } from "@designos/i18n";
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
import { VendorForm } from "@/components/vendor-form";
import { apiFetch, getMe } from "@/lib/api";
import type { CatalogItem } from "@/lib/catalog";
import { removeVendor, removeVendorPrice, saveVendorPrice } from "@/lib/vendor-actions";
import type { Vendor, VendorPrices } from "@/lib/vendors";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("vendors"))("title") };
}

const PRICE_ERRORS = [
  "item",
  "price",
  "packSize",
  "minPacks",
  "leadDays",
  "validFrom",
  "no_such_item",
  "no_such_currency",
  "generic",
] as const;
/** What a firm buys rather than builds: offered first when a price is added. */
const BOUGHT = ["material", "finish", "hardware", "accessory", "appliance"];

/**
 * One vendor (PRD M11): who they are, and what they charge for the catalogue's items. A price is for one pack as
 * the vendor sells it, from a day on; what one unit comes to is worked out on the server, so that vendors who sell
 * in different packs can be compared. Nothing is worked out here.
 */
export default async function VendorPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; id: string }>;
  searchParams: Promise<{ saved?: string; priced?: string; inUse?: string }>;
}) {
  const { slug, id } = await params;
  const said = await searchParams;
  const base = `/t/${slug}/buying/vendors`;
  const returnTo = `${base}/${id}`;
  const t = await getTranslations("vendors");
  const tc = await getTranslations("catalog");
  const locale = (await getLocale()) as Locale;
  const me = await getMe(slug, returnTo);
  if (!me.permissions.includes("vendors.read")) forbidden();
  const canManage = me.permissions.includes("vendors.manage");
  const vendor = await apiFetch<Vendor>(`/vendors/${encodeURIComponent(id)}`, { tenant: slug, returnTo });
  const prices = await apiFetch<VendorPrices>(`/vendors/${vendor.id}/prices`, { tenant: slug, returnTo });
  const workspace = await apiFetch<{ baseCurrency: string }>("/tenant", { tenant: slug, returnTo });
  // The items a price can be added for: everything that is switched on, what is bought first.
  const items = canManage
    ? (
        await apiFetch<{ items: CatalogItem[] }>("/catalog/items?show=active&limit=500", {
          tenant: slug,
          returnTo,
        })
      ).items.sort(
        (a, b) =>
          Number(!BOUGHT.includes(a.category)) - Number(!BOUGHT.includes(b.category)) ||
          a.name.localeCompare(b.name, INTL_TAG[locale]),
      )
    : [];
  const messages: Record<string, string> = {};
  for (const key of PRICE_ERRORS) messages[key] = t(`prices.errors.${key}`);
  const day = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium", timeZone: "UTC" });
  const date = (iso: string): string => day.format(new Date(`${iso}T00:00:00Z`));
  const unit = (key: string): string => (tc.has(`units.${key}`) ? tc(`units.${key}`) : key);
  const facts: [string, string | null, boolean?][] = [
    [t("fields.code"), vendor.code, true],
    [t("fields.contactName"), vendor.contactName],
    [t("fields.phone"), vendor.phone, true],
    [t("fields.email"), vendor.email, true],
    [t("fields.address"), vendor.address],
    [t("fields.city"), vendor.city],
    [t("fields.region"), vendor.region],
    [t("fields.country"), vendor.country, true],
    [t("fields.taxNumber"), vendor.taxNumber, true],
    [t("fields.paymentTerms"), vendor.paymentTerms],
    [t("fields.notes"), vendor.notes],
  ];

  return (
    <>
      <Link
        href={base}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {t("back")}
      </Link>
      <PageHeader
        title={vendor.name}
        actions={
          vendor.active && me.permissions.includes("purchases.write") ? (
            <Link
              href={`/t/${slug}/buying/orders/new?vendor=${vendor.id}`}
              className={buttonClass("secondary")}
            >
              {t("startOrder")}
            </Link>
          ) : undefined
        }
      />
      {vendor.active ? null : (
        <p className="mb-4">
          <Badge>{t("off")}</Badge>
        </p>
      )}
      {said.inUse ? (
        <p role="alert" className="mb-6 max-w-3xl rounded-lg bg-bad-tint p-3 font-semibold text-bad">
          {t("inUse")}
        </p>
      ) : null}
      {said.saved || said.priced ? (
        <p role="status" className="mb-6 max-w-3xl rounded-lg bg-good-tint p-3 font-semibold text-good">
          {t("saved")}
        </p>
      ) : null}
      <div className="flex flex-col gap-6">
        <Card aria-labelledby="vendor-details" className="max-w-3xl">
          <h2 id="vendor-details" className="mb-2 text-lg font-bold text-ink">
            {t("details")}
          </h2>
          {facts.some(([, value]) => value) ? (
            <dl className="flex flex-col gap-1">
              {facts
                .filter(([, value]) => value)
                .map(([label, value, ltr]) => (
                  <div key={label} className="flex flex-wrap gap-x-4 text-ink">
                    <dt className="w-48 text-ink-soft">{label}</dt>
                    <dd className="min-w-0 flex-1 whitespace-pre-line">
                      {ltr ? <bdi dir="ltr">{value}</bdi> : value}
                    </dd>
                  </div>
                ))}
            </dl>
          ) : (
            <p className="text-muted">{t("noDetails")}</p>
          )}
        </Card>

        <section aria-labelledby="vendor-prices" className="max-w-5xl">
          <h2 id="vendor-prices" className="mb-2 text-lg font-bold text-ink">
            {t("prices.title")}
          </h2>
          <p className="mb-3 text-ink-soft">{t("prices.intro")}</p>
          {prices.items.length === 0 ? (
            <p className="text-muted">{t("prices.none")}</p>
          ) : (
            <Table caption={t("prices.title")}>
              <thead>
                <tr>
                  <Th>{t("prices.item")}</Th>
                  <Th>{t("prices.pack")}</Th>
                  <Th>{t("prices.price")}</Th>
                  <Th>{t("prices.perUnit")}</Th>
                  <Th>{t("prices.from")}</Th>
                  {canManage ? <Th>{t("prices.actions")}</Th> : null}
                </tr>
              </thead>
              <tbody>
                {prices.items.map((p) => (
                  <tr key={p.id}>
                    <Td>
                      <span className="font-semibold text-ink">{p.itemName}</span>
                      <span className="block text-sm text-muted">
                        {tc(`categories.${p.itemCategory}`)}
                        {p.vendorCode ? (
                          <>
                            {" · "}
                            <bdi dir="ltr">{p.vendorCode}</bdi>
                          </>
                        ) : null}
                      </span>
                    </Td>
                    <Td>
                      {p.packLabel ?? t("prices.packOf", { size: p.packSize, unit: unit(p.itemUnit) })}
                      <span className="block text-sm text-muted">
                        {p.packLabel
                          ? t("prices.packOf", { size: p.packSize, unit: unit(p.itemUnit) })
                          : null}
                        {p.minPacks ? ` ${t("prices.atLeast", { packs: p.minPacks })}` : null}
                        {p.leadDays !== null ? ` ${t("prices.lead", { days: p.leadDays })}` : null}
                      </span>
                    </Td>
                    <Td>{formatMoney(p.priceMinor, p.currency, locale)}</Td>
                    <Td>
                      {t("prices.per", {
                        amount: formatMoney(p.unitPriceMinor, p.currency, locale),
                        unit: unit(p.itemUnit),
                      })}
                    </Td>
                    <Td>
                      {date(p.validFrom)}
                      <span className="block">
                        <Badge tone={p.current ? "good" : "neutral"}>
                          {t(
                            p.current
                              ? "prices.now"
                              : p.validFrom > prices.today
                                ? "prices.later"
                                : "prices.earlier",
                          )}
                        </Badge>
                      </span>
                    </Td>
                    {canManage ? (
                      <Td>
                        <form action={removeVendorPrice}>
                          <input type="hidden" name="slug" value={slug} />
                          <input type="hidden" name="id" value={vendor.id} />
                          <input type="hidden" name="priceId" value={p.id} />
                          <button
                            type="submit"
                            className={buttonClass("ghost", "min-h-9 px-2 text-sm")}
                            aria-label={t("prices.removeNamed", {
                              item: p.itemName,
                              date: date(p.validFrom),
                            })}
                          >
                            {t("prices.remove")}
                          </button>
                        </form>
                      </Td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </section>

        {canManage ? (
          <Card aria-labelledby="vendor-add-price" className="max-w-3xl">
            <h2 id="vendor-add-price" className="mb-2 text-lg font-bold text-ink">
              {t("prices.addTitle")}
            </h2>
            {items.length === 0 ? (
              <p className="text-muted">{t("prices.noItems")}</p>
            ) : (
              <ActionForm
                // Starts afresh once a price is saved; keeps what was typed when it was refused.
                key={prices.items.map((p) => `${p.id}:${String(p.priceMinor)}`).join(",")}
                action={saveVendorPrice}
                messages={messages}
                className="flex flex-col gap-3"
              >
                <input type="hidden" name="slug" value={slug} />
                <input type="hidden" name="id" value={vendor.id} />
                <input type="hidden" name="currency" value={workspace.baseCurrency} />
                <Field label={t("prices.item")} htmlFor="price-item">
                  <select
                    id="price-item"
                    name="catalogItemId"
                    required
                    defaultValue=""
                    className={inputClass}
                  >
                    <option value="" disabled>
                      {t("prices.chooseItem")}
                    </option>
                    {items.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name} ({unit(item.unit)})
                      </option>
                    ))}
                  </select>
                </Field>
                <div className="flex flex-wrap gap-3">
                  <Field
                    label={t("prices.priceIn", { currency: workspace.baseCurrency })}
                    htmlFor="price-price"
                  >
                    <input
                      id="price-price"
                      name="price"
                      inputMode="decimal"
                      required
                      maxLength={18}
                      autoComplete="off"
                      dir="ltr"
                      placeholder={(0).toFixed(minorDigits(workspace.baseCurrency))}
                      className={`${inputClass} w-40`}
                    />
                  </Field>
                  <Field label={t("prices.packSize")} htmlFor="price-pack-size">
                    <input
                      id="price-pack-size"
                      name="packSize"
                      inputMode="decimal"
                      required
                      maxLength={13}
                      defaultValue="1"
                      autoComplete="off"
                      dir="ltr"
                      className={`${inputClass} w-32`}
                    />
                  </Field>
                  <Field label={t("prices.packLabel")} htmlFor="price-pack-label">
                    <input
                      id="price-pack-label"
                      name="packLabel"
                      maxLength={60}
                      autoComplete="off"
                      className={inputClass}
                    />
                  </Field>
                </div>
                <p className="text-sm text-ink-soft">{t("prices.packHint")}</p>
                <div className="flex flex-wrap gap-3">
                  <Field label={t("prices.validFrom")} htmlFor="price-from">
                    <input
                      id="price-from"
                      name="validFrom"
                      type="date"
                      required
                      defaultValue={prices.today}
                      className={inputClass}
                    />
                  </Field>
                  <Field label={t("prices.minPacks")} htmlFor="price-min">
                    <input
                      id="price-min"
                      name="minPacks"
                      inputMode="decimal"
                      maxLength={13}
                      autoComplete="off"
                      dir="ltr"
                      className={`${inputClass} w-32`}
                    />
                  </Field>
                  <Field label={t("prices.leadDays")} htmlFor="price-lead">
                    <input
                      id="price-lead"
                      name="leadDays"
                      inputMode="numeric"
                      maxLength={3}
                      autoComplete="off"
                      dir="ltr"
                      className={`${inputClass} w-32`}
                    />
                  </Field>
                  <Field label={t("prices.vendorCode")} htmlFor="price-code">
                    <input
                      id="price-code"
                      name="vendorCode"
                      maxLength={60}
                      autoComplete="off"
                      dir="ltr"
                      className={`${inputClass} w-44`}
                    />
                  </Field>
                </div>
                <div>
                  <button type="submit" className={buttonClass("primary")}>
                    {t("prices.save")}
                  </button>
                </div>
              </ActionForm>
            )}
          </Card>
        ) : null}

        {canManage ? (
          <>
            <details className="max-w-3xl rounded-xl border border-line bg-surface p-5">
              <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
                {t("change")}
              </summary>
              <div className="mt-4">
                <VendorForm slug={slug} vendor={vendor} />
              </div>
            </details>
            <details className="max-w-3xl rounded-xl border border-line bg-surface p-5">
              <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
                {t("delete")}
              </summary>
              <p className="mt-3 text-ink-soft">{t("deleteIntro")}</p>
              <form action={removeVendor} className="mt-3">
                <input type="hidden" name="slug" value={slug} />
                <input type="hidden" name="id" value={vendor.id} />
                <button type="submit" className={buttonClass("secondary")}>
                  {t("deleteYes")}
                </button>
              </form>
            </details>
          </>
        ) : null}
      </div>
    </>
  );
}
