import { PROJECT_STATUSES, STYLE_KEYS } from "@designos/config";
import { minorToInput } from "@designos/i18n";
import { buttonClass, Card, Field, focusRing, inputClass } from "@designos/ui";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import { saveProject } from "@/lib/project-actions";
import type { Project } from "@/lib/projects";

/**
 * Add and edit form for a project. The client is fixed (a different client is a different project); the property is
 * one of that client's. Areas are typed in the workspace's area unit and amounts in its currency. A refused form
 * comes back with one message and everything that was typed.
 */
export async function ProjectForm({
  slug,
  client,
  properties,
  areaUnit,
  currency,
  project,
  cancelHref,
}: {
  slug: string;
  client: { id: string; name: string };
  properties: { id: string; label: string }[];
  areaUnit: string;
  currency: string;
  /** Present when editing. */
  project?: Project;
  cancelHref: string;
}) {
  const t = await getTranslations("projects");
  const unit = t.has(`units.${areaUnit}`) ? t(`units.${areaUnit}`) : areaUnit;
  const messages: Record<string, string> = {};
  for (const key of [
    "nameRequired",
    "areaInvalid",
    "budgetInvalid",
    "budgetOrder",
    "propertyInvalid",
    "clientInvalid",
    "tooLong",
    "generic",
  ] as const)
    messages[key] = t(`errors.${key}`);
  const amount = (minor: number | null | undefined): string =>
    minor === null || minor === undefined ? "" : minorToInput(minor, currency);

  return (
    <ActionForm action={saveProject} messages={messages} className="flex max-w-3xl flex-col gap-5">
      <input type="hidden" name="slug" value={slug} />
      {project ? (
        <input type="hidden" name="id" value={project.id} />
      ) : (
        <input type="hidden" name="clientId" value={client.id} />
      )}
      <Card className="flex flex-col gap-5">
        <Field label={t("name")} htmlFor="project-name">
          <input
            id="project-name"
            name="name"
            required
            maxLength={200}
            defaultValue={project?.name ?? ""}
            autoComplete="off"
            className={inputClass}
          />
        </Field>
        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <p className="text-sm font-semibold text-ink">{t("client")}</p>
            <p className="flex min-h-11 items-center text-ink">{client.name}</p>
          </div>
          <Field label={t("property")} htmlFor="project-property">
            <select
              id="project-property"
              name="propertyId"
              defaultValue={project?.property?.id ?? ""}
              className={inputClass}
            >
              <option value="">{t("noProperty")}</option>
              {properties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("status")} htmlFor="project-status">
            <select
              id="project-status"
              name="status"
              defaultValue={project?.status ?? "planning"}
              className={inputClass}
            >
              {PROJECT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`statuses.${s}`)}
                </option>
              ))}
            </select>
          </Field>
        </div>
      </Card>
      <Card className="flex flex-col gap-5">
        <div className="grid gap-5 sm:grid-cols-2">
          {(["carpetArea", "builtUpArea"] as const).map((key) => (
            <Field key={key} label={t(key, { unit })} htmlFor={`project-${key}`}>
              <input
                id={`project-${key}`}
                name={key}
                inputMode="decimal"
                maxLength={14}
                defaultValue={project?.[key] ?? ""}
                autoComplete="off"
                aria-describedby="project-area-hint"
                className={inputClass}
              />
            </Field>
          ))}
        </div>
        <p id="project-area-hint" className="text-sm text-muted">
          {t("areaHint")}
        </p>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label={t("budgetMin", { currency })} htmlFor="project-budgetMin">
            <input
              id="project-budgetMin"
              name="budgetMin"
              inputMode="decimal"
              maxLength={24}
              defaultValue={amount(project?.budgetMinMinor)}
              autoComplete="off"
              className={inputClass}
            />
          </Field>
          <Field label={t("budgetMax", { currency })} htmlFor="project-budgetMax">
            <input
              id="project-budgetMax"
              name="budgetMax"
              inputMode="decimal"
              maxLength={24}
              defaultValue={amount(project?.budgetMaxMinor)}
              autoComplete="off"
              className={inputClass}
            />
          </Field>
        </div>
      </Card>
      <Card className="flex flex-col gap-5">
        <fieldset className="flex flex-col gap-1">
          <legend className="text-sm font-semibold text-ink">{t("styles")}</legend>
          <div className="grid gap-x-5 sm:grid-cols-2 md:grid-cols-3">
            {STYLE_KEYS.map((style) => (
              <label key={style} className="flex min-h-11 items-center gap-2 text-ink">
                <input
                  type="checkbox"
                  name="styles"
                  value={style}
                  defaultChecked={project?.stylePreferences.includes(style) ?? false}
                  className={`size-4 accent-accent ${focusRing}`}
                />
                {t(`styleNames.${style}`)}
              </label>
            ))}
          </div>
        </fieldset>
        <Field label={t("scope")} htmlFor="project-scope">
          <textarea
            id="project-scope"
            name="scope"
            rows={4}
            maxLength={5000}
            defaultValue={project?.scope ?? ""}
            aria-describedby="project-scope-hint"
            className={`${inputClass} py-2`}
          />
          <p id="project-scope-hint" className="text-sm text-muted">
            {t("scopeHint")}
          </p>
        </Field>
      </Card>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className={buttonClass("primary")}>
          {t("save")}
        </button>
        <Link href={cancelHref} className={buttonClass("secondary")}>
          {t("cancel")}
        </Link>
      </div>
    </ActionForm>
  );
}
