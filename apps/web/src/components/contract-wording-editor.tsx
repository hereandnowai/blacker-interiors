"use client";

// The wording's own module, not the package's front door: that one reads files and cannot run in a browser.
import { MERGE_FIELDS, mergeDocument, type MergeValues } from "@designos/config/contract-document";
import { buttonClass, Card, Field, focusRing, inputClass } from "@designos/ui";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useMemo, useRef, useState, useTransition } from "react";
import type { WordingResult } from "@/lib/contract-actions";
import type { ContractClause, ContractWording } from "@/lib/contracts";

interface DraftClause {
  key: number;
  text: string;
}
interface DraftSection {
  key: number;
  heading: string;
  clauses: DraftClause[];
  /** The clause of the library that is about to be added here. */
  pick: string;
}

const small = buttonClass("ghost", "min-h-9 px-2 text-sm");
const LIMITS = { sections: 40, clauses: 40 };

/** A list with the item at `index` one place earlier (-1) or later (+1); the same list when it cannot move. */
function moved<T>(list: readonly T[], index: number, by: -1 | 1): T[] {
  const target = index + by;
  const next = [...list];
  const item = next[index];
  const other = next[target];
  if (item === undefined || other === undefined) return next;
  next[index] = other;
  next[target] = item;
  return next;
}

/**
 * Writes a contract's wording: sections with a heading, each a list of clauses in plain text. A clause can be
 * typed, or taken from the workspace's library. Merge fields in double braces are filled in from the contract; the
 * list says which exist and, for a contract, what each gives. What cannot be filled in is listed while typing.
 * The same editor keeps a template, which also has a name and may be the default for new contracts.
 */
