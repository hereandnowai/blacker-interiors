import { formatMoney, INTL_TAG, type Locale } from "@designos/i18n";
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
import { forbidden, notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import { apiFetch, getMe } from "@/lib/api";
import { STOCK_ENTRIES, type ItemStock, type StockLocation } from "@/lib/stock";
import { moveStock, recordStock, setLowLevel } from "@/lib/stock-actions";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("stock"))("title") };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ERRORS = [
  "place",
  "quantity",
  "date",
  "project",
  "level",
  "same_place",
  "not_enough",
  "location_off",
  "moved_in_future",
  "no_location",
  "no_item",
  "no_project",
  "generic",
] as const;

/**
 * One item's stock (PRD M11): what is on hand and where, the level at which it is running low, and its ledger.
 * Whoever manages stock records here what was counted, what went out to a project and came back, a correction,
 * and a move between places. A movement is never changed: a mistake is put right by another one.
 */
export default async function StockItemPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ id?: string }>;
}) {
  const { slug } = await params;
  const id = (await searchParams).id ?? "";
  if (!UUID.test(id)) notFound();
  const base = `/t/${slug}/buying/stock`;
  const returnTo = `${base}/item?id=${id}`;
  const t = await getTranslations("stock");
  const tc = await getTranslations("catalog");
  const locale = (await getLocale()) as Locale;
  const me = await getMe(slug, returnTo);
  if (!me.permissions.includes("stock.read")) forbidden();
  const canManage = me.permissions.includes("stock.manage");
  const stock = await apiFetch<ItemStock>(`/stock/items/${id}`, { tenant: slug, returnTo });
  const places = canManage
    ? (
        await apiFetch<{ items: StockLocation[] }>("/stock/locations", { tenant: slug, returnTo })
      ).items.filter((p) => p.active)
    : [];
  // The projects a movement can be for: those the reader can see, the newest hundred.
  const projects =
    canManage && me.permissions.includes("projects.read")
      ? (
          await apiFetch<{ items: { id: string; name: string }[] }>("/projects?limit=100", {
            tenant: slug,
            returnTo,
          })
        ).items
      : [];
  const messages: Record<string, string> = {};
  for (const key of ERRORS) messages[key] = t(`errors.${key}`);
  const unit = tc.has(`units.${stock.itemUnit}`) ? tc(`units.${stock.itemUnit}`) : stock.itemUnit;
  // A number and its unit, in that order in every language here.
  const amount = (quantity: string): string => `${quantity} ${unit}`;
  const day = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium", timeZone: "UTC" });
  const date = (iso: string): string => day.format(new Date(`${iso}T00:00:00Z`));
  const placeName = (p: {
    kind?: string;
    locationKind?: string;
    name?: string;
    locationName?: string;
  }): string =>
    (p.kind ?? p.locationKind) === "site"
      ? t("siteOf", { name: p.name ?? p.locationName ?? "" })
      : (p.name ?? p.locationName ?? "");
  const hidden = (
    <>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="itemId" value={stock.catalogItemId} />
    </>
  );
  // Where something can go: every place that is switched on, and the site of a project that has none yet.
  const sited = new Set(places.map((p) => p.projectId).filter((p): p is string => p !== null));
  const destinations = [
    ...places.map((p) => ({ value: `l:${p.id}`, label: placeName(p) })),
    ...projects
      .filter((p) => !sited.has(p.id))
      .map((p) => ({ value: `p:${p.id}`, label: t("siteOf", { name: p.name }) })),
  ];
  const holding = stock.places.map((p) => ({
    value: `l:${p.locationId}`,
    label: `${placeName(p)} (${amount(p.quantity)})`,
  }));

  return (
    <>
      <Link
        href={base}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {t("back")}
      </Link>
      <PageHeader title={stock.itemName} description={tc(`categories.${stock.itemCategory}`)} />
      <div className="flex flex-col gap-6">
        <Card aria-labelledby="stock-now" className="max-w-3xl">
          <h2 id="stock-now" className="mb-2 text-lg font-bold text-ink">
            {t("onHand")}
          </h2>
          <p className="flex flex-wrap items-center gap-3 text-2xl font-bold text-ink">
            {amount(stock.quantity)}
            {stock.low ? <Badge tone="warn">{t("low")}</Badge> : null}
          </p>
          {stock.places.length === 0 ? (
            <p className="mt-2 text-muted">{t("nowhere")}</p>
          ) : (
            <ul className="mt-2 flex flex-col">
              {stock.places.map((p) => (
                <li
                  key={p.locationId}
                  className="flex justify-between gap-4 border-t border-line py-2 text-ink first:border-t-0"
                >
                  <span>{placeName(p)}</span>
                  <span>{amount(p.quantity)}</span>
                </li>
              ))}
            </ul>
          )}
          {stock.cost ? (
            <p className="mt-3 text-ink">
              {t("cost", {
                last: formatMoney(stock.cost.lastMinor, stock.cost.currency, locale),
                average: formatMoney(stock.cost.averageMinor, stock.cost.currency, locale),
                unit,
              })}
            </p>
          ) : null}
          <p className="mt-3 text-ink-soft">
            {stock.reorderLevel === null
              ? t("levelNone")
              : t("levelIs", { amount: amount(stock.reorderLevel) })}
          </p>
        </Card>

        {canManage ? (
          <Card aria-labelledby="stock-record" className="max-w-3xl">
            <h2 id="stock-record" className="mb-2 text-lg font-bold text-ink">
              {t("record.title")}
            </h2>
            {destinations.length === 0 ? (
              <p className="text-muted">{t("record.noPlace")}</p>
            ) : (
              <ActionForm
                // Starts afresh once a movement is written; keeps what was typed when it was refused.
                key={`record-${String(stock.movements.length)}-${stock.quantity}`}
                action={recordStock}
                messages={messages}
                className="flex flex-col gap-3"
              >
                {hidden}
                <div className="flex flex-wrap gap-3">
                  <Field label={t("record.what")} htmlFor="stock-entry">
                    <select id="stock-entry" name="entry" defaultValue="opening" className={inputClass}>
                      {STOCK_ENTRIES.map((entry) => (
                        <option key={entry} value={entry}>
                          {t(`entries.${entry}`)}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label={t("record.place")} htmlFor="stock-entry-place">
                    <select id="stock-entry-place" name="place" required className={inputClass}>
                      {destinations.map((d) => (
                        <option key={d.value} value={d.value}>
                          {d.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
                <div className="flex flex-wrap gap-3">
                  <Field label={t("record.quantity", { unit })} htmlFor="stock-entry-quantity">
                    <input
                      id="stock-entry-quantity"
                      name="quantity"
                      inputMode="decimal"
                      required
                      maxLength={13}
                      autoComplete="off"
                      dir="ltr"
                      className={`${inputClass} w-36`}
                    />
                  </Field>
                  <Field label={t("record.on")} htmlFor="stock-entry-on">
                    <input
                      id="stock-entry-on"
                      name="movedOn"
                      type="date"
                      required
                      max={stock.today}
                      defaultValue={stock.today}
                      className={inputClass}
                    />
                  </Field>
                  <Field label={t("record.project")} htmlFor="stock-entry-project">
                    <select id="stock-entry-project" name="projectId" defaultValue="" className={inputClass}>
                      <option value="">{t("record.noProject")}</option>
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
                <Field label={t("record.note")} htmlFor="stock-entry-note">
                  <input
                    id="stock-entry-note"
                    name="note"
                    maxLength={500}
                    autoComplete="off"
                    className={inputClass}
                  />
                </Field>
                <div>
                  <button type="submit" className={buttonClass("primary")}>
                    {t("record.save")}
                  </button>
                </div>
              </ActionForm>
            )}
          </Card>
        ) : null}

        {canManage && holding.length > 0 ? (
          <Card aria-labelledby="stock-move" className="max-w-3xl">
            <h2 id="stock-move" className="mb-2 text-lg font-bold text-ink">
              {t("move.title")}
            </h2>
            <ActionForm
              key={`move-${String(stock.movements.length)}`}
              action={moveStock}
              messages={messages}
              className="flex flex-col gap-3"
            >
              {hidden}
              <div className="flex flex-wrap gap-3">
                <Field label={t("move.from")} htmlFor="stock-move-from">
                  <select id="stock-move-from" name="from" required className={inputClass}>
                    {holding.map((h) => (
                      <option key={h.value} value={h.value}>
                        {h.label}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label={t("move.to")} htmlFor="stock-move-to">
                  <select id="stock-move-to" name="to" required defaultValue="" className={inputClass}>
                    <option value="" disabled>
                      {t("move.choose")}
                    </option>
                    {destinations.map((d) => (
                      <option key={d.value} value={d.value}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label={t("record.quantity", { unit })} htmlFor="stock-move-quantity">
                  <input
                    id="stock-move-quantity"
                    name="quantity"
                    inputMode="decimal"
                    required
                    maxLength={13}
                    autoComplete="off"
                    dir="ltr"
                    className={`${inputClass} w-36`}
                  />
                </Field>
              </div>
              <Field label={t("record.note")} htmlFor="stock-move-note">
                <input
                  id="stock-move-note"
                  name="note"
                  maxLength={500}
                  autoComplete="off"
                  className={inputClass}
                />
              </Field>
              <div>
                <button type="submit" className={buttonClass("secondary")}>
                  {t("move.save")}
                </button>
              </div>
            </ActionForm>
          </Card>
        ) : null}

        {canManage ? (
          <Card aria-labelledby="stock-level" className="max-w-3xl">
            <h2 id="stock-level" className="mb-2 text-lg font-bold text-ink">
              {t("levelTitle")}
            </h2>
            <ActionForm
              key={`level-${stock.reorderLevel ?? ""}`}
              action={setLowLevel}
              messages={messages}
              className="flex flex-col gap-3"
            >
              {hidden}
              <div className="flex flex-wrap items-end gap-3">
                <Field label={t("levelField", { unit })} htmlFor="stock-level-value">
                  <input
                    id="stock-level-value"
                    name="level"
                    inputMode="decimal"
                    maxLength={13}
                    defaultValue={stock.reorderLevel ?? ""}
                    autoComplete="off"
                    dir="ltr"
                    className={`${inputClass} w-36`}
                  />
                </Field>
                <button type="submit" className={buttonClass("secondary")}>
                  {t("levelSave")}
                </button>
              </div>
              <p className="text-sm text-ink-soft">{t("levelHint")}</p>
            </ActionForm>
          </Card>
        ) : null}

        <section aria-labelledby="stock-ledger" className="max-w-5xl">
          <h2 id="stock-ledger" className="mb-2 text-lg font-bold text-ink">
            {t("ledger.title")}
          </h2>
          {stock.movements.length === 0 ? (
            <p className="text-muted">{t("ledger.none")}</p>
          ) : (
            <Table caption={t("ledger.title")}>
              <thead>
                <tr>
                  <Th>{t("ledger.day")}</Th>
                  <Th>{t("ledger.what")}</Th>
                  <Th>{t("ledger.quantity")}</Th>
                  <Th>{t("ledger.place")}</Th>
                  <Th>{t("ledger.by")}</Th>
                </tr>
              </thead>
              <tbody>
                {stock.movements.map((m) => (
                  <tr key={m.id}>
                    <Td>{date(m.movedOn)}</Td>
                    <Td>
                      {t(`kinds.${m.kind}`)}
                      {m.projectName ? (
                        <span className="block text-sm text-muted">{m.projectName}</span>
                      ) : null}
                      {m.note ? <span className="block text-sm text-muted">{m.note}</span> : null}
                    </Td>
                    <Td>
                      <bdi
                        dir="ltr"
                        className={m.quantity.startsWith("-") ? "text-ink" : "font-semibold text-ink"}
                      >
                        {m.quantity.startsWith("-") ? m.quantity : `+${m.quantity}`}
                      </bdi>
                    </Td>
                    <Td>{m.locationName}</Td>
                    <Td>{m.createdBy ?? ""}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </section>
      </div>
    </>
  );
}
