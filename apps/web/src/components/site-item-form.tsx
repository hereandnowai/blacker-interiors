import { buttonClass, Field, inputClass } from "@designos/ui";
import { randomUUID } from "node:crypto";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import { raiseSiteItem, saveSiteItem } from "@/lib/site-item-actions";
import { SITE_ITEM_PRIORITIES, type SiteItemKind, type SiteItemSummary } from "@/lib/site-items";

export const SITE_ITEM_ERRORS = [
  "title",
  "date",
  "reason",
  "id_taken",
  "site_item_wrong_state",
  "generic",
] as const;

/**
 * The form a snag or an issue is raised or changed with: what is wrong, where, how pressing it is, who is to
 * deal with it and by when. A new one carries an id made when the form was drawn, so that a form sent twice
 * raises one.
 */
export async function SiteItemForm({
  slug,
  projectId,
  kind,
  item,
}: {
  slug: string;
  projectId: string;
  kind: SiteItemKind;
  /** Present when one is changed. */
  item?: SiteItemSummary;
}) {
  const t = await getTranslations("siteItems");
  const messages: Record<string, string> = {};
  for (const key of SITE_ITEM_ERRORS) messages[key] = t(`errors.${key}`);
  const key = item?.id ?? `new-${kind}`;
  return (
    <ActionForm
      // Starts afresh with what was saved; keeps what was typed when it was refused.
      key={JSON.stringify([
        item?.title,
        item?.details,
        item?.location,
        item?.priority,
        item?.assignedTo,
        item?.dueOn,
      ])}
      action={item ? saveSiteItem : raiseSiteItem}
      messages={messages}
      className="flex flex-col gap-3"
    >
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="projectId" value={projectId} />
      {item ? (
        <input type="hidden" name="itemId" value={item.id} />
      ) : (
        <>
          <input type="hidden" name="kind" value={kind} />
          <input type="hidden" name="newId" value={randomUUID()} />
        </>
      )}
      <Field label={t(`fields.title.${kind}`)} htmlFor={`item-${key}-title`}>
        <input
          id={`item-${key}-title`}
          name="title"
          required
          maxLength={200}
          defaultValue={item?.title ?? ""}
          autoComplete="off"
          className={inputClass}
        />
      </Field>
      <Field label={t("fields.details")} htmlFor={`item-${key}-details`}>
        <textarea
          id={`item-${key}-details`}
          name="details"
          rows={2}
          maxLength={2000}
          defaultValue={item?.details ?? ""}
          className={inputClass}
        />
      </Field>
      <div className="flex flex-wrap gap-3">
        <Field label={t("fields.location")} htmlFor={`item-${key}-location`}>
          <input
            id={`item-${key}-location`}
            name="location"
            maxLength={120}
            defaultValue={item?.location ?? ""}
            autoComplete="off"
            className={inputClass}
          />
        </Field>
        <Field label={t("fields.priority")} htmlFor={`item-${key}-priority`}>
          <select
            id={`item-${key}-priority`}
            name="priority"
            defaultValue={item?.priority ?? "normal"}
            className={inputClass}
          >
            {SITE_ITEM_PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {t(`priorities.${p}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("fields.assignedTo")} htmlFor={`item-${key}-assigned`}>
          <input
            id={`item-${key}-assigned`}
            name="assignedTo"
            maxLength={120}
            defaultValue={item?.assignedTo ?? ""}
            autoComplete="off"
            className={inputClass}
          />
        </Field>
        <Field label={t("fields.dueOn")} htmlFor={`item-${key}-due`}>
          <input
            id={`item-${key}-due`}
            name="dueOn"
            type="date"
            defaultValue={item?.dueOn ?? ""}
            className={inputClass}
          />
        </Field>
      </div>
      <div>
        <button type="submit" className={buttonClass(item ? "secondary" : "primary")}>
          {item ? t("save") : t(`raise.${kind}`)}
        </button>
      </div>
    </ActionForm>
  );
}
