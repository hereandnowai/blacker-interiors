"use client";

import type { Locale } from "@designos/i18n/locales";
import { formatMoney, parseMoneyToMinor } from "@designos/i18n/money";
import { buttonClass, Card, Field, inputClass } from "@designos/ui";
import { dec } from "@designos/calc";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type ComponentPropsWithoutRef,
  type ReactNode,
} from "react";
import { QuoteSteps } from "@/components/quote-steps";
import { loadQuoteTemplate, saveQuote, searchCatalogue } from "@/lib/quote-actions";
import {
  draftFromVersion,
  draftToContent,
  emptyLine,
  lineFromItem,
  mergeTemplate,
  previewDraft,
  withKind,
  type CatalogueChoice,
  type Draft,
  type DraftDiscount,
  type DraftLine,
  type DraftSection,
  type QuoteFrame,
} from "@/lib/quote-calc";
import { warningPlace, warningText } from "@/lib/quote-text";
import { MEASURES, QUANTITY_UNITS, QUOTE_LINE_KINDS, type Quote, type QuoteWarningView } from "@/lib/quotes";

/** A number as it is typed: digits read left to right in every language. */
const NUMBER = { inputMode: "decimal", dir: "ltr" } as const;
const small = buttonClass("ghost", "min-h-9 px-2 text-sm");

function Box({
  id,
  label,
  value,
  onChange,
  wide,
  ...rest
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Grid classes when the field is wider than one column. */
  wide?: string;
} & Omit<ComponentPropsWithoutRef<"input">, "id" | "value" | "onChange" | "className">) {
  return (
    <div className={`min-w-0 ${wide ?? ""}`}>
      <Field label={label} htmlFor={id}>
        <input
          id={id}
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
          }}
          autoComplete="off"
          className={inputClass}
          {...rest}
        />
      </Field>
    </div>
  );
}

function Choice<T extends string>({
  id,
  label,
  value,
  onChange,
  options,
  wide,
}: {
  id: string;
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: readonly (readonly [T, string])[];
  wide?: string;
}) {
  return (
    <div className={`min-w-0 ${wide ?? ""}`}>
      <Field label={label} htmlFor={id}>
        <select
          id={id}
          value={value}
          onChange={(e) => {
            const chosen = options.find(([key]) => key === e.target.value);
            if (chosen) onChange(chosen[0]);
          }}
          className={inputClass}
        >
          {options.map(([key, text]) => (
            <option key={key} value={key}>
              {text}
            </option>
          ))}
        </select>
      </Field>
    </div>
  );
}

function DiscountFields({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: DraftDiscount;
  onChange: (discount: DraftDiscount) => void;
}) {
  const t = useTranslations("quotes");
  return (
    <>
      <Choice<DraftDiscount["kind"]>
        id={`${id}-kind`}
        label={label}
        value={value.kind}
        onChange={(kind) => {
          onChange({ kind, value: kind === "" ? "" : value.value });
        }}
        options={[
          ["", t("discount.none")],
          ["percent", t("discount.percent")],
          ["amount", t("discount.amount")],
        ]}
      />
      {value.kind !== "" ? (
        <Box
          id={`${id}-value`}
          label={t("discount.value")}
          value={value.value}
          onChange={(text) => {
            onChange({ ...value, value: text });
          }}
          {...NUMBER}
        />
      ) : null}
    </>
  );
}

