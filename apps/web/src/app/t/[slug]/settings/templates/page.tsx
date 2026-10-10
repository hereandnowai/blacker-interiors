import { COMPLETE_LOCALES, type Locale } from "@designos/i18n";
import { Badge, buttonClass, Card, Field, focusRing, inputClass, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { apiFetch, getMe } from "@/lib/api";
import { deleteTemplate, saveTemplate } from "@/lib/template-actions";
import { builtinBody, TEMPLATE_LOCALES, templateName, type MessageTemplate } from "@/lib/templates";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("templates"))("title") };
}

const ERRORS = ["nameRequired", "textRequired", "placeholder", "tooLong", "builtin", "generic"] as const;

/**
 * Message templates (PRD M15): the short texts the team sends on WhatsApp from a lead's page. The built-in ones can
 * be reworded or switched off; a workspace adds its own. Each is written per language, in the workspace's languages.
 */
export default async function TemplatesPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const { slug } = await params;
  const q = await searchParams;
  const returnTo = `/t/${slug}/settings/templates`;
  const me = await getMe(slug, returnTo);
  if (!me.permissions.includes("templates.manage")) forbidden();
  const t = await getTranslations("templates");
  const tl = await getTranslations("languages");
  const locale = (await getLocale()) as Locale;
  const [list, workspace] = await Promise.all([
    apiFetch<{ items: MessageTemplate[] }>("/message-templates", { tenant: slug, returnTo }),
    apiFetch<{ locales: string[] }>("/tenant", { tenant: slug, returnTo }),
  ]);
  // The workspace's own languages, plus any language a template was already written in.
  const written = new Set(list.items.flatMap((item) => Object.keys(item.bodies)));
  const languages = TEMPLATE_LOCALES.filter((l) => workspace.locales.includes(l) || written.has(l));
  const error = ERRORS.find((e) => e === q.error);
  const braces = { name: "{name}", workspace: "{workspace}", me: "{me}" };

  const fields = (template: MessageTemplate | null, prefix: string) => (
    <>
      <input type="hidden" name="slug" value={slug} />
      {template ? <input type="hidden" name="id" value={template.id} /> : null}
      <Field label={t("nameLabel")} htmlFor={`${prefix}-name`}>
        <input
          id={`${prefix}-name`}
          name="name"
          maxLength={80}
          defaultValue={template?.name ?? ""}
          required={!template?.key}
          aria-describedby={template?.key ? `${prefix}-name-hint` : undefined}
          className={inputClass}
        />
      </Field>
      {template?.key ? (
        <p id={`${prefix}-name-hint`} className="-mt-2 text-sm text-muted">
          {t("nameBuiltinHint", { name: templateName({ ...template, name: null }, locale) })}
        </p>
      ) : null}
      {languages.map((l) => {
        const builtin =
          template?.key && (COMPLETE_LOCALES as readonly Locale[]).includes(l)
            ? builtinBody(template.key, l)
            : undefined;
        return (
          <Field key={l} label={t("textIn", { language: tl(l) })} htmlFor={`${prefix}-body-${l}`}>
            <input type="hidden" name="langs" value={l} />
            <textarea
              id={`${prefix}-body-${l}`}
              name={`body:${l}`}
              rows={4}
              maxLength={1000}
              dir="auto"
              lang={l}
              defaultValue={template?.bodies[l] ?? ""}
              placeholder={builtin}
              className={`${inputClass} py-2`}
            />
          </Field>
        );
      })}
      {template?.key ? <p className="-mt-2 text-sm text-muted">{t("textBuiltinHint")}</p> : null}
    </>
  );

  return (
    <>
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          <Link href={`/t/${slug}/settings`} className={buttonClass("ghost")}>
            {(await getTranslations("common"))("back")}
          </Link>
        }
      />
      <p className="mb-6 max-w-3xl text-ink-soft">{t("placeholders", braces)}</p>
      {error ? (
        <p role="alert" className="mb-6 max-w-3xl rounded-lg bg-bad-tint p-3 font-semibold text-bad">
          {t(`errors.${error}`)}
        </p>
      ) : q.saved ? (
        <p role="status" className="mb-6 max-w-3xl rounded-lg bg-good-tint p-3 font-semibold text-good">
          {t("saved")}
        </p>
      ) : null}
      <ul className="flex max-w-3xl flex-col gap-4">
        {list.items.map((template) => {
          const name = templateName(template, locale);
          const shown =
            template.bodies[locale] ??
            (template.key ? builtinBody(template.key, locale) : Object.values(template.bodies)[0]);
          return (
            <li key={template.id}>
              <Card className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg font-bold text-ink">{name}</h2>
                  {template.key ? <Badge>{t("builtinBadge")}</Badge> : null}
                  {template.active ? null : <Badge tone="warn">{t("offBadge")}</Badge>}
                </div>
                <p dir="auto" className="whitespace-pre-line text-ink-soft">
                  {shown}
                </p>
                <details>
                  <summary
                    aria-label={t("editLabel", { name })}
                    className={`cursor-pointer rounded font-semibold text-accent ${focusRing}`}
                  >
                    {t("edit")}
                  </summary>
                  <form action={saveTemplate} className="mt-4 flex flex-col gap-4">
                    {fields(template, `t-${template.id}`)}
                    <label className="flex min-h-11 items-center gap-2 text-ink">
                      <input
                        type="checkbox"
                        name="active"
                        defaultChecked={template.active}
                        className={`size-4 accent-accent ${focusRing}`}
                      />
                      {t("active")}
                    </label>
                    <button type="submit" className={`${buttonClass("primary")} self-start`}>
                      {t("save")}
                    </button>
                  </form>
                </details>
                {template.key ? null : (
                  <details>
                    <summary
                      aria-label={t("deleteLabel", { name })}
                      className={`cursor-pointer rounded font-semibold text-bad ${focusRing}`}
                    >
                      {t("delete")}
                    </summary>
                    <form action={deleteTemplate} className="mt-3">
                      <input type="hidden" name="slug" value={slug} />
                      <input type="hidden" name="id" value={template.id} />
                      <button type="submit" className={buttonClass("secondary", "border-bad text-bad")}>
                        {t("deleteConfirm")}
                      </button>
                    </form>
                  </details>
                )}
              </Card>
            </li>
          );
        })}
      </ul>
      <Card aria-labelledby="template-add" className="mt-6 max-w-3xl">
        <h2 id="template-add" className="mb-4 text-lg font-bold text-ink">
          {t("addTitle")}
        </h2>
        <form action={saveTemplate} className="flex flex-col gap-4">
          {fields(null, "new")}
          <button type="submit" className={`${buttonClass("primary")} self-start`}>
            {t("add")}
          </button>
        </form>
      </Card>
    </>
  );
}
