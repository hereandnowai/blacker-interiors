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
import { ProductionForm } from "@/components/production-form";
import { apiFetch, getMe } from "@/lib/api";
import type { CatalogItem } from "@/lib/catalog";
import {
  advanceProduction,
  cancelProduction,
  importCutList,
  moveMaterial,
  removeProduction,
  saveCutList,
  sendProductionBack,
} from "@/lib/production-actions";
import {
  CUT_LIST_SPARE_PARTS,
  PRODUCTION_STAGE_TONE,
  PRODUCTION_WORK_STAGES,
  type CutListPart,
  type ProductionOptions,
  type ProductionOrder,
} from "@/lib/production";
import type { StockLocation } from "@/lib/stock";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("production"))("title") };
}

const ERRORS = [
  "reason",
  "size",
  "pieces",
  "material",
  "item",
  "place",
  "quantity",
  "not_enough",
  "location_off",
  "no_location",
  "no_item",
  "production_wrong_state",
  "production_in_use",
  "production_closed",
  "generic",
] as const;
const CSV_PROBLEMS = [
  "empty",
  "too_large",
  "unreadable",
  "too_many",
  "columns",
  "part",
  "length",
  "width",
  "thickness",
  "quantity",
  "material",
  "band",
  "refused",
] as const;
/** What a firm keeps in stock and cuts or fits: offered first when materials are issued. */
const MATERIALS = ["material", "finish", "hardware", "accessory"];

/**
 * One production order (PRD M12): what is made, the stage it is at, its cut list, and the materials that went
 * to it. It moves on one stage at a time; when it is dispatched, those who bill are told about the payment it
 * names. The cut list's totals come from the API, which has them from the engine; nothing is added up here.
 */
