import { LEAD_SOURCES } from "@designos/config";
import { buttonClass, Card, Field, focusRing, inputClass, PageHeader, Table, Td, Th } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { apiFetch, getMe } from "@/lib/api";
import { addRule, removeRule, saveRound, type Assignment } from "@/lib/assignment-actions";
import { memberLabel } from "@/lib/leads";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("assignment"))("title") };
}

const ERRORS = ["member", "value", "generic"] as const;

/** Who gets a lead that arrives without an owner: rules by source or area, then the people who take turns (PRD M1). */
export default async function AssignmentSettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const { slug } = await params;
  const { error, saved } = await searchParams;
  const returnTo = `/t/${slug}/settings/assignment`;
  const t = await getTranslations("assignment");
  const tl = await getTranslations("leads");
  const tp = await getTranslations("pipeline");
  const me = await getMe(slug, returnTo);
  if (!me.permissions.includes("leads.assign")) forbidden();
  const assignment = await apiFetch<Assignment>("/crm/assignment", { tenant: slug, returnTo });
  const errorKey = ERRORS.find((e) => e === error);
  const person = (userId: string): string => {
    const found = assignment.candidates.find((c) => c.userId === userId);
    return found ? memberLabel(found) : tl("unassigned");
  };
  const people = (id: string) => (
    <Field label={t("person")} htmlFor={id}>
      <select id={id} name="userId" required className={inputClass}>
        {assignment.candidates.map((c) => (
          <option key={c.userId} value={c.userId}>
            {memberLabel(c)}
          </option>
        ))}
      </select>
    </Field>
  );

  return (
    <>
      <Link
        href={`/t/${slug}/settings`}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {tp("back")}
      </Link>
      <PageHeader title={t("title")} description={t("subtitle")} />
      {errorKey ? (
        <p role="alert" className="mb-6 max-w-3xl rounded-lg bg-bad-tint p-3 font-semibold text-bad">
          {t(`errors.${errorKey}`)}
        </p>
      ) : saved ? (
        <p role="status" className="mb-6 max-w-3xl rounded-lg bg-good-tint p-3 font-semibold text-good">
          {t("saved")}
        </p>
      ) : null}

      <div className="flex max-w-4xl flex-col gap-6">
        <Card aria-labelledby="rules-title" className="flex flex-col gap-4">
          <div>
            <h2 id="rules-title" className="text-lg font-bold text-ink">
              {t("rulesTitle")}
            </h2>
            <p className="mt-1 text-muted">{t("rulesHint")}</p>
          </div>
          {assignment.rules.length === 0 ? (
            <p className="text-muted">{t("rulesEmpty")}</p>
          ) : (
            <Table caption={t("rulesTitle")}>
              <thead>
                <tr>
                  <Th>{t("when")}</Th>
                  <Th>{t("goesTo")}</Th>
                  <Th>{t("actions")}</Th>
                </tr>
              </thead>
              <tbody>
                {assignment.rules.map((rule, index) => (
                  <tr key={`${rule.field}|${rule.value}|${rule.userId}|${String(index)}`}>
                    <Td>
                      {rule.field === "source"
                        ? t("whenSource", { value: tl(`sources.${rule.value}`) })
                        : t(rule.field === "city" ? "whenCity" : "whenLocality", { value: rule.value })}
                    </Td>
                    <Td>{person(rule.userId)}</Td>
                    <Td>
                      <form action={removeRule}>
                        <input type="hidden" name="slug" value={slug} />
                        <input type="hidden" name="index" value={index} />
                        <input
                          type="hidden"
                          name="rule"
                          value={`${rule.field}|${rule.value}|${rule.userId}`}
                        />
                        <button
                          type="submit"
                          aria-label={t("removeLabel", { number: index + 1 })}
                          className={buttonClass("secondary")}
                        >
                          {t("remove")}
                        </button>
                      </form>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
          <form action={addRule} aria-labelledby="add-by-source" className="flex flex-col gap-3">
            <h3 id="add-by-source" className="font-bold text-ink">
              {t("addBySource")}
            </h3>
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="field" value="source" />
            <div className="flex flex-wrap items-end gap-3">
              <Field label={t("source")} htmlFor="rule-source">
                <select id="rule-source" name="value" required className={inputClass}>
                  {LEAD_SOURCES.map((s) => (
                    <option key={s} value={s}>
                      {tl(`sources.${s}`)}
                    </option>
                  ))}
                </select>
              </Field>
              {people("rule-source-person")}
              <button type="submit" className={buttonClass("secondary")}>
                {t("add")}
              </button>
            </div>
          </form>
          <form action={addRule} aria-labelledby="add-by-area" className="flex flex-col gap-3">
            <h3 id="add-by-area" className="font-bold text-ink">
              {t("addByArea")}
            </h3>
            <input type="hidden" name="slug" value={slug} />
            <div className="flex flex-wrap items-end gap-3">
              <Field label={t("areaKind")} htmlFor="rule-area-kind">
                <select id="rule-area-kind" name="field" required className={inputClass}>
                  <option value="city">{t("city")}</option>
                  <option value="locality">{t("locality")}</option>
                </select>
              </Field>
              <Field label={t("areaName")} htmlFor="rule-area-name">
                <input id="rule-area-name" name="value" required maxLength={120} className={inputClass} />
              </Field>
              {people("rule-area-person")}
              <button type="submit" className={buttonClass("secondary")}>
                {t("add")}
              </button>
            </div>
          </form>
        </Card>

        <Card aria-labelledby="round-title">
          <h2 id="round-title" className="text-lg font-bold text-ink">
            {t("roundTitle")}
          </h2>
          <p className="mt-1 text-muted">{t("roundHint")}</p>
          <form action={saveRound} className="mt-3 flex flex-col gap-3">
            <input type="hidden" name="slug" value={slug} />
            <fieldset className="flex flex-col">
              <legend className="sr-only">{t("roundTitle")}</legend>
              {assignment.candidates.map((c) => (
                <label key={c.userId} className="flex min-h-11 items-center gap-2 text-ink">
                  <input
                    type="checkbox"
                    name="member"
                    value={c.userId}
                    defaultChecked={assignment.roundRobin.includes(c.userId)}
                    className={`size-4 accent-accent ${focusRing}`}
                  />
                  {memberLabel(c)}
                </label>
              ))}
            </fieldset>
            <button type="submit" className={`${buttonClass("primary")} self-start`}>
              {t("roundSave")}
            </button>
          </form>
        </Card>
      </div>
    </>
  );
}