/** One line of a quote: what it is, how it is measured and priced, and what the engine makes of it. */
function LineFields({
  line,
  place,
  first,
  last,
  worked,
  warnings,
  onChange,
  onMove,
  onRemove,
}: {
  line: DraftLine;
  /** The line's place in its section, counted from one. */
  place: number;
  first: boolean;
  last: boolean;
  /** What the preview worked out for the line, when it could. */
  worked: { measured: string | null; amount: string } | null;
  warnings: string[];
  onChange: (line: DraftLine) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
}) {
  const t = useTranslations("quotes");
  const tc = useTranslations("catalog");
  const id = (name: string): string => `ql-${line.key}-${name}`;
  const name = line.description.trim() || t("lines.lineOf", { n: place });
  const set = (patch: Partial<DraftLine>): void => {
    onChange({ ...line, ...patch });
  };
  const unitName = (key: string): string => (tc.has(`units.${key}`) ? tc(`units.${key}`) : key);
  const sized = line.kind === "measured" || line.kind === "formula";
  const units: [string, string][] = [
    ["", t("lines.noUnit")],
    ...QUANTITY_UNITS.map((u): [string, string] => [u, unitName(u)]),
  ];
  const measures: [string, string][] = [
    ["", t("lines.measureDefault")],
    ...MEASURES.map((m): [string, string] => [m, tc(`measures.${m.replaceAll("*", "")}`)]),
  ];

  return (
    <li className="rounded-lg border border-line bg-surface p-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
        <Box
          id={id("description")}
          label={t("lines.description")}
          value={line.description}
          onChange={(description) => {
            set({ description });
          }}
          maxLength={500}
          wide="col-span-2 sm:col-span-4 lg:col-span-5"
        />
        <Choice<DraftLine["kind"]>
          id={id("kind")}
          label={t("lines.kind")}
          value={line.kind}
          onChange={(kind) => {
            onChange(withKind(line, kind));
          }}
          options={QUOTE_LINE_KINDS.map((k) => [k, t(`kinds.${k}`)] as const)}
          wide="lg:col-span-2"
        />
        <Box
          id={id("serial")}
          label={t("lines.serial")}
          value={line.serial}
          onChange={(serial) => {
            set({ serial });
          }}
          inputMode="numeric"
          dir="ltr"
          maxLength={5}
        />
        {sized || line.kind === "running_length" ? (
          <Box
            id={id("width")}
            label={line.kind === "running_length" ? t("lines.length") : t("lines.width")}
            value={line.width}
            onChange={(width) => {
              set({ width });
            }}
            {...NUMBER}
          />
        ) : null}
        {sized ? (
          <>
            <Box
              id={id("height")}
              label={t("lines.height")}
              value={line.height}
              onChange={(height) => {
                set({ height });
              }}
              {...NUMBER}
            />
            <Box
              id={id("depth")}
              label={t("lines.depth")}
              value={line.depth}
              onChange={(depth) => {
                set({ depth });
              }}
              {...NUMBER}
            />
          </>
        ) : null}
        {line.kind === "measured" ? (
          <Choice
            id={id("measure")}
            label={t("lines.measure")}
            value={line.measure}
            onChange={(measure) => {
              set({ measure });
            }}
            options={measures}
            wide="col-span-2"
          />
        ) : null}
        {line.kind === "formula" ? (
          <Box
            id={id("formula")}
            label={t("lines.formula")}
            value={line.formula}
            onChange={(formula) => {
              set({ formula });
            }}
            maxLength={200}
            dir="ltr"
            wide="col-span-2 sm:col-span-4"
          />
        ) : null}
        {line.kind === "lump_sum" ? (
          <Box
            id={id("amount")}
            label={t("lines.lumpSum")}
            value={line.amount}
            onChange={(amount) => {
              set({ amount });
            }}
            {...NUMBER}
            wide="col-span-2"
          />
        ) : (
          <>
            <Box
              id={id("quantity")}
              label={
                line.kind === "count" || line.kind === "formula"
                  ? t("lines.quantity")
                  : t("lines.statedQuantity")
              }
              value={line.quantity}
              onChange={(quantity) => {
                set({ quantity });
              }}
              {...NUMBER}
              {...(line.kind === "measured" || line.kind === "running_length"
                ? { "aria-describedby": id("stated-hint") }
                : {})}
            />
            <Choice
              id={id("unit")}
              label={t("lines.unit")}
              value={line.unit}
              onChange={(unit) => {
                set({ unit });
              }}
              options={units}
            />
            <Box
              id={id("rate")}
              label={t("lines.rate")}
              value={line.rate}
              onChange={(rate) => {
                set({ rate });
              }}
              {...NUMBER}
            />
          </>
        )}
        <DiscountFields
          id={id("discount")}
          label={t("discount.onLine")}
          value={line.discount}
          onChange={(discount) => {
            set({ discount });
          }}
        />
        <Box
          id={id("tax")}
          label={t("lines.taxCode")}
          value={line.taxCode}
          onChange={(taxCode) => {
            set({ taxCode });
          }}
          maxLength={20}
          dir="ltr"
        />
      </div>
      {line.kind === "measured" || line.kind === "running_length" ? (
        <p id={id("stated-hint")} className="mt-2 text-sm text-muted">
          {t("lines.statedHint")}
        </p>
      ) : null}
      {warnings.map((text, i) => (
        <p key={i} className="mt-2 text-sm font-semibold text-warn">
          {text}
        </p>
      ))}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1">
          <button
            type="button"
            className={small}
            disabled={first}
            aria-label={t("lines.moveUpLabel", { name })}
            onClick={() => {
              onMove(-1);
            }}
          >
            {t("lines.moveUp")}
          </button>
          <button
            type="button"
            className={small}
            disabled={last}
            aria-label={t("lines.moveDownLabel", { name })}
            onClick={() => {
              onMove(1);
            }}
          >
            {t("lines.moveDown")}
          </button>
          <button
            type="button"
            className={`${small} text-bad`}
            aria-label={t("lines.removeLabel", { name })}
            onClick={onRemove}
          >
            {t("lines.remove")}
          </button>
        </div>
        <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1 text-sm">
          {worked?.measured ? (
            <p className="text-muted">
              {t("lines.measured", {
                quantity: `${worked.measured}${line.unit ? ` ${unitName(line.unit)}` : ""}`,
              })}
            </p>
          ) : null}
          <p className="flex gap-2">
            <span className="text-ink-soft">{t("lines.amount")}</span>
            <span className="font-semibold text-ink">{worked?.amount ?? "–"}</span>
          </p>
        </div>
      </div>
    </li>
  );
}

