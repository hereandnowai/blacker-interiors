import { buttonClass, Field, inputClass } from "@designos/ui";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import { saveVendor } from "@/lib/vendor-actions";
import type { Vendor } from "@/lib/vendors";

const ERRORS = [
  "name",
  "email",
  "phone",
  "country",
  "taxNumber",
  "code",
  "name_taken",
  "code_taken",
  "generic",
] as const;

/**
 * The form a vendor is added and changed with (PRD M11): who they are, how to reach them, where they are (which
 * decides the tax on a purchase), and how they are paid. Only the name is needed.
 */
export async function VendorForm({ slug, vendor }: { slug: string; vendor?: Vendor }) {
  const t = await getTranslations("vendors");
  const messages: Record<string, string> = {};
  for (const key of ERRORS) messages[key] = t(`errors.${key}`);
  const text = (
    name: Exclude<keyof Vendor, "id" | "active" | "notes">,
    o: { max: number; required?: boolean; ltr?: boolean; type?: string; narrow?: boolean },
  ) => (
    <Field label={t(`fields.${name}`)} htmlFor={`vendor-${name}`}>
      <input
        id={`vendor-${name}`}
        name={name}
        type={o.type ?? "text"}
        maxLength={o.max}
        defaultValue={vendor?.[name] ?? ""}
        autoComplete="off"
        {...(o.required ? { required: true } : {})}
        {...(o.ltr ? { dir: "ltr" as const } : {})}
        className={o.narrow ? `${inputClass} w-40` : inputClass}
      />
    </Field>
  );
  return (
    <ActionForm
      // Starts afresh with what was saved; keeps what was typed when it was refused.
      key={JSON.stringify(vendor ?? {})}
      action={saveVendor}
      messages={messages}
      className="flex max-w-3xl flex-col gap-3"
    >
      <input type="hidden" name="slug" value={slug} />
      {vendor ? <input type="hidden" name="id" value={vendor.id} /> : null}
      {text("name", { max: 200, required: true })}
      {text("code", { max: 40, ltr: true, narrow: true })}
      {text("contactName", { max: 200 })}
      {text("phone", { max: 40, ltr: true, type: "tel" })}
      {text("email", { max: 320, ltr: true, type: "email" })}
      {text("address", { max: 500 })}
      {text("city", { max: 120 })}
      {text("region", { max: 120 })}
      {text("country", { max: 2, ltr: true, narrow: true })}
      {text("taxNumber", { max: 20, ltr: true })}
      {text("paymentTerms", { max: 500 })}
      <Field label={t("fields.notes")} htmlFor="vendor-notes">
        <textarea
          id="vendor-notes"
          name="notes"
          rows={3}
          maxLength={2000}
          defaultValue={vendor?.notes ?? ""}
          className={inputClass}
        />
      </Field>
      {vendor ? (
        <label className="flex min-h-11 items-center gap-2 text-ink">
          <input type="checkbox" name="active" defaultChecked={vendor.active} className="size-5" />
          {t("fields.active")}
        </label>
      ) : null}
      <div>
        <button type="submit" className={buttonClass("primary")}>
          {vendor ? t("save") : t("add")}
        </button>
      </div>
    </ActionForm>
  );
}
