import { minorToInput } from "@designos/i18n";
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
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import { apiFetch, getMe } from "@/lib/api";
import type { PriceListPrices } from "@/lib/catalog";
import { deletePriceList, savePriceList, savePrices } from "@/lib/catalog-actions";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("catalog.lists"))("title") };
}

/**
 * One price list: its period, and the rate of every item in it. Rates are typed per unit in the list's currency;
 * an emptied rate takes the item out of the list. What an item costs the firm shows only to whoever keeps the
 * catalogue.
 */
export default async function PriceListPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; id: string }>;
  searchParams: Promise<{ saved?: string }>;
}) {
  const { slug, id } = await params;
  const q = await searchParams;
  const base = `/t/${slug}/catalog/price-lists`;
  const returnTo = `${base}/${id}`;
  const t = await getTranslations("catalog.lists");
  const tcat = await getTranslations("catalog");
  const tc = await getTranslations("common");
  const me = await getMe(slug, returnTo);
  const canManage = me.permissions.includes("catalog.manage");
  const data = await apiFetch<PriceListPrices>(`/catalog/price-lists/${encodeURIComponent(id)}/prices`, {
    tenant: slug,
    returnTo,
  });
  const list = data.priceList;
  const amount = (minor: number | null): string => (minor === null ? "" : minorToInput(minor, list.currency));
  const messages: Record<string, string> = {};
  for (const key of [
    "nameRequired",
    "nameTaken",
    "currency",
    "period",
    "dates",
    "amount",
    "generic",
  ] as const)
    messages[key] = t(`errors.${key}`);
  const unit = (key: string): string => (tcat.has(`units.${key}`) ? tcat(`units.${key}`) : key);

  return (
    <>
      <PageHeader
        title={list.name}
        description={list.currency}
        actions={
          <Link href={base} className={buttonClass("ghost")}>
            {tc("back")}
          </Link>
        }
      />
      {q.saved ? (
        <p role="status" className="mb-6 max-w-3xl rounded-lg bg-good-tint p-3 font-semibold text-good">
          {t("saved")}
        </p>
      ) : null}
      {canManage ? (
        <Card aria-labelledby="price-list-details" className="mb-7 max-w-3xl">
          <h2 id="price-list-details" className="mb-4 text-lg font-bold text-ink">
            {t("details")}
          </h2>
          <ActionForm
            key={[list.name, list.region, list.validFrom, list.validTo, list.active].join("|")}
            action={savePriceList}
            messages={messages}
            className="flex flex-col gap-5"
          >
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="id" value={list.id} />
            <div className="grid gap-5 sm:grid-cols-2">
              <Field label={t("name")} htmlFor="list-name">
                <input
                  id="list-name"
                  name="name"
                  required
                  maxLength={120}
                  defaultValue={list.name}
                  autoComplete="off"
                  className={inputClass}
                />
              </Field>
              <Field label={t("region")} htmlFor="list-region">
                <input
                  id="list-region"
                  name="region"
                  maxLength={60}
                  defaultValue={list.region ?? ""}
                  autoComplete="off"
                  className={inputClass}
                />
              </Field>
              <Field label={t("validFrom")} htmlFor="list-from">
                <input
                  id="list-from"
                  name="validFrom"
                  type="date"
                  required
                  defaultValue={list.validFrom}
                  className={inputClass}
                />
              </Field>
              <Field label={t("validTo")} htmlFor="list-to">
                <input
                  id="list-to"
                  name="validTo"
                  type="date"
                  defaultValue={list.validTo ?? ""}
                  className={inputClass}
                />
              </Field>
            </div>
            <label className="flex min-h-11 items-center gap-2 text-ink">
              <input
                type="checkbox"
                name="active"
                defaultChecked={list.active}
                className={`size-4 accent-accent ${focusRing}`}
              />
              {t("active")}
            </label>
            <button type="submit" className={`${buttonClass("primary")} self-start`}>
              {t("save")}
            </button>
          </ActionForm>
        </Card>
      ) : list.active ? null : (
        <p className="mb-5">
          <Badge tone="warn">{t("off")}</Badge>
        </p>
      )}

      <section aria-labelledby="price-list-prices">
        <h2 id="price-list-prices" className="mb-1 text-lg font-bold text-ink">
          {t("prices")}
        </h2>
        {data.items.length === 0 ? (
          <p className="text-muted">{t("noItems")}</p>
        ) : canManage ? (
          <ActionForm
            key={data.items.map((row) => `${String(row.sellMinor)}:${String(row.costMinor)}`).join("|")}
            action={savePrices}
            messages={messages}
            className="flex flex-col gap-4"
          >
            <p className="max-w-prose text-muted">{t("pricesIntro", { currency: list.currency })}</p>
            {data.showsCost ? <p className="max-w-prose text-sm text-muted">{t("costHint")}</p> : null}
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="id" value={list.id} />
            <input type="hidden" name="currency" value={list.currency} />
            <input type="hidden" name="withCost" value={data.showsCost ? "1" : "0"} />
            <Table caption={t("prices")}>
              <thead>
                <tr>
                  <Th>{tcat("name")}</Th>
                  <Th>{tcat("unit")}</Th>
                  <Th>{t("sell")}</Th>
                  {data.showsCost ? <Th>{t("cost")}</Th> : null}
                </tr>
              </thead>
              <tbody>
                {data.items.map(({ item, sellMinor, costMinor }) => (
                  <tr key={item.id}>
                    <Td>
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-ink">{item.name}</span>
                        {item.active ? null : <Badge tone="warn">{tcat("off")}</Badge>}
                      </span>
                      <input type="hidden" name="items" value={item.id} />
                      <input type="hidden" name={`was-sell:${item.id}`} value={amount(sellMinor)} />
                      <input type="hidden" name={`was-cost:${item.id}`} value={amount(costMinor)} />
                    </Td>
                    <Td>{unit(item.unit)}</Td>
                    <Td>
                      <input
                        name={`sell:${item.id}`}
                        inputMode="decimal"
                        maxLength={20}
                        defaultValue={amount(sellMinor)}
                        aria-label={t("sellLabel", { name: item.name })}
                        autoComplete="off"
                        className={`${inputClass} w-36`}
                      />
                    </Td>
                    {data.showsCost ? (
                      <Td>
                        <input
                          name={`cost:${item.id}`}
                          inputMode="decimal"
                          maxLength={20}
                          defaultValue={amount(costMinor)}
                          aria-label={t("costLabel", { name: item.name })}
                          autoComplete="off"
                          className={`${inputClass} w-36`}
                        />
                      </Td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </Table>
            <button type="submit" className={`${buttonClass("primary")} self-start`}>
              {t("savePrices")}
            </button>
          </ActionForm>
        ) : (
          <>
            <p className="mb-3 max-w-prose text-muted">{t("readOnly")}</p>
            <Table caption={t("prices")}>
              <thead>
                <tr>
                  <Th>{tcat("name")}</Th>
                  <Th>{tcat("unit")}</Th>
                  <Th>{t("sell")}</Th>
                </tr>
              </thead>
              <tbody>
                {data.items
                  .filter((row) => row.sellMinor !== null)
                  .map(({ item, sellMinor }) => (
                    <tr key={item.id}>
                      <Td>{item.name}</Td>
                      <Td>{unit(item.unit)}</Td>
                      <Td>{amount(sellMinor)}</Td>
                    </tr>
                  ))}
              </tbody>
            </Table>
          </>
        )}
      </section>

      {canManage ? (
        <details className="mt-7 max-w-3xl rounded-xl border border-line bg-surface p-5">
          <summary className={`cursor-pointer rounded font-semibold text-bad ${focusRing}`}>
            {t("delete")}
          </summary>
          <p className="mt-3 text-ink-soft">{t("deleteConfirm")}</p>
          <form action={deletePriceList} className="mt-4">
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="id" value={list.id} />
            <button type="submit" className={buttonClass("secondary", "border-bad text-bad")}>
              {t("deleteYes")}
            </button>
          </form>
        </details>
      ) : null}
    </>
  );
}