/** Finds catalogue items by name as it is typed and hands the chosen one over, with its rate on the quote's date. */
function CataloguePicker({
  slug,
  on,
  currency,
  headingId,
  onPick,
  onClose,
}: {
  slug: string;
  on: string;
  currency: string;
  headingId: string;
  onPick: (item: CatalogueChoice) => void;
  onClose: () => void;
}) {
  const t = useTranslations("quotes");
  const tc = useTranslations("catalog");
  const locale = useLocale() as Locale;
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{
    state: "loading" | "ready" | "failed";
    items: CatalogueChoice[];
    more: boolean;
  }>({ state: "loading", items: [], more: false });

  useEffect(() => {
    let current = true;
    const failed = (): void => {
      if (current) setFound({ state: "failed", items: [], more: false });
    };
    const timer = setTimeout(
      () => {
        searchCatalogue({ slug, q, on, currency })
          .then((r) => {
            if (!current) return;
            if (r.ok) setFound({ state: "ready", items: r.items, more: r.more });
            else failed();
          })
          .catch(failed);
      },
      q === "" ? 0 : 250,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [slug, q, on, currency]);

  const price = (item: CatalogueChoice): string => {
    const minor = item.rate === null ? null : parseMoneyToMinor(item.rate, currency);
    if (minor === null) return t("lines.noRate");
    const unit = tc.has(`units.${item.unit}`) ? tc(`units.${item.unit}`) : item.unit;
    return `${formatMoney(minor, currency, locale)} / ${unit}`;
  };

  return (
    <section aria-labelledby={headingId} className="rounded-lg border border-line-strong bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id={headingId} className="font-semibold text-ink">
          {t("lines.pick")}
        </h3>
        <button type="button" className={small} onClick={onClose}>
          {t("lines.catalogClose")}
        </button>
      </div>
      <p className="mb-3 text-sm text-muted">{t("lines.pickHint")}</p>
      <Box
        id={`${headingId}-q`}
        label={t("lines.catalogSearch")}
        value={q}
        onChange={(text) => {
          setQ(text);
          setFound((f) => ({ ...f, state: "loading" }));
        }}
        type="search"
        maxLength={100}
      />
      <div role="status" className="mt-3 text-sm text-muted">
        {found.state === "loading" ? t("lines.catalogLoading") : null}
        {found.state === "failed" ? t("lines.catalogFailed") : null}
        {found.state === "ready" && found.items.length === 0 ? t("lines.catalogNone") : null}
      </div>
      {found.items.length > 0 ? (
        <ul className="mt-2 flex flex-col divide-y divide-line">
          {found.items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
              <span className="min-w-0">
                <span className="block text-ink">{item.name}</span>
                <span className="block text-sm text-muted">{price(item)}</span>
              </span>
              <button
                type="button"
                className={buttonClass("secondary", "min-h-9 px-3 text-sm")}
                aria-label={t("lines.addItem", { name: item.name })}
                onClick={() => {
                  onPick(item);
                }}
              >
                {t("lines.addShort")}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {found.state === "ready" && found.more ? (
        <p className="mt-2 text-sm text-muted">{t("lines.catalogMore")}</p>
      ) : null}
    </section>
  );
}

type Note = { kind: "saved" } | { kind: "error"; problem: string; section?: number; line?: number };

const moved = <T,>(list: readonly T[], from: number, by: -1 | 1): T[] => {
  const out = [...list];
  const to = from + by;
  const item = out[from];
  if (item === undefined || to < 0 || to >= out.length) return out;
  out.splice(from, 1);
  out.splice(to, 0, item);
  return out;
};

/**
 * The quote builder (PRD M8). A person types rooms, lines, discounts, the payment schedule, terms and materials;
 * the totals and the things to check follow every keystroke, worked out in the browser by the same engine the
 * server uses. Saving sends the whole quote; the server works it out again and its figures are the ones kept.
 */
export function QuoteEditor({
  slug,
  quote,
  catalogue,
  templates,
}: {
  slug: string;
  quote: Quote;
  /** True for someone who may read the catalogue: lines can then be picked from it. */
  catalogue: boolean;
  /** The workspace's quote templates, whose rooms and items can be added. */
  templates: { id: string; name: string }[];
}) {
  const t = useTranslations("quotes");
  const tt = useTranslations("quoteTemplates");
  const locale = useLocale() as Locale;
  const router = useRouter();
  const v = quote.version;
  const [draft, setDraft] = useState<Draft>(() => draftFromVersion(quote.title, v));
  const [saved, setSaved] = useState(() => JSON.stringify(draftToContent(draft)));
  const [note, setNote] = useState<Note | null>(null);
  const [picker, setPicker] = useState<string | null>(null);
  const [pending, startSaving] = useTransition();
  const [template, setTemplate] = useState(templates[0]?.id ?? "");
  const [adding, setAdding] = useState<"idle" | "loading" | "added" | "failed">("idle");
  const made = useRef(0);
  const newKey = (): string => {
    made.current += 1;
    return `new-${String(made.current)}`;
  };

  const frame = useMemo<QuoteFrame>(
    () => ({
      currency: v.currency,
      lengthUnit: v.lengthUnit,
      areaUnit: v.areaUnit,
      quantityPrecision: v.quantityPrecision,
      taxContext: v.taxContext,
      keywords: quote.warningKeywords,
    }),
    [v.currency, v.lengthUnit, v.areaUnit, v.quantityPrecision, v.taxContext, quote.warningKeywords],
  );
  const content = useMemo(() => draftToContent(draft), [draft]);
  const preview = useMemo(() => previewDraft(draft, frame), [draft, frame]);
  const dirty = JSON.stringify(content) !== saved;

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent): void => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
    };
  }, [dirty]);

  const money = (m: { minor: bigint }): string => formatMoney(Number(m.minor), v.currency, locale);
  const change = (next: (d: Draft) => Draft): void => {
    setDraft(next);
    setNote(null);
  };
  const patch = (p: Partial<Draft>): void => {
    change((d) => ({ ...d, ...p }));
  };
  const patchSection = (s: number, next: (section: DraftSection) => DraftSection): void => {
    change((d) => ({ ...d, sections: d.sections.map((x, i) => (i === s ? next(x) : x)) }));
  };
  const addLine = (s: number, line: DraftLine): void => {
    patchSection(s, (x) => ({ ...x, lines: [...x.lines, line] }));
  };

  const problemText = (problem: string, section?: number | null, line?: number | null): string => {
    const message = t.has(`errors.${problem}`) ? t(`errors.${problem}`) : t("errors.generic");
    const title = typeof section === "number" ? (draft.sections[section]?.title ?? "") : null;
    if (title !== null && typeof line === "number")
      return t("errors.where", { section: title, line: line + 1, message });
    return title ? `${title}: ${message}` : message;
  };

  const save = (): void => {
    startSaving(async () => {
      const result = await saveQuote({ slug, id: quote.id, content });
      if (result.signIn) {
        window.location.assign(`/auth/login?returnTo=${encodeURIComponent(`/t/${slug}/quotes/${quote.id}`)}`);
        return;
      }
      if (!result.ok) {
        setNote({
          kind: "error",
          problem: result.problem ?? "generic",
          ...(result.section !== undefined ? { section: result.section } : {}),
          ...(result.line !== undefined ? { line: result.line } : {}),
        });
        return;
      }
      setSaved(JSON.stringify(content));
      setNote({ kind: "saved" });
      router.refresh();
    });
  };

  const addTemplate = (): void => {
    if (template === "") return;
    setAdding("loading");
    loadQuoteTemplate({ slug, id: template, on: draft.issueDate })
      .then((loaded) => {
        if (loaded.signIn) {
          window.location.assign(
            `/auth/login?returnTo=${encodeURIComponent(`/t/${slug}/quotes/${quote.id}`)}`,
          );
          return;
        }
        const content = loaded.content;
        if (!loaded.ok || !content) {
          setAdding("failed");
          return;
        }
        change((d) => mergeTemplate(d, content, newKey));
        setAdding("added");
      })
      .catch(() => {
        setAdding("failed");
      });
  };

  const warnings: QuoteWarningView[] = preview.ok ? preview.warnings : [];
  const unfinished = warnings.some((w) => w.code === "incomplete_line");
  const result = preview.ok ? preview.result : null;
  const taxOnTop = result?.tax ? !result.tax.pricesIncludeTax : false;
  const hasDiscount = result ? result.discount.minor > 0n : false;
  // The engine only knows the milestones that are filled in: find each row's place among those.
  const milestone = (index: number): string | null => {
    const row = draft.schedule[index];
    if (!result || !row || (row.label.trim() === "" && row.percent.trim() === "")) return null;
    const place = draft.schedule
      .slice(0, index)
      .filter((m) => m.label.trim() !== "" || m.percent.trim() !== "").length;
    const amount = result.schedule[place]?.amount;
    return amount ? money(amount) : null;
  };
  const heading = (id: string, text: string): ReactNode => (
    <h2 id={id} className="mb-3 text-lg font-bold text-ink">
      {text}
    </h2>
  );

  // Above what the person may give alone, the quote will have to be approved: say so while they type.
  const limit = quote.approval.limitPercent;
  const aboveLimit = result !== null && limit !== null && dec(result.discountPercent).cmp(dec(limit)) > 0;

  return (
    <div className="flex flex-col gap-6">
      <form
        className="flex flex-col gap-6"
        aria-busy={pending}
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <Card aria-labelledby="quote-check" className={warnings.length > 0 ? "border-warn" : undefined}>
          {heading("quote-check", t("warnings.title"))}
          {!preview.ok ? (
            <p className="font-semibold text-bad">
              {t("totals.cannot")} {problemText(preview.problem, preview.section, preview.line)}
            </p>
          ) : warnings.length === 0 ? (
            <p className="text-muted">{t("warnings.none")}</p>
          ) : (
            <ul className="flex list-disc flex-col gap-1 ps-5 text-ink">
              {warnings.map((w, i) => {
                const place = warningPlace(t, w, draft.sections);
                return (
                  <li key={i}>
                    {place ? <span className="font-semibold">{place}: </span> : null}
                    {warningText(t, w)}
                  </li>
                );
              })}
            </ul>
          )}
          <p className="mt-3 text-sm text-muted">{t("preview")}</p>
        </Card>

        <Card aria-labelledby="quote-about">
          {heading("quote-about", t("header.heading"))}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Box
              id="quote-title"
              label={t("header.title")}
              value={draft.title}
              onChange={(title) => {
                patch({ title });
              }}
              maxLength={200}
              wide="col-span-2"
            />
            <Box
              id="quote-reference"
              label={t("header.reference")}
              value={draft.reference}
              onChange={(reference) => {
                patch({ reference });
              }}
              maxLength={60}
            />
            <Box
              id="quote-plan-reference"
              label={t("header.planReference")}
              value={draft.planReference}
              onChange={(planReference) => {
                patch({ planReference });
              }}
              maxLength={60}
            />
            <Box
              id="quote-issue-date"
              label={t("header.issueDate")}
              value={draft.issueDate}
              onChange={(issueDate) => {
                patch({ issueDate });
              }}
              type="date"
            />
            <Box
              id="quote-valid-until"
              label={t("header.validUntil")}
              value={draft.validUntil}
              onChange={(validUntil) => {
                patch({ validUntil });
              }}
              type="date"
            />
            <Choice<Draft["rounding"]>
              id="quote-rounding"
              label={t("header.rounding")}
              value={draft.rounding}
              onChange={(rounding) => {
                patch({ rounding });
              }}
              options={[
                ["none", t("header.roundingNone")],
                ["unit", t("header.roundingUnit")],
              ]}
            />
            <DiscountFields
              id="quote-discount"
              label={t("discount.onQuote")}
              value={draft.discount}
              onChange={(discount) => {
                patch({ discount });
              }}
            />
            {typeof v.taxContext.supplierState === "string" ? (
              <Box
                id="quote-place"
                label={t("header.placeOfSupply")}
                value={draft.placeOfSupply}
                onChange={(placeOfSupply) => {
                  patch({ placeOfSupply });
                }}
                maxLength={40}
                aria-describedby="quote-place-hint"
                wide="col-span-2"
              />
            ) : null}
          </div>
          {typeof v.taxContext.supplierState === "string" ? (
            <p id="quote-place-hint" className="mt-2 text-sm text-muted">
              {t("header.placeOfSupplyHint")}
            </p>
          ) : null}
          <div className="mt-3">
            <Field label={t("header.notes")} htmlFor="quote-notes">
              <textarea
                id="quote-notes"
                value={draft.notes}
                onChange={(e) => {
                  patch({ notes: e.target.value });
                }}
                rows={3}
                maxLength={5000}
                className={`${inputClass} py-2`}
              />
            </Field>
          </div>
        </Card>

        {draft.sections.map((section, s) => {
          const name = section.title.trim() || t("sections.newTitle");
          const worked = result?.sections[s];
          const headingId = `qs-${section.key}`;
          return (
            <Card key={section.key} aria-labelledby={headingId}>
              <h2 id={headingId} className="sr-only">
                {name}
              </h2>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Box
                  id={`${headingId}-title`}
                  label={t("sections.title")}
                  value={section.title}
                  onChange={(title) => {
                    patchSection(s, (x) => ({ ...x, title }));
                  }}
                  maxLength={200}
                  wide="col-span-2"
                />
                <Box
                  id={`${headingId}-serial`}
                  label={t("sections.serial")}
                  value={section.serial}
                  onChange={(serial) => {
                    patchSection(s, (x) => ({ ...x, serial }));
                  }}
                  inputMode="numeric"
                  dir="ltr"
                  maxLength={5}
                />
                <DiscountFields
                  id={`${headingId}-discount`}
                  label={t("discount.onSection")}
                  value={section.discount}
                  onChange={(discount) => {
                    patchSection(s, (x) => ({ ...x, discount }));
                  }}
                />
              </div>
              {section.lines.length === 0 ? (
                <p className="mt-4 text-muted">{t("sections.empty")}</p>
              ) : (
                <ol className="mt-4 flex flex-col gap-3">
                  {section.lines.map((line, l) => {
                    const lineResult = worked?.lines[l];
                    return (
                      <LineFields
                        key={line.key}
                        line={line}
                        place={l + 1}
                        first={l === 0}
                        last={l === section.lines.length - 1}
                        // An unfinished line has no amount yet; its warning says what it lacks.
                        worked={
                          lineResult && !lineResult.missing
                            ? { measured: lineResult.measuredQuantity, amount: money(lineResult.amount) }
                            : null
                        }
                        warnings={warnings
                          .filter((w) => w.at?.section === s && w.at.line === l)
                          .map((w) => warningText(t, w))}
                        onChange={(next) => {
                          patchSection(s, (x) => ({
                            ...x,
                            lines: x.lines.map((y, i) => (i === l ? next : y)),
                          }));
                        }}
                        onMove={(by) => {
                          patchSection(s, (x) => ({ ...x, lines: moved(x.lines, l, by) }));
                        }}
                        onRemove={() => {
                          patchSection(s, (x) => ({ ...x, lines: x.lines.filter((_, i) => i !== l) }));
                        }}
                      />
                    );
                  })}
                </ol>
              )}
              {picker === section.key ? (
                <div className="mt-4">
                  <CataloguePicker
                    slug={slug}
                    on={draft.issueDate}
                    currency={v.currency}
                    headingId={`${headingId}-pick`}
                    onPick={(item) => {
                      addLine(s, lineFromItem(newKey(), item));
                    }}
                    onClose={() => {
                      setPicker(null);
                    }}
                  />
                </div>
              ) : null}
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={buttonClass("secondary")}
                    onClick={() => {
                      addLine(s, emptyLine(newKey()));
                    }}
                  >
                    {t("lines.add")}
                  </button>
                  {catalogue && picker !== section.key ? (
                    <button
                      type="button"
                      className={buttonClass("secondary")}
                      onClick={() => {
                        setPicker(section.key);
                      }}
                    >
                      {t("lines.addFromCatalogue")}
                    </button>
                  ) : null}
                </div>
                <p className="flex gap-3">
                  <span className="text-ink-soft">{t("sections.subtotal")}</span>
                  <span className="font-semibold text-ink">{worked ? money(worked.subtotal) : "–"}</span>
                </p>
              </div>
              <div className="mt-3 flex flex-wrap gap-1 border-t border-line pt-3">
                <button
                  type="button"
                  className={small}
                  disabled={s === 0}
                  aria-label={t("sections.moveUpLabel", { name })}
                  onClick={() => {
                    change((d) => ({ ...d, sections: moved(d.sections, s, -1) }));
                  }}
                >
                  {t("lines.moveUp")}
                </button>
                <button
                  type="button"
                  className={small}
                  disabled={s === draft.sections.length - 1}
                  aria-label={t("sections.moveDownLabel", { name })}
                  onClick={() => {
                    change((d) => ({ ...d, sections: moved(d.sections, s, 1) }));
                  }}
                >
                  {t("lines.moveDown")}
                </button>
                <button
                  type="button"
                  className={`${small} text-bad`}
                  aria-label={t("sections.removeLabel", { name })}
                  onClick={() => {
                    change((d) => ({ ...d, sections: d.sections.filter((_, i) => i !== s) }));
                  }}
                >
                  {t("sections.remove")}
                </button>
              </div>
            </Card>
          );
        })}
        <div>
          <button
            type="button"
            className={buttonClass("secondary")}
            onClick={() => {
              change((d) => ({
                ...d,
                sections: [
                  ...d.sections,
                  {
                    key: newKey(),
                    lineage: "",
                    title: "",
                    serial: "",
                    discount: { kind: "", value: "" },
                    lines: [],
                  },
                ],
              }));
            }}
          >
            {t("sections.add")}
          </button>
        </div>

        {templates.length > 0 ? (
          <Card aria-labelledby="quote-add-template">
            {heading("quote-add-template", tt("addFrom"))}
            <div className="flex flex-wrap items-end gap-3">
              <Choice
                id="quote-template"
                label={tt("choose")}
                value={template}
                onChange={(id) => {
                  setTemplate(id);
                  setAdding("idle");
                }}
                options={templates.map((x): [string, string] => [x.id, x.name])}
              />
              <button
                type="button"
                className={buttonClass("secondary")}
                disabled={adding === "loading"}
                aria-describedby="quote-template-hint"
                onClick={addTemplate}
              >
                {tt("add")}
              </button>
            </div>
            <p id="quote-template-hint" className="mt-2 text-sm text-muted">
              {tt("addHint")}
            </p>
            <p role="status" className="mt-1 text-sm font-semibold text-ink">
              {adding === "loading" ? tt("loading") : adding === "added" ? tt("added") : ""}
              {adding === "failed" ? tt("failed") : ""}
            </p>
          </Card>
        ) : null}

        <Card aria-labelledby="quote-totals" className="max-w-xl">
          {heading("quote-totals", t("totals.title"))}
          {result ? (
            <dl className="flex flex-col gap-1.5">
              {(
                [
                  hasDiscount ? [t("totals.gross"), money(result.gross)] : null,
                  hasDiscount
                    ? [
                        t("totals.discount", { percent: result.discountPercent }),
                        money({ minor: -result.discount.minor }),
                      ]
                    : null,
                  [taxOnTop ? t("totals.totalBeforeTax") : t("totals.total"), money(result.total)],
                  ...(taxOnTop
                    ? (result.tax?.groups ?? []).flatMap((g) =>
                        g.components.map((c) => [
                          `${t.has(`taxNames.${c.name}`) ? t(`taxNames.${c.name}`) : c.name} ${c.rate}%`,
                          money(c.amount),
                        ]),
                      )
                    : []),
                  taxOnTop ? [t("totals.payable"), money(result.payable)] : null,
                  result.payableRoundingDifference.minor !== 0n
                    ? [t("totals.rounding"), money(result.payableRoundingDifference)]
                    : null,
                ] as ([string, string] | null)[]
              )
                .filter((row): row is [string, string] => row !== null)
                .map(([label, value], i) => (
                  <div key={i} className="flex justify-between gap-6">
                    <dt className="text-ink-soft">{label}</dt>
                    <dd className="text-ink">{value}</dd>
                  </div>
                ))}
              <div className="mt-1 flex justify-between gap-6 border-t border-line pt-2">
                <dt className="font-bold text-ink">{t("totals.payableRounded")}</dt>
                <dd className="font-bold text-ink">{money(result.payableRounded)}</dd>
              </div>
            </dl>
          ) : (
            <p className="text-muted">{t("totals.cannot")}</p>
          )}
          {result?.tax?.pricesIncludeTax ? (
            <p className="mt-2 text-sm text-muted">{t("totals.inclusive")}</p>
          ) : null}
          {result?.tax?.beta ? (
            <p className="mt-2 text-sm font-semibold text-warn">{t("totals.beta")}</p>
          ) : null}
          {aboveLimit ? (
            <p className="mt-2 text-sm font-semibold text-warn">
              {t("approval.needed", { percent: result.discountPercent, limit })}
            </p>
          ) : null}
        </Card>

        <Card aria-labelledby="quote-schedule">
          {heading("quote-schedule", t("schedule.title"))}
          {draft.schedule.length === 0 ? <p className="text-muted">{t("schedule.none")}</p> : null}
          <ol className="flex flex-col gap-3">
            {draft.schedule.map((m, i) => (
              <li key={m.key} className="grid grid-cols-2 items-end gap-3 sm:grid-cols-6">
                <Box
                  id={`qm-${m.key}-label`}
                  label={t("schedule.label")}
                  value={m.label}
                  onChange={(label) => {
                    patch({ schedule: draft.schedule.map((x, j) => (j === i ? { ...x, label } : x)) });
                  }}
                  maxLength={200}
                  wide="col-span-2 sm:col-span-3"
                />
                <Box
                  id={`qm-${m.key}-percent`}
                  label={t("schedule.percent")}
                  value={m.percent}
                  onChange={(percent) => {
                    patch({ schedule: draft.schedule.map((x, j) => (j === i ? { ...x, percent } : x)) });
                  }}
                  {...NUMBER}
                />
                <p className="flex min-h-11 items-center text-ink">{milestone(i) ?? "–"}</p>
                <button
                  type="button"
                  className={`${small} text-bad`}
                  aria-label={t("schedule.removeLabel", { name: m.label.trim() || t("schedule.newLabel") })}
                  onClick={() => {
                    patch({ schedule: draft.schedule.filter((_, j) => j !== i) });
                  }}
                >
                  {t("schedule.remove")}
                </button>
              </li>
            ))}
          </ol>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              className={buttonClass("secondary")}
              onClick={() => {
                patch({ schedule: [...draft.schedule, { key: newKey(), label: "", percent: "" }] });
              }}
            >
              {t("schedule.add")}
            </button>
            <button
              type="button"
              className={buttonClass("ghost")}
              onClick={() => {
                patch({
                  schedule: [
                    { key: newKey(), label: t("schedule.advance"), percent: "60" },
                    { key: newKey(), label: t("schedule.dispatch"), percent: "30" },
                    { key: newKey(), label: t("schedule.completion"), percent: "10" },
                  ],
                });
              }}
            >
              {t("schedule.template")}
            </button>
          </div>
        </Card>

        <Card aria-labelledby="quote-materials">
          {heading("quote-materials", t("materials.title"))}
          {draft.materials.length === 0 ? <p className="text-muted">{t("materials.none")}</p> : null}
          <ol className="flex flex-col gap-3">
            {draft.materials.map((m, i) => (
              <li key={m.key} className="grid grid-cols-2 items-end gap-3 sm:grid-cols-6">
                <Box
                  id={`qx-${m.key}-label`}
                  label={t("materials.label")}
                  value={m.label}
                  onChange={(label) => {
                    patch({ materials: draft.materials.map((x, j) => (j === i ? { ...x, label } : x)) });
                  }}
                  maxLength={200}
                  wide="col-span-2"
                />
                <Box
                  id={`qx-${m.key}-value`}
                  label={t("materials.value")}
                  value={m.value}
                  onChange={(value) => {
                    patch({ materials: draft.materials.map((x, j) => (j === i ? { ...x, value } : x)) });
                  }}
                  maxLength={300}
                  wide="col-span-2 sm:col-span-3"
                />
                <button
                  type="button"
                  className={`${small} text-bad`}
                  aria-label={t("materials.removeLabel", { name: m.label.trim() || t("materials.label") })}
                  onClick={() => {
                    patch({ materials: draft.materials.filter((_, j) => j !== i) });
                  }}
                >
                  {t("materials.remove")}
                </button>
              </li>
            ))}
          </ol>
          <div className="mt-4">
            <button
              type="button"
              className={buttonClass("secondary")}
              onClick={() => {
                patch({ materials: [...draft.materials, { key: newKey(), label: "", value: "" }] });
              }}
            >
              {t("materials.add")}
            </button>
          </div>
        </Card>

        <Card aria-labelledby="quote-terms">
          {heading("quote-terms", t("terms.title"))}
          {draft.terms.length === 0 ? <p className="text-muted">{t("terms.none")}</p> : null}
          <ol className="flex flex-col gap-4">
            {draft.terms.map((g, i) => (
              <li key={g.key} className="flex flex-col gap-3">
                <Box
                  id={`qt-${g.key}-heading`}
                  label={t("terms.heading")}
                  value={g.heading}
                  onChange={(text) => {
                    patch({ terms: draft.terms.map((x, j) => (j === i ? { ...x, heading: text } : x)) });
                  }}
                  maxLength={120}
                />
                <Field label={t("terms.items")} htmlFor={`qt-${g.key}-items`}>
                  <textarea
                    id={`qt-${g.key}-items`}
                    value={g.items}
                    onChange={(e) => {
                      const items = e.target.value;
                      patch({ terms: draft.terms.map((x, j) => (j === i ? { ...x, items } : x)) });
                    }}
                    rows={5}
                    className={`${inputClass} py-2`}
                  />
                </Field>
                <div>
                  <button
                    type="button"
                    className={`${small} text-bad`}
                    aria-label={t("terms.removeLabel", { name: g.heading.trim() || t("terms.newHeading") })}
                    onClick={() => {
                      patch({ terms: draft.terms.filter((_, j) => j !== i) });
                    }}
                  >
                    {t("terms.remove")}
                  </button>
                </div>
              </li>
            ))}
          </ol>
          <div className="mt-4">
            <button
              type="button"
              className={buttonClass("secondary")}
              onClick={() => {
                patch({ terms: [...draft.terms, { key: newKey(), heading: "", items: "" }] });
              }}
            >
              {t("terms.add")}
            </button>
          </div>
        </Card>

        <div className="flex flex-wrap items-center gap-4">
          <button type="submit" className={buttonClass("primary")} disabled={pending}>
            {pending ? t("saving") : t("save")}
          </button>
          {note?.kind === "error" ? (
            <p role="alert" className="rounded-lg bg-bad-tint p-3 text-sm font-semibold text-bad">
              {problemText(note.problem, note.section, note.line)}
            </p>
          ) : (
            <p role="status" className="text-sm text-muted">
              {note?.kind === "saved" && !dirty ? t("saved") : dirty ? t("unsaved") : ""}
            </p>
          )}
        </div>
        {unfinished ? <p className="text-sm text-ink-soft">{t("incompleteNote")}</p> : null}
      </form>
      <QuoteSteps
        slug={slug}
        quoteId={quote.id}
        versionNo={v.versionNo}
        actions={quote.actions}
        blocked={dirty || pending}
      />
    </div>
  );
}