export function ContractWordingEditor({
  content,
  clauses,
  fields,
  template,
  save,
  signInTo,
}: {
  content: ContractWording;
  clauses: readonly Pick<ContractClause, "id" | "title" | "body">[];
  /** What each merge field gives for the contract; left out for a template, which has no contract yet. */
  fields?: readonly { name: string; value: string | null }[];
  /** A template's name and whether it is the default: shown and saved with the wording. */
  template?: { name: string; isDefault: boolean };
  save: (o: { content: ContractWording; name: string; isDefault: boolean }) => Promise<WordingResult>;
  /** Where to come back to after signing in again. */
  signInTo: string;
}) {
  const t = useTranslations("contracts.wording");
  const router = useRouter();
  const nextKey = useRef(0);
  const key = (): number => {
    nextKey.current += 1;
    return nextKey.current;
  };
  const [sections, setSections] = useState<DraftSection[]>(() =>
    content.sections.map((section) => ({
      key: key(),
      heading: section.heading,
      clauses: section.clauses.map((clause) => ({ key: key(), text: clause })),
      pick: "",
    })),
  );
  const [name, setName] = useState(template?.name ?? "");
  const [isDefault, setIsDefault] = useState(template?.isDefault ?? false);
  const [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const change = (next: DraftSection[]): void => {
    setSections(next);
    setDirty(true);
    setSaved(false);
  };
  const patch = (sectionKey: number, update: (section: DraftSection) => DraftSection): void => {
    change(sections.map((section) => (section.key === sectionKey ? update(section) : section)));
  };
  const written: ContractWording = useMemo(
    () => ({
      sections: sections.map((section) => ({
        heading: section.heading.trim(),
        clauses: section.clauses.map((clause) => clause.text.trim()),
      })),
    }),
    [sections],
  );
  // For a template every field is taken to have something to give: only what is no field at all is a mistake.
  const issues = useMemo(() => {
    const values: MergeValues = {};
    for (const field of MERGE_FIELDS)
      values[field] = fields ? (fields.find((f) => f.name === field)?.value ?? "") : "-";
    const { unknown, empty } = mergeDocument(written, values);
    return { unknown, empty };
  }, [written, fields]);
  const incomplete = written.sections.some(
    (section) => section.heading === "" || section.clauses.some((clause) => clause === ""),
  );

  const submit = (): void => {
    if (template && name.trim() === "") {
      setProblem("name");
      return;
    }
    if (incomplete) {
      setProblem("empty");
      return;
    }
    start(async () => {
      const result = await save({ content: written, name: name.trim(), isDefault });
      if (result.signIn) {
        window.location.assign(`/auth/login?returnTo=${encodeURIComponent(signInTo)}`);
        return;
      }
      if (!result.ok) {
        setProblem(result.problem ?? "generic");
        return;
      }
      setProblem(null);
      setDirty(false);
      setSaved(true);
      router.refresh();
    });
  };

  return (
    <div className="flex flex-col gap-5">
      {template ? (
        <Card aria-labelledby="wording-template">
          <h2 id="wording-template" className="mb-3 text-lg font-bold text-ink">
            {t("template")}
          </h2>
          <div className="flex max-w-xl flex-col gap-3">
            <Field label={t("name")} htmlFor="wording-name">
              <input
                id="wording-name"
                value={name}
                maxLength={120}
                autoComplete="off"
                onChange={(e) => {
                  setName(e.target.value);
                  setDirty(true);
                  setSaved(false);
                }}
                className={inputClass}
              />
            </Field>
            <label className="flex min-h-11 items-center gap-3 text-ink">
              <input
                type="checkbox"
                checked={isDefault}
                // The default is moved by marking another template, never just taken away.
                disabled={template.isDefault}
                onChange={(e) => {
                  setIsDefault(e.target.checked);
                  setDirty(true);
                  setSaved(false);
                }}
                className="size-5"
              />
              {t("isDefault")}
            </label>
          </div>
        </Card>
      ) : null}

      <details className="rounded-xl border border-line bg-surface p-5">
        <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
          {t("fields.title")}
        </summary>
        <p className="mt-3 text-ink-soft">{t("fields.intro")}</p>
        <dl className="mt-3 flex flex-col gap-2">
          {MERGE_FIELDS.map((field) => {
            const value = fields?.find((f) => f.name === field)?.value ?? null;
            return (
              <div key={field} className="flex flex-wrap items-baseline gap-x-3">
                <dt>
                  <code dir="ltr" className="rounded bg-tint px-1 text-sm text-ink">{`{{${field}}}`}</code>
                </dt>
                <dd className="text-ink-soft">
                  {t(`fields.names.${field.replace(".", "_")}`)}
                  {fields ? (
                    <span className="text-ink">
                      {" "}
                      {value ? t("fields.gives", { value }) : t("fields.givesNothing")}
                    </span>
                  ) : null}
                </dd>
              </div>
            );
          })}
        </dl>
      </details>

      {sections.length === 0 ? <p className="text-muted">{t("none")}</p> : null}
      {sections.map((section, s) => {
        const label = section.heading.trim() || t("sectionNumber", { n: s + 1 });
        const headingId = `wording-section-${String(section.key)}`;
        return (
          <Card key={section.key} aria-label={label}>
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-0 grow">
                <Field label={t("heading")} htmlFor={headingId}>
                  <input
                    id={headingId}
                    value={section.heading}
                    maxLength={200}
                    autoComplete="off"
                    onChange={(e) => {
                      patch(section.key, (x) => ({ ...x, heading: e.target.value }));
                    }}
                    className={inputClass}
                  />
                </Field>
              </div>
              <button
                type="button"
                className={small}
                disabled={s === 0}
                aria-label={t("moveSectionUp", { name: label })}
                onClick={() => {
                  change(moved(sections, s, -1));
                }}
              >
                ↑
              </button>
              <button
                type="button"
                className={small}
                disabled={s === sections.length - 1}
                aria-label={t("moveSectionDown", { name: label })}
                onClick={() => {
                  change(moved(sections, s, 1));
                }}
              >
                ↓
              </button>
              <button
                type="button"
                className={`${small} text-bad`}
                aria-label={t("removeSection", { name: label })}
                onClick={() => {
                  change(sections.filter((x) => x.key !== section.key));
                }}
              >
                {t("remove")}
              </button>
            </div>
            <ol className="mt-3 flex flex-col gap-3">
              {section.clauses.map((clause, c) => {
                const clauseId = `wording-clause-${String(clause.key)}`;
                const number = `${String(s + 1)}.${String(c + 1)}`;
                return (
                  <li key={clause.key} className="flex flex-wrap items-end gap-2">
                    <div className="min-w-0 grow">
                      <Field label={t("clause", { number })} htmlFor={clauseId}>
                        <textarea
                          id={clauseId}
                          value={clause.text}
                          rows={3}
                          maxLength={5000}
                          onChange={(e) => {
                            patch(section.key, (x) => ({
                              ...x,
                              clauses: x.clauses.map((y) =>
                                y.key === clause.key ? { ...y, text: e.target.value } : y,
                              ),
                            }));
                          }}
                          className={`${inputClass} py-2`}
                        />
                      </Field>
                    </div>
                    <button
                      type="button"
                      className={small}
                      disabled={c === 0}
                      aria-label={t("moveClauseUp", { number })}
                      onClick={() => {
                        patch(section.key, (x) => ({ ...x, clauses: moved(x.clauses, c, -1) }));
                      }}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className={small}
                      disabled={c === section.clauses.length - 1}
                      aria-label={t("moveClauseDown", { number })}
                      onClick={() => {
                        patch(section.key, (x) => ({ ...x, clauses: moved(x.clauses, c, 1) }));
                      }}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      className={`${small} text-bad`}
                      aria-label={t("removeClause", { number })}
                      onClick={() => {
                        patch(section.key, (x) => ({
                          ...x,
                          clauses: x.clauses.filter((y) => y.key !== clause.key),
                        }));
                      }}
                    >
                      {t("remove")}
                    </button>
                  </li>
                );
              })}
            </ol>
            {section.clauses.length < LIMITS.clauses ? (
              <div className="mt-3 flex flex-wrap items-end gap-3">
                <button
                  type="button"
                  className={buttonClass("secondary")}
                  aria-label={t("addClauseTo", { name: label })}
                  onClick={() => {
                    patch(section.key, (x) => ({ ...x, clauses: [...x.clauses, { key: key(), text: "" }] }));
                  }}
                >
                  {t("addClause")}
                </button>
                {clauses.length > 0 ? (
                  <>
                    <Field label={t("fromLibrary")} htmlFor={`wording-pick-${String(section.key)}`}>
                      <select
                        id={`wording-pick-${String(section.key)}`}
                        value={section.pick}
                        onChange={(e) => {
                          // Choosing is not a change to the wording yet.
                          setSections(
                            sections.map((x) => (x.key === section.key ? { ...x, pick: e.target.value } : x)),
                          );
                        }}
                        className={inputClass}
                      >
                        <option value="">{t("choose")}</option>
                        {clauses.map((clause) => (
                          <option key={clause.id} value={clause.id}>
                            {clause.title}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <button
                      type="button"
                      className={buttonClass("secondary")}
                      disabled={section.pick === ""}
                      aria-label={t("addFromLibraryTo", { name: label })}
                      onClick={() => {
                        const picked = clauses.find((clause) => clause.id === section.pick);
                        if (!picked) return;
                        patch(section.key, (x) => ({
                          ...x,
                          pick: "",
                          clauses: [...x.clauses, { key: key(), text: picked.body }],
                        }));
                      }}
                    >
                      {t("addFromLibrary")}
                    </button>
                  </>
                ) : null}
              </div>
            ) : null}
          </Card>
        );
      })}
      {sections.length < LIMITS.sections ? (
        <div>
          <button
            type="button"
            className={buttonClass("secondary")}
            onClick={() => {
              change([
                ...sections,
                { key: key(), heading: "", clauses: [{ key: key(), text: "" }], pick: "" },
              ]);
            }}
          >
            {t("addSection")}
          </button>
        </div>
      ) : null}

      {issues.unknown.length > 0 || issues.empty.length > 0 ? (
        <Card aria-labelledby="wording-check" className="border-warn">
          <h2 id="wording-check" className="mb-2 text-lg font-bold text-ink">
            {t("check.title")}
          </h2>
          <ul className="flex list-disc flex-col gap-1 ps-5 text-ink">
            {issues.unknown.map((notAField) => (
              <li key={`u-${notAField}`}>{t("check.unknown", { field: `{{${notAField}}}` })}</li>
            ))}
            {issues.empty.map((field) => (
              <li key={`e-${field}`}>{t("check.empty", { field: `{{${field}}}` })}</li>
            ))}
          </ul>
        </Card>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={buttonClass("primary")} disabled={pending} onClick={submit}>
          {pending ? t("saving") : t("save")}
        </button>
        <p role="status" className="text-sm font-semibold text-ink">
          {saved ? t("saved") : dirty ? t("unsaved") : null}
        </p>
      </div>
      {problem ? (
        <p role="alert" className="rounded-lg bg-bad-tint p-3 text-sm font-semibold text-bad">
          {t.has(`errors.${problem}`) ? t(`errors.${problem}`) : t("errors.generic")}
        </p>
      ) : null}
    </div>
  );
}