export default async function ProductionOrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; id: string }>;
  searchParams: Promise<{ csv?: string; line?: string; cut?: string }>;
}) {
  const { slug, id } = await params;
  const asked = await searchParams;
  const base = `/t/${slug}/production`;
  const returnTo = `${base}/${id}`;
  const t = await getTranslations("production");
  const tc = await getTranslations("catalog");
  const locale = (await getLocale()) as Locale;
  const me = await getMe(slug, returnTo);
  if (!me.permissions.includes("production.read")) forbidden();
  const order = await apiFetch<ProductionOrder>(`/production-orders/${encodeURIComponent(id)}`, {
    tenant: slug,
    returnTo,
  });
  const can = (step: ProductionOrder["actions"][number]): boolean => order.actions.includes(step);
  const options = can("edit")
    ? await apiFetch<ProductionOptions>(`/production-orders/options?projectId=${order.project.id}`, {
        tenant: slug,
        returnTo,
      })
    : null;
  const issuing = can("issue") && me.permissions.includes("catalog.read");
  const [stockItems, places] = issuing
    ? await Promise.all([
        apiFetch<{ items: CatalogItem[] }>("/catalog/items?show=active&limit=500", {
          tenant: slug,
          returnTo,
        }),
        apiFetch<{ items: StockLocation[] }>("/stock/locations", { tenant: slug, returnTo }),
      ])
    : [{ items: [] }, { items: [] }];
  const materials = stockItems.items
    .filter((item) => MATERIALS.includes(item.category))
    .sort((a, b) => a.name.localeCompare(b.name, INTL_TAG[locale]));
  const stores = places.items.filter((p) => p.active && p.kind === "store");
  const messages: Record<string, string> = {};
  for (const key of ERRORS) messages[key] = t(`errors.${key}`);
  const unit = (key: string): string => (tc.has(`units.${key}`) ? tc(`units.${key}`) : key);
  const day = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium", timeZone: "UTC" });
  const date = (iso: string | null): string => (iso ? day.format(new Date(`${iso}T00:00:00Z`)) : "");
  const when = new Intl.DateTimeFormat(INTL_TAG[locale], {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: order.timezone,
  });
  const at = (iso: string): string => when.format(new Date(iso));
  const hidden = (
    <>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="id" value={order.id} />
    </>
  );
  const reached = (PRODUCTION_WORK_STAGES as readonly string[]).indexOf(order.stage);
  // Where it stands among the stages: all behind it once it has gone out, none while it is planned.
  const position = order.stage === "dispatched" ? PRODUCTION_WORK_STAGES.length : reached;
  const csvProblem = CSV_PROBLEMS.find((p) => p === asked.csv);
  const csvLine = /^\d{1,5}$/.test(asked.line ?? "") ? Number(asked.line) : null;
  const parts = order.cutList.parts;
  const spare: Omit<CutListPart, "quantity"> & { quantity: number | "" } = {
    part: "",
    lengthMm: "",
    widthMm: "",
    thicknessMm: "",
    quantity: "",
    // The next part is usually cut from the same board as the last one.
    material: parts[parts.length - 1]?.material ?? "",
    bandLong: 0,
    bandShort: 0,
  };
  const rows = [...parts, ...Array.from({ length: CUT_LIST_SPARE_PARTS }, () => spare)];
  const facts: [string, string][] = [
    [t("fields.project"), order.project.name],
    ...(order.client ? ([[t("client"), order.client]] as [string, string][]) : []),
    ...(order.dueOn ? ([[t("fields.dueOn"), date(order.dueOn)]] as [string, string][]) : []),
    ...(order.notes ? ([[t("fields.notes"), order.notes]] as [string, string][]) : []),
  ];
  const steps = can("advance") || can("back") || can("cancel") || can("delete");

  return (
    <>
      <Link
        href={base}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {t("back")}
      </Link>
      <PageHeader title={order.number} description={order.title} />
      <p className="mb-4">
        <Badge tone={PRODUCTION_STAGE_TONE[order.stage]}>{t(`stages.${order.stage}`)}</Badge>
      </p>
      {order.stage === "cancelled" && order.cancelReason ? (
        <p role="note" className="mb-6 max-w-3xl rounded-lg border border-bad bg-bad-tint p-3 text-ink">
          {t("cancelledBecause", { reason: order.cancelReason })}
        </p>
      ) : null}
      <div className="flex flex-col gap-6">
        {order.stage === "cancelled" ? null : (
          <section aria-labelledby="production-stages" className="max-w-4xl">
            <h2 id="production-stages" className="mb-2 text-lg font-bold text-ink">
              {t("stagesTitle")}
            </h2>
            <ol className="flex flex-wrap gap-2">
              {PRODUCTION_WORK_STAGES.map((stage, i) => (
                <li
                  key={stage}
                  aria-current={i === position ? "step" : undefined}
                  className={`flex min-h-11 items-center gap-2 rounded-lg border px-3 ${
                    i === position
                      ? "border-accent bg-tint font-bold text-ink"
                      : i < position
                        ? "border-line bg-surface text-ink"
                        : "border-line bg-surface text-ink-soft"
                  }`}
                >
                  <span>{t(`stages.${stage}`)}</span>
                  {i < position ? <Badge tone="good">{t("stageDone")}</Badge> : null}
                  {i === position ? <Badge tone="warn">{t("stageNow")}</Badge> : null}
                </li>
              ))}
            </ol>
          </section>
        )}

        {steps ? (
          <Card aria-labelledby="production-steps" className="flex max-w-3xl flex-col gap-3">
            <h2 id="production-steps" className="text-lg font-bold text-ink">
              {t("steps.title")}
            </h2>
            {can("advance") && order.next ? (
              <ActionForm action={advanceProduction} messages={messages} className="flex flex-col gap-2">
                {hidden}
                {order.next === "dispatched" && order.payment ? (
                  <p className="text-ink-soft">{t("steps.dispatchHint", { line: order.payment.label })}</p>
                ) : null}
                <div>
                  <button type="submit" className={buttonClass("primary")}>
                    {order.next === "dispatched"
                      ? t("steps.dispatch")
                      : t("steps.advance", { stage: t(`stages.${order.next}`) })}
                  </button>
                </div>
              </ActionForm>
            ) : null}
            {can("back") && order.previous ? (
              <details>
                <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
                  {t("steps.back", { stage: t(`stages.${order.previous}`) })}
                </summary>
                <ActionForm
                  action={sendProductionBack}
                  messages={messages}
                  className="mt-3 flex flex-col gap-3"
                >
                  {hidden}
                  <Field label={t("steps.backReason")} htmlFor="production-back-reason">
                    <input
                      id="production-back-reason"
                      name="reason"
                      required
                      maxLength={1000}
                      autoComplete="off"
                      className={inputClass}
                    />
                  </Field>
                  <div>
                    <button type="submit" className={buttonClass("secondary")}>
                      {t("steps.backYes")}
                    </button>
                  </div>
                </ActionForm>
              </details>
            ) : null}
            {can("cancel") ? (
              <details>
                <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
                  {t("steps.cancel")}
                </summary>
                <ActionForm
                  action={cancelProduction}
                  messages={messages}
                  className="mt-3 flex flex-col gap-3"
                >
                  {hidden}
                  <p className="text-ink-soft">{t("steps.cancelIntro")}</p>
                  <Field label={t("steps.cancelReason")} htmlFor="production-cancel-reason">
                    <input
                      id="production-cancel-reason"
                      name="reason"
                      required
                      maxLength={1000}
                      autoComplete="off"
                      className={inputClass}
                    />
                  </Field>
                  <div>
                    <button type="submit" className={buttonClass("secondary")}>
                      {t("steps.cancelYes")}
                    </button>
                  </div>
                </ActionForm>
              </details>
            ) : null}
            {can("delete") ? (
              <details>
                <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
                  {t("steps.delete")}
                </summary>
                <p className="mt-3 text-ink-soft">{t("steps.deleteIntro")}</p>
                <form action={removeProduction} className="mt-3">
                  {hidden}
                  <button type="submit" className={buttonClass("secondary")}>
                    {t("steps.deleteYes")}
                  </button>
                </form>
              </details>
            ) : null}
          </Card>
        ) : null}

        <Card aria-labelledby="production-facts" className="max-w-3xl">
          <h2 id="production-facts" className="mb-2 text-lg font-bold text-ink">
            {t("details")}
          </h2>
          <dl className="flex flex-col gap-1">
            {facts.map(([label, value]) => (
              <div key={label} className="flex flex-wrap gap-x-4 text-ink">
                <dt className="w-44 text-ink-soft">{label}</dt>
                <dd className="min-w-0 flex-1 whitespace-pre-line">{value}</dd>
              </div>
            ))}
            <div className="flex flex-wrap gap-x-4 text-ink">
              <dt className="w-44 text-ink-soft">{t("fields.payment")}</dt>
              <dd className="min-w-0 flex-1">
                {order.payment ? (
                  me.permissions.includes("contracts.read") ? (
                    <Link
                      href={`/t/${slug}/contracts/${order.payment.contractId}`}
                      className={`rounded underline underline-offset-4 ${focusRing}`}
                    >
                      <bdi dir="ltr">{order.payment.contractNumber}</bdi>: {order.payment.label}
                    </Link>
                  ) : (
                    <>
                      <bdi dir="ltr">{order.payment.contractNumber}</bdi>: {order.payment.label}
                    </>
                  )
                ) : (
                  t("fields.noPayment")
                )}
              </dd>
            </div>
          </dl>
          {me.permissions.includes("projects.read") ? (
            <p className="mt-2">
              <Link
                href={`/t/${slug}/projects/${order.project.id}`}
                className={`rounded text-sm text-ink-soft underline underline-offset-4 ${focusRing}`}
              >
                {t("openProject")}
              </Link>
            </p>
          ) : null}
        </Card>

        <section aria-labelledby="production-items" className="max-w-3xl">
          <h2 id="production-items" className="mb-2 text-lg font-bold text-ink">
            {t("fields.items")}
          </h2>
          <Table caption={t("fields.items")}>
            <thead>
              <tr>
                <Th>{t("item")}</Th>
                <Th>{t("quantity")}</Th>
              </tr>
            </thead>
            <tbody>
              {order.items.map((item) => (
                <tr key={item.id}>
                  <Td>
                    <span className="font-semibold text-ink">{item.description}</span>
                  </Td>
                  <Td>
                    {item.quantity} {unit(item.unit)}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </section>

        {options ? (
          <details className="max-w-4xl rounded-xl border border-line bg-surface p-5">
            <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
              {t("change")}
            </summary>
            <div className="mt-4">
              <ProductionForm slug={slug} projectId={order.project.id} order={order} options={options} />
            </div>
          </details>
        ) : null}

        <section id="cut-list" aria-labelledby="production-cut-list" className="flex flex-col gap-3">
          <h2 id="production-cut-list" className="text-lg font-bold text-ink">
            {t("cut.title")}
          </h2>
          {asked.cut === "saved" ? (
            <p role="status" className="max-w-3xl rounded-lg bg-good-tint p-3 font-semibold text-good">
              {t("cut.saved")}
            </p>
          ) : null}
          {csvProblem ? (
            <p role="alert" className="max-w-3xl rounded-lg bg-bad-tint p-3 text-sm font-semibold text-bad">
              {csvLine === null
                ? t(`cut.csv.${csvProblem}`)
                : `${t("cut.csv.row", { line: csvLine })} ${t(`cut.csv.${csvProblem}`)}`}
            </p>
          ) : null}
          {parts.length === 0 ? (
            <p className="max-w-3xl text-muted">{t("cut.none")}</p>
          ) : (
            <>
              <Table caption={t("cut.totals")}>
                <thead>
                  <tr>
                    <Th>{t("cut.board")}</Th>
                    <Th>{t("cut.pieces")}</Th>
                    <Th>{t("cut.area")}</Th>
                    <Th>{t("cut.band")}</Th>
                  </tr>
                </thead>
                <tbody>
                  {order.cutList.totals.boards.map((board) => (
                    <tr key={`${board.material}|${board.thicknessMm}`}>
                      <Td>
                        <span className="font-semibold text-ink">{board.material}</span>
                        <span className="block text-sm text-muted">
                          {t("cut.thick", { mm: board.thicknessMm })}
                        </span>
                      </Td>
                      <Td>
                        <bdi dir="ltr">{board.pieces}</bdi>
                      </Td>
                      <Td>
                        <bdi dir="ltr">{board.areaSqM}</bdi>
                      </Td>
                      <Td>
                        <bdi dir="ltr">{board.bandM}</bdi>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              <p className="max-w-3xl text-sm text-ink-soft">{t("cut.totalsNote")}</p>
              <Table caption={t("cut.title")}>
                <thead>
                  <tr>
                    <Th>{t("cut.part")}</Th>
                    <Th>{t("cut.size")}</Th>
                    <Th>{t("cut.pieces")}</Th>
                    <Th>{t("cut.material")}</Th>
                    <Th>{t("cut.banded")}</Th>
                  </tr>
                </thead>
                <tbody>
                  {parts.map((part, i) => (
                    <tr key={part.id ?? i}>
                      <Td>
                        <span className="font-semibold text-ink">{part.part}</span>
                      </Td>
                      <Td>
                        <bdi dir="ltr">
                          {part.lengthMm} × {part.widthMm} × {part.thicknessMm}
                        </bdi>
                      </Td>
                      <Td>
                        <bdi dir="ltr">{part.quantity}</bdi>
                      </Td>
                      <Td>{part.material}</Td>
                      <Td>{t("cut.edges", { long: part.bandLong, short: part.bandShort })}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              <p>
                <a
                  href={`${base}/${order.id}/cut-list.csv`}
                  className={`rounded font-semibold text-ink underline underline-offset-4 ${focusRing}`}
                >
                  {t("cut.download")}
                </a>
              </p>
            </>
          )}
          {can("cut_list") ? (
            <>
              <details className="max-w-3xl rounded-xl border border-line bg-surface p-5">
                <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
                  {t("cut.importTitle")}
                </summary>
                <form action={importCutList} className="mt-3 flex flex-col gap-3">
                  {hidden}
                  <p className="text-ink-soft">{t("cut.importIntro")}</p>
                  <Field label={t("cut.file")} htmlFor="cut-list-file">
                    <input
                      id="cut-list-file"
                      name="file"
                      type="file"
                      required
                      accept=".csv,text/csv"
                      className={`${inputClass} py-2`}
                    />
                  </Field>
                  <div>
                    <button type="submit" className={buttonClass("secondary")}>
                      {t("cut.importYes")}
                    </button>
                  </div>
                </form>
              </details>
              <details className="rounded-xl border border-line bg-surface p-5">
                <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
                  {t(parts.length === 0 ? "cut.typeTitle" : "cut.changeTitle")}
                </summary>
                <ActionForm
                  // Starts afresh with what was saved; keeps what was typed when it was refused.
                  key={JSON.stringify(parts)}
                  action={saveCutList}
                  messages={messages}
                  className="mt-3 flex flex-col gap-2"
                >
                  {hidden}
                  <p className="text-sm text-ink-soft">{t("cut.typeIntro")}</p>
                  {rows.map((row, i) => (
                    <div
                      key={i}
                      className="flex flex-wrap items-center gap-2 border-t border-line pt-2 first:border-t-0"
                    >
                      <input
                        name="part"
                        maxLength={120}
                        defaultValue={row.part}
                        autoComplete="off"
                        aria-label={t("cut.fields.part", { n: i + 1 })}
                        placeholder={t("cut.part")}
                        className={`${inputClass} min-w-40 flex-1`}
                      />
                      {(["lengthMm", "widthMm", "thicknessMm"] as const).map((field) => (
                        <input
                          key={field}
                          name={field}
                          inputMode="decimal"
                          maxLength={11}
                          defaultValue={row[field]}
                          autoComplete="off"
                          dir="ltr"
                          aria-label={t(`cut.fields.${field}`, { n: i + 1 })}
                          placeholder={t(`cut.hints.${field}`)}
                          className={`${inputClass} w-28`}
                        />
                      ))}
                      <input
                        name="quantity"
                        inputMode="numeric"
                        maxLength={6}
                        defaultValue={row.quantity === "" ? "" : String(row.quantity)}
                        autoComplete="off"
                        dir="ltr"
                        aria-label={t("cut.fields.quantity", { n: i + 1 })}
                        placeholder={t("cut.pieces")}
                        className={`${inputClass} w-24`}
                      />
                      <input
                        name="material"
                        maxLength={120}
                        defaultValue={row.material}
                        autoComplete="off"
                        aria-label={t("cut.fields.material", { n: i + 1 })}
                        placeholder={t("cut.material")}
                        className={`${inputClass} w-44`}
                      />
                      {(["bandLong", "bandShort"] as const).map((field) => (
                        <select
                          key={field}
                          name={field}
                          defaultValue={String(row[field])}
                          aria-label={t(`cut.fields.${field}`, { n: i + 1 })}
                          className={`${inputClass} w-40`}
                        >
                          {[0, 1, 2].map((n) => (
                            <option key={n} value={n}>
                              {t(`cut.options.${field}`, { n })}
                            </option>
                          ))}
                        </select>
                      ))}
                    </div>
                  ))}
                  <div className="mt-2">
                    <button type="submit" className={buttonClass("secondary")}>
                      {t("cut.save")}
                    </button>
                  </div>
                </ActionForm>
              </details>
            </>
          ) : null}
        </section>

        <section
          id="materials"
          aria-labelledby="production-materials"
          className="flex max-w-3xl flex-col gap-3"
        >
          <h2 id="production-materials" className="text-lg font-bold text-ink">
            {t("materials.title")}
          </h2>
          {order.materials.length === 0 ? (
            <p className="text-muted">{t("materials.none")}</p>
          ) : (
            <Table caption={t("materials.title")}>
              <thead>
                <tr>
                  <Th>{t("materials.material")}</Th>
                  <Th>{t("materials.issued")}</Th>
                </tr>
              </thead>
              <tbody>
                {order.materials.map((m) => (
                  <tr key={m.catalogItemId}>
                    <Td>
                      <span className="font-semibold text-ink">{m.name}</span>
                    </Td>
                    <Td>
                      {m.quantity} {unit(m.unit)}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
          {issuing && materials.length > 0 && stores.length > 0 ? (
            <details className="rounded-xl border border-line bg-surface p-5">
              <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
                {t("materials.moveTitle")}
              </summary>
              <ActionForm
                key={JSON.stringify(order.materials)}
                action={moveMaterial}
                messages={messages}
                className="mt-3 flex flex-col gap-3"
              >
                {hidden}
                <p className="text-sm text-ink-soft">{t("materials.moveIntro")}</p>
                <div className="flex flex-wrap gap-3">
                  <Field label={t("materials.kind")} htmlFor="material-kind">
                    <select id="material-kind" name="kind" defaultValue="issue" className={inputClass}>
                      <option value="issue">{t("materials.issue")}</option>
                      <option value="return">{t("materials.return")}</option>
                    </select>
                  </Field>
                  <Field label={t("materials.material")} htmlFor="material-item">
                    <select
                      id="material-item"
                      name="catalogItemId"
                      required
                      defaultValue=""
                      className={`${inputClass} max-w-xs`}
                    >
                      <option value="" disabled>
                        {t("materials.choose")}
                      </option>
                      {materials.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name} ({unit(item.unit)})
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label={t("materials.place")} htmlFor="material-place">
                    <select
                      id="material-place"
                      name="locationId"
                      required
                      defaultValue={stores.length === 1 ? (stores[0]?.id ?? "") : ""}
                      className={inputClass}
                    >
                      <option value="" disabled>
                        {t("materials.choosePlace")}
                      </option>
                      {stores.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label={t("materials.quantity")} htmlFor="material-quantity">
                    <input
                      id="material-quantity"
                      name="quantity"
                      required
                      inputMode="decimal"
                      maxLength={13}
                      autoComplete="off"
                      dir="ltr"
                      className={`${inputClass} w-32`}
                    />
                  </Field>
                </div>
                <div>
                  <button type="submit" className={buttonClass("secondary")}>
                    {t("materials.save")}
                  </button>
                </div>
              </ActionForm>
            </details>
          ) : null}
        </section>

        <Card aria-labelledby="production-history" className="max-w-3xl">
          <h2 id="production-history" className="mb-2 text-lg font-bold text-ink">
            {t("history.title")}
          </h2>
          {order.history.length === 0 ? (
            <p className="text-muted">{t("history.none")}</p>
          ) : (
            <ul className="flex flex-col gap-1 text-ink">
              {order.history.map((event, i) => (
                <li key={i}>
                  {t("history.moved", {
                    from: t(`stages.${event.from}`),
                    to: t(`stages.${event.to}`),
                    name: event.by ?? t("history.someone"),
                    when: at(event.at),
                  })}
                  {event.note ? <span className="block text-sm text-muted">{event.note}</span> : null}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
