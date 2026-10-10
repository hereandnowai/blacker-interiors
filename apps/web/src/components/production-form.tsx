import { buttonClass, Field, inputClass } from "@designos/ui";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import { QUANTITY_UNITS } from "@/lib/catalog";
import { saveProductionOrder } from "@/lib/production-actions";
import { PRODUCTION_SPARE_ITEMS, type ProductionOptions, type ProductionOrder } from "@/lib/production";

const ERRORS = [
  "title",
  "date",
  "quantity",
  "items_none",
  "no_such_project",
  "no_such_contract",
  "no_such_payment_line",
  "contract_not_signed",
  "production_wrong_state",
  "generic",
] as const;

/**
 * The form a production order is written with (PRD M12): what is made for the project, by when, and which
 * payment of the contract falls due when it is dispatched. The second line of the schedule is offered first, as
 * that is where "on dispatch" usually stands (P5-Q9).
 */
export async function ProductionForm({
  slug,
  projectId,
  order,
  options,
}: {
  slug: string;
  projectId: string;
  /** Present when an order is changed. */
  order?: ProductionOrder;
  options: ProductionOptions;
}) {
  const t = await getTranslations("production");
  const tc = await getTranslations("catalog");
  const messages: Record<string, string> = {};
  for (const key of ERRORS) messages[key] = t(`errors.${key}`);
  const unit = (key: string): string => (tc.has(`units.${key}`) ? tc(`units.${key}`) : key);
  const rows = [
    ...(order?.items ?? []).map((item) => ({
      description: item.description,
      quantity: item.quantity,
      unit: item.unit,
    })),
    ...Array.from({ length: PRODUCTION_SPARE_ITEMS }, () => ({ description: "", quantity: "", unit: "no" })),
  ];
  const lines = options.contracts.flatMap((contract) =>
    contract.lines.map((line) => ({
      value: `${contract.id}:${String(line.index)}`,
      contract: contract.number,
      label: line.label,
    })),
  );
  const first = options.contracts[0];
  const usual = first?.lines[1] ? `${first.id}:1` : "";
  const chosen = order
    ? order.payment
      ? `${order.payment.contractId}:${String(order.payment.line)}`
      : ""
    : usual;
  const key = order?.id ?? "new";
  return (
    <ActionForm
      // Starts afresh with what was saved; keeps what was typed when it was refused.
      key={JSON.stringify([order?.items ?? [], order?.title ?? "", chosen])}
      action={saveProductionOrder}
      messages={messages}
      className="flex max-w-4xl flex-col gap-4"
    >
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="projectId" value={projectId} />
      {order ? <input type="hidden" name="id" value={order.id} /> : null}
      <div className="flex flex-wrap gap-3">
        <Field label={t("fields.title")} htmlFor={`production-${key}-title`}>
          <input
            id={`production-${key}-title`}
            name="title"
            required
            maxLength={200}
            defaultValue={order?.title ?? ""}
            autoComplete="off"
            className={`${inputClass} w-80 max-w-full`}
          />
        </Field>
        <Field label={t("fields.dueOn")} htmlFor={`production-${key}-due`}>
          <input
            id={`production-${key}-due`}
            name="dueOn"
            type="date"
            defaultValue={order?.dueOn ?? ""}
            className={inputClass}
          />
        </Field>
      </div>
      <Field label={t("fields.payment")} htmlFor={`production-${key}-payment`}>
        <select
          id={`production-${key}-payment`}
          name="payment"
          defaultValue={lines.some((line) => line.value === chosen) ? chosen : ""}
          className={`${inputClass} max-w-xl`}
        >
          <option value="">{t("fields.noPayment")}</option>
          {lines.map((line) => (
            <option key={line.value} value={line.value}>
              {line.contract}: {line.label}
            </option>
          ))}
        </select>
      </Field>
      <p className="-mt-2 max-w-xl text-sm text-ink-soft">
        {t(lines.length > 0 ? "fields.paymentNote" : "fields.paymentNone")}
      </p>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 font-semibold text-ink">{t("fields.items")}</legend>
        <p className="text-sm text-ink-soft">{t("fields.itemsNote")}</p>
        {rows.map((row, i) => (
          <div
            key={i}
            className="flex flex-wrap items-center gap-2 border-t border-line pt-2 first:border-t-0"
          >
            <input
              name="description"
              maxLength={200}
              defaultValue={row.description}
              autoComplete="off"
              aria-label={t("fields.item", { n: i + 1 })}
              placeholder={t("fields.itemHint")}
              className={`${inputClass} min-w-48 flex-1`}
            />
            <input
              name="quantity"
              inputMode="decimal"
              maxLength={13}
              defaultValue={row.quantity}
              autoComplete="off"
              dir="ltr"
              aria-label={t("fields.quantity", { n: i + 1 })}
              placeholder={t("fields.quantityHint")}
              className={`${inputClass} w-28`}
            />
            <select
              name="unit"
              defaultValue={row.unit}
              aria-label={t("fields.unit", { n: i + 1 })}
              className={`${inputClass} w-36`}
            >
              {QUANTITY_UNITS.map((u) => (
                <option key={u} value={u}>
                  {unit(u)}
                </option>
              ))}
            </select>
          </div>
        ))}
      </fieldset>
      <Field label={t("fields.notes")} htmlFor={`production-${key}-notes`}>
        <textarea
          id={`production-${key}-notes`}
          name="notes"
          rows={3}
          maxLength={2000}
          defaultValue={order?.notes ?? ""}
          className={inputClass}
        />
      </Field>
      <div>
        <button type="submit" className={buttonClass("primary")}>
          {order ? t("save") : t("create")}
        </button>
      </div>
    </ActionForm>
  );
}
