import { INTL_TAG, type Locale } from "@designos/i18n";
import { Badge, buttonClass, Card, Field, inputClass, PageHeader, Table, Td, Th } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import { apiFetch, getMe } from "@/lib/api";
import type { PriceList } from "@/lib/catalog";
import { savePriceList } from "@/lib/catalog-actions";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("catalog.lists"))("title") };
}

/** Price lists (PRD M7): the rates for a period, in one currency. A quote takes the rate that is valid on its date. */
export default async function PriceListsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const base = `/t/${slug}/catalog/price-lists`;
  const t = await getTranslations("catalog.lists");
  const tc = await getTranslations("common");
  const locale = (await getLocale()) as Locale;
  const me = await getMe(slug, base);
  const canManage = me.permissions.includes("catalog.manage");
  const [lists, workspace] = await Promise.all([
    apiFetch<{ items: PriceList[] }>("/catalog/price-lists", { tenant: slug, returnTo: base }),
    apiFetch<{ baseCurrency: string }>("/tenant", { tenant: slug, returnTo: base }),
  ]);
  // A calendar date has no time zone: it is shown as the date it is.
  const day = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium", timeZone: "UTC" });
  const date = (iso: string): string => day.format(new Date(`${iso}T00:00:00Z`));
  const messages: Record<string, string> = {};
  for (const key of ["nameRequired", "nameTaken", "currency", "period", "dates", "generic"] as const)
    messages[key] = t(`errors.${key}`);

  return (
    <>
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          <Link href={`/t/${slug}/catalog`} className={buttonClass("ghost")}>
            {tc("back")}
          </Link>
        }
      />
      {lists.items.length === 0 ? (
        <p className="text-muted">{t("empty")}</p>
      ) : (
        <Table caption={t("title")}>
          <thead>
            <tr>
              <Th>{t("name")}</Th>
              <Th>{t("currency")}</Th>
              <Th>{t("validFrom")}</Th>
              <Th>{t("region")}</Th>
              <Th>{t("items")}</Th>
            </tr>
          </thead>
          <tbody>
            {lists.items.map((list) => (
              <tr key={list.id}>
                <Td>
                  <span className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`${base}/${list.id}`}
                      className="rounded font-semibold text-ink underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      {list.name}
                    </Link>
                    {list.active ? null : <Badge tone="warn">{t("off")}</Badge>}
                  </span>
                </Td>
                <Td>{list.currency}</Td>
                <Td>
                  {t("period", {
                    from: date(list.validFrom),
                    to: list.validTo ? date(list.validTo) : t("untilNewer"),
                  })}
                </Td>
                <Td>{list.region ?? ""}</Td>
                <Td>{list.items}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {canManage ? (
        <Card aria-labelledby="price-list-add" className="mt-7 max-w-3xl">
          <h2 id="price-list-add" className="mb-4 text-lg font-bold text-ink">
            {t("add")}
          </h2>
          <ActionForm action={savePriceList} messages={messages} className="flex flex-col gap-5">
            <input type="hidden" name="slug" value={slug} />
            <div className="grid gap-5 sm:grid-cols-2">
              <Field label={t("name")} htmlFor="list-name">
                <input
                  id="list-name"
                  name="name"
                  required
                  maxLength={120}
                  autoComplete="off"
                  className={inputClass}
                />
              </Field>
              <Field label={t("currency")} htmlFor="list-currency">
                <input
                  id="list-currency"
                  name="currency"
                  required
                  maxLength={3}
                  pattern="[A-Z]{3}"
                  defaultValue={workspace.baseCurrency}
                  autoComplete="off"
                  className={inputClass}
                />
              </Field>
              <Field label={t("validFrom")} htmlFor="list-from">
                <input id="list-from" name="validFrom" type="date" required className={inputClass} />
              </Field>
              <div className="flex flex-col gap-1">
                <Field label={t("validTo")} htmlFor="list-to">
                  <input
                    id="list-to"
                    name="validTo"
                    type="date"
                    aria-describedby="list-to-hint"
                    className={inputClass}
                  />
                </Field>
                <p id="list-to-hint" className="text-sm text-muted">
                  {t("validToHint")}
                </p>
              </div>
            </div>
            <div className="flex flex-col gap-1">
              <Field label={t("region")} htmlFor="list-region">
                <input
                  id="list-region"
                  name="region"
                  maxLength={60}
                  autoComplete="off"
                  aria-describedby="list-region-hint"
                  className={inputClass}
                />
              </Field>
              <p id="list-region-hint" className="text-sm text-muted">
                {t("regionHint")}
              </p>
            </div>
            <button type="submit" className={`${buttonClass("primary")} self-start`}>
              {t("add")}
            </button>
          </ActionForm>
        </Card>
      ) : null}
    </>
  );
}
