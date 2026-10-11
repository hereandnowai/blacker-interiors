"use client";

import { formatMoney } from "@designos/i18n/money";
import type { Locale } from "@designos/i18n/locales";
import { buttonClass, Card, inputClass } from "@designos/ui";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { solvePow, type PowChallenge } from "@/lib/pow-solver";

/** A visit as the server sees it (the API's `intakeView`). */
export interface VisitView {
  id: string;
  step: "plan" | "preparing" | "ready" | "reading" | "rooms" | "details" | "done";
  ai: boolean;
  byHand: string | null;
  rooms: { rows: RoomRow[]; unsure: number[]; from: "ai" | "typed" | null } | null;
  budget: { currency: string; total: { from: number; to: number } | null } | null;
  deck: { status: "pending" | "ready" | "failed" } | null;
}
interface RoomRow {
  name: string;
  type: string;
  width: string;
  length: string;
}
export interface PlanStartConfig {
  workspace: string;
  ai: boolean;
  roomTypes: string[];
  styles: { key: string; palette: string[] }[];
  tiers: string[];
  lengthUnit: "mm" | "cm" | "m" | "in" | "ft";
  currency: string;
}
interface Problem {
  index: number;
  field: "name" | "type" | "width" | "length";
  code: string;
}

const POLL_MS = 1_500;
const MAX_BYTES = 10_000_000;
const EMPTY: RoomRow = { name: "", type: "bedroom", width: "", length: "" };
const WHYS = ["missing", "too_long", "unknown_type", "not_a_length", "too_small", "too_large"];

/**
 * "Send your plan, get a first proposal": the public page of a workspace (PRD 8, the self-serve generator;
 * Phase 3 S14). One step at a time: the notice about AI, the plan (with the edges cut away) or the rooms typed
 * by hand, the rooms to check, a look and a budget and who the visitor is, and at the end a range and the deck.
 * The server says where the visit stands; this only shows it and sends what the visitor does. The visit's secret
 * is in a cookie this script cannot read. Wherever AI is not used, the same page goes on with typed rooms.
 */
export function PlanStart({
  slug,
  locale,
  config,
  initial,
  labels,
}: {
  slug: string;
  locale: Locale;
  config: PlanStartConfig;
  initial: VisitView | null;
  /** Words from other parts of the app: the kinds of room, the styles and the budget tiers. */
  labels: {
    roomTypes: Record<string, string>;
    styles: Record<string, string>;
    tiers: Record<string, string>;
  };
}) {
  const t = useTranslations("planStart");
  const [view, setView] = useState<VisitView | null>(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [typing, setTyping] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const proof = useRef<Promise<string> | null>(null);
  const asked = useRef<string | null>(null);

  const call = useCallback(
    async (
      path: string,
      init: { method?: string; headers?: Record<string, string>; body?: BodyInit } = {},
    ): Promise<{ status: number; body: unknown }> => {
      try {
        const response = await fetch(`/start/${slug}/${path}`, {
          cache: "no-store",
          ...(init.method ? { method: init.method } : {}),
          ...(init.body === undefined ? {} : { body: init.body }),
          headers: { "x-designos-visit": "1", ...(init.headers ?? {}) },
        });
        let body: unknown = {};
        try {
          body = await response.json();
        } catch {
          body = {};
        }
        return { status: response.status, body };
      } catch {
        return { status: 0, body: {} };
      }
    },
    [slug],
  );
  /** Takes the server's answer: the visit as it stands now, or what went wrong, in words. */
  const take = useCallback((result: { status: number; body: unknown }, okStatus: number[]): boolean => {
    if (okStatus.includes(result.status)) {
      setView(result.body as VisitView);
      setError(null);
      return true;
    }
    const code = (result.body as { error?: { code?: string } }).error?.code ?? "";
    if (result.status === 404) {
      setView(null);
      setError("expired");
    } else if (result.status === 429) setError("rateLimited");
    else if (code === "captcha_failed") setError("captcha");
    else if (code === "invalid_phone") setError("phone");
    else if (code === "file_kind") setError("fileKind");
    else setError("generic");
    return false;
  }, []);

  // The proof that a person is there is worked out while the notice is being read.
  useEffect(() => {
    if (view !== null) return;
    const abort = new AbortController();
    proof.current = fetch(`/start/${slug}/challenge`, { signal: abort.signal, cache: "no-store" })
      .then((response) => {
        if (!response.ok) throw new Error(`challenge ${String(response.status)}`);
        return response.json() as Promise<PowChallenge>;
      })
      .then((challenge) => solvePow(challenge, abort.signal));
    proof.current.catch(() => undefined);
    return () => {
      abort.abort();
    };
  }, [slug, view]);

  // While the plan is being covered or read, and while the deck is being printed, the page asks again.
  const step = view?.step ?? null;
  const waiting = step === "preparing" || step === "ready" || step === "reading";
  const printing = step === "done" && view?.deck?.status === "pending";
  useEffect(() => {
    if (!view || !(waiting || printing)) return;
    const timer = setTimeout(() => {
      void (async () => {
        // Covered and ready: ask once for it to be read.
        if (view.step === "ready" && asked.current !== view.id) {
          asked.current = view.id;
          take(await call("read", { method: "POST" }), [202]);
          return;
        }
        take(await call("visit"), [200]);
      })();
    }, POLL_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [view, waiting, printing, call, take]);

  // A new step is announced by moving to its heading.
  const shown = view === null ? "notice" : waiting ? "waiting" : step === "plan" && typing ? "rooms" : step;
  useEffect(() => {
    heading.current?.focus();
  }, [shown]);

  const start = async (consent: "granted" | "declined"): Promise<void> => {
    setBusy("start");
    setError(null);
    try {
      const captcha = await (proof.current ?? Promise.reject(new Error("no challenge")));
      setTyping(consent === "declined");
      take(
        await call("visit", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ captcha, consent, locale }),
        }),
        [200],
      );
    } catch {
      setError("captcha");
    } finally {
      setBusy(null);
    }
  };

  const message = error ? (
    <p role="alert" className="rounded-lg bg-bad-tint p-3 text-sm font-semibold text-bad">
      {t(`errors.${error}`)}
    </p>
  ) : null;
  const title = (text: string) => (
    <h2 ref={heading} tabIndex={-1} className="text-lg font-bold text-ink outline-none">
      {text}
    </h2>
  );

  if (view === null)
    return (
      <Card className="flex flex-col gap-4">
        {title(t("notice.heading"))}
        {message}
        {config.ai ? (
          <>
            <p className="text-ink-soft">{t("notice.withAi")}</p>
            <p className="text-ink-soft">{t("notice.covered")}</p>
            <p className="font-semibold text-ink">{t("notice.choice")}</p>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                className={buttonClass("primary")}
                disabled={busy !== null}
                onClick={() => void start("granted")}
              >
                {t("notice.accept")}
              </button>
              <button
                type="button"
                className={buttonClass("secondary")}
                disabled={busy !== null}
                onClick={() => void start("declined")}
              >
                {t("notice.decline")}
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="text-ink-soft">{t("notice.withoutAi")}</p>
            <div>
              <button
                type="button"
                className={buttonClass("primary")}
                disabled={busy !== null}
                onClick={() => void start("declined")}
              >
                {t("notice.start")}
              </button>
            </div>
          </>
        )}
        <p role="status" className="text-sm text-muted">
          {busy === "start" ? t("notice.checking") : ""}
        </p>
      </Card>
    );

  if (waiting)
    return (
      <Card className="flex flex-col gap-4">
        {title(t("plan.heading"))}
        <p role="status" className="font-semibold text-ink">
          {t(step === "reading" ? "waiting.reading" : "waiting.preparing")}
        </p>
      </Card>
    );

  if (step === "plan" && !typing && view.ai)
    return (
      <PlanPicker
        title={title(t("plan.heading"))}
        message={message}
        busy={busy !== null}
        onType={() => {
          setError(null);
          setTyping(true);
        }}
        onSend={async (file, crop) => {
          setBusy("sending");
          asked.current = null;
          take(
            await call("plan", {
              method: "POST",
              headers: { "content-type": file.type, ...(crop ? { "x-crop": JSON.stringify(crop) } : {}) },
              body: file,
            }),
            [202],
          );
          setBusy(null);
        }}
      />
    );

  if (step === "plan" || step === "rooms")
    return (
      <RoomsForm
        key={`${view.id}:${step}:${String(view.rooms?.rows.length ?? 0)}`}
        title={title(t("rooms.heading"))}
        message={message}
        intro={view.rooms ? t("rooms.read") : view.byHand ? t("rooms.byHand") : t("rooms.typed")}
        hint={t("rooms.hint", { unit: t(`units.${config.lengthUnit}`) })}
        rows={view.rooms?.rows ?? []}
        unsure={view.rooms?.unsure ?? []}
        roomTypes={config.roomTypes}
        typeLabels={labels.roomTypes}
        busy={busy !== null}
        onSave={async (rows) => {
          setBusy("rooms");
          const result = await call("rooms", {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ rooms: rows }),
          });
          setBusy(null);
          const failed = result.body as { error?: { code?: string; details?: Problem[] } };
          if (result.status === 400 && failed.error?.code === "room_list_invalid") {
            setError(null);
            return failed.error.details ?? [];
          }
          take(result, [200]);
          return [];
        }}
      />
    );

  if (step === "details")
    return (
      <DetailsForm
        title={title(t("details.heading"))}
        message={message}
        config={config}
        labels={labels}
        busy={busy !== null}
        onMissing={() => {
          setError("required");
        }}
        onFinish={async (details) => {
          setBusy("finish");
          take(
            await call("finish", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(details),
            }),
            [200],
          );
          setBusy(null);
        }}
      />
    );

  const total = view.budget?.total ?? null;
  const currency = view.budget?.currency ?? config.currency;
  return (
    <Card className="flex flex-col gap-4">
      {title(t("done.heading"))}
      <p
        className="text-xl font-bold text-ink"
        data-range={total ? `${String(total.from)}-${String(total.to)}` : ""}
      >
        {total
          ? t("done.range", {
              from: formatMoney(total.from, currency, locale),
              to: formatMoney(total.to, currency, locale),
            })
          : t("done.noRange")}
      </p>
      <p className="text-ink-soft">{t("done.notQuote")}</p>
      <div role="status">
        {view.deck?.status === "ready" ? (
          <a href={`/start/${slug}/deck`} className={buttonClass("primary")}>
            {t("done.download")}
          </a>
        ) : view.deck?.status === "failed" ? (
          <p className="font-semibold text-ink">{t("done.failed")}</p>
        ) : (
          <p className="font-semibold text-ink">{t("done.making")}</p>
        )}
      </div>
      <p className="text-ink-soft">{t("done.next")}</p>
    </Card>
  );
}

/** Choosing the picture and cutting its edges away. The preview is drawn on a canvas from the file itself. */
function PlanPicker({
  title,
  message,
  busy,
  onSend,
  onType,
}: {
  title: React.ReactNode;
  message: React.ReactNode;
  busy: boolean;
  onSend: (
    file: File,
    crop: { left: number; top: number; width: number; height: number } | null,
  ) => Promise<void>;
  onType: () => void;
}) {
  const t = useTranslations("planStart");
  const [file, setFile] = useState<File | null>(null);
  const [problem, setProblem] = useState<"tooLarge" | "notPicture" | null>(null);
  const [cut, setCut] = useState({ left: 0, right: 0, top: 0, bottom: 0 });
  const [shownPreview, setShownPreview] = useState(true);
  const canvas = useRef<HTMLCanvasElement>(null);
  const bitmap = useRef<ImageBitmap | null>(null);

  const draw = useCallback(() => {
    const target = canvas.current;
    const picture = bitmap.current;
    const pen = target?.getContext("2d");
    if (!target || !picture || !pen) return;
    const scale = Math.min(1, 640 / picture.width);
    target.width = Math.round(picture.width * scale);
    target.height = Math.round(picture.height * scale);
    pen.drawImage(picture, 0, 0, target.width, target.height);
    // What is cut away is greyed over; the kept part is framed.
    const x = (cut.left / 100) * target.width;
    const y = (cut.top / 100) * target.height;
    const w = target.width - x - (cut.right / 100) * target.width;
    const h = target.height - y - (cut.bottom / 100) * target.height;
    pen.fillStyle = "rgba(40,40,40,0.6)";
    pen.fillRect(0, 0, target.width, y);
    pen.fillRect(0, y + h, target.width, target.height - y - h);
    pen.fillRect(0, y, x, h);
    pen.fillRect(x + w, y, target.width - x - w, h);
    pen.strokeStyle = "#c8553d";
    pen.lineWidth = 3;
    pen.strokeRect(x + 1.5, y + 1.5, Math.max(w - 3, 1), Math.max(h - 3, 1));
  }, [cut]);
  useEffect(() => {
    draw();
  }, [draw, file]);

  const choose = async (chosen: File | null): Promise<void> => {
    setProblem(null);
    bitmap.current = null;
    setCut({ left: 0, right: 0, top: 0, bottom: 0 });
    if (!chosen) {
      setFile(null);
      return;
    }
    if (chosen.type !== "image/jpeg" && chosen.type !== "image/png") {
      setFile(null);
      setProblem("notPicture");
      return;
    }
    if (chosen.size > MAX_BYTES) {
      setFile(null);
      setProblem("tooLarge");
      return;
    }
    try {
      bitmap.current = await createImageBitmap(chosen);
      setShownPreview(true);
    } catch {
      // A browser that cannot draw it can still send it.
      setShownPreview(false);
    }
    setFile(chosen);
  };
  const side = (name: "left" | "right" | "top" | "bottom", label: string) => (
    <div className="flex flex-col gap-1">
      <label htmlFor={`cut-${name}`} className="text-sm font-semibold text-ink">
        {label}
      </label>
      <input
        id={`cut-${name}`}
        type="number"
        min={0}
        max={45}
        step={1}
        value={cut[name]}
        onChange={(event) => {
          const value = Math.min(45, Math.max(0, Math.round(Number(event.target.value) || 0)));
          setCut((before) => ({ ...before, [name]: value }));
        }}
        className={`${inputClass} w-28`}
      />
    </div>
  );
  const cropped = cut.left + cut.right + cut.top + cut.bottom > 0;

  return (
    <Card className="flex flex-col gap-4">
      {title}
      {message}
      <div className="flex flex-col gap-1">
        <label htmlFor="plan-file" className="text-sm font-semibold text-ink">
          {t("plan.choose")}
        </label>
        <input
          id="plan-file"
          type="file"
          accept="image/jpeg,image/png"
          onChange={(event) => void choose(event.target.files?.[0] ?? null)}
          className={inputClass}
        />
        {problem ? (
          <p role="alert" className="text-sm font-semibold text-bad">
            {t(`plan.${problem}`)}
          </p>
        ) : null}
      </div>
      {file ? (
        <fieldset className="flex flex-col gap-3">
          <legend className="font-semibold text-ink">{t("plan.cropHeading")}</legend>
          <p className="text-sm text-muted">{t("plan.cropHint")}</p>
          {shownPreview ? (
            <canvas
              ref={canvas}
              role="img"
              aria-label={t("plan.preview")}
              className="max-w-full rounded border border-line"
            />
          ) : (
            <p className="text-sm text-muted">{t("plan.noPreview")}</p>
          )}
          <div className="flex flex-wrap gap-3">
            {side("left", t("plan.cutLeft"))}
            {side("right", t("plan.cutRight"))}
            {side("top", t("plan.cutTop"))}
            {side("bottom", t("plan.cutBottom"))}
          </div>
        </fieldset>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          className={buttonClass("primary")}
          disabled={busy || !file}
          onClick={() => {
            if (!file) return;
            void onSend(
              file,
              cropped
                ? {
                    left: cut.left / 100,
                    top: cut.top / 100,
                    width: (100 - cut.left - cut.right) / 100,
                    height: (100 - cut.top - cut.bottom) / 100,
                  }
                : null,
            );
          }}
        >
          {t("plan.send")}
        </button>
        <button type="button" className={buttonClass("secondary")} disabled={busy} onClick={onType}>
          {t("plan.typeInstead")}
        </button>
      </div>
      <p role="status" className="text-sm text-muted">
        {busy ? t("waiting.sending") : ""}
      </p>
    </Card>
  );
}

/** The rooms to check or to type: a name, a kind and two sizes each. What the server cannot read is said by line. */
function RoomsForm({
  title,
  message,
  intro,
  hint,
  rows: given,
  unsure,
  roomTypes,
  typeLabels,
  busy,
  onSave,
}: {
  title: React.ReactNode;
  message: React.ReactNode;
  intro: string;
  hint: string;
  rows: RoomRow[];
  unsure: number[];
  roomTypes: string[];
  typeLabels: Record<string, string>;
  busy: boolean;
  onSave: (rows: RoomRow[]) => Promise<Problem[]>;
}) {
  const t = useTranslations("planStart");
  const [rows, setRows] = useState<RoomRow[]>(given.length > 0 ? given : [{ ...EMPTY }]);
  const [marked, setMarked] = useState<number[]>(unsure);
  const [problems, setProblems] = useState<Problem[]>([]);
  const change = (index: number, patch: Partial<RoomRow>): void => {
    setRows((before) => before.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };
  const wrong = (index: number, field: Problem["field"]): boolean =>
    problems.some((p) => p.index === index && p.field === field);

  return (
    <Card className="flex flex-col gap-4">
      {title}
      {message}
      <p className="text-ink-soft">{intro}</p>
      <p className="text-sm text-muted">{hint}</p>
      {problems.length > 0 ? (
        <div role="alert" className="rounded-lg bg-bad-tint p-3 text-sm text-bad">
          <ul className="list-disc ps-5">
            {problems.map((p) => (
              <li key={`${String(p.index)}:${p.field}`}>
                {t("rooms.problem", {
                  n: p.index + 1,
                  field: t(`rooms.fields.${p.field}`),
                  why: t(`rooms.whys.${WHYS.includes(p.code) ? p.code : "missing"}`),
                })}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {rows.map((row, index) => {
        const n = index + 1;
        const id = (field: string): string => `room-${String(n)}-${field}`;
        return (
          <fieldset key={index} className="flex flex-col gap-2 rounded-lg border border-line p-3">
            <legend className="px-1 font-semibold text-ink">{t("rooms.room", { n })}</legend>
            {marked.includes(index) ? (
              <p className="text-sm font-semibold text-warn" data-check={n}>
                {t("rooms.check")}
              </p>
            ) : null}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1">
                <label htmlFor={id("name")} className="text-sm font-semibold text-ink">
                  {t("rooms.name")}
                </label>
                <input
                  id={id("name")}
                  value={row.name}
                  maxLength={120}
                  autoComplete="off"
                  aria-invalid={wrong(index, "name")}
                  onChange={(event) => {
                    change(index, { name: event.target.value });
                  }}
                  className={inputClass}
                />
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor={id("type")} className="text-sm font-semibold text-ink">
                  {t("rooms.kind")}
                </label>
                <select
                  id={id("type")}
                  value={row.type}
                  onChange={(event) => {
                    change(index, { type: event.target.value });
                  }}
                  className={inputClass}
                >
                  {roomTypes.map((type) => (
                    <option key={type} value={type}>
                      {typeLabels[type] ?? type}
                    </option>
                  ))}
                </select>
              </div>
              {(["width", "length"] as const).map((field) => (
                <div key={field} className="flex flex-col gap-1">
                  <label htmlFor={id(field)} className="text-sm font-semibold text-ink">
                    {t(`rooms.${field}`)}
                  </label>
                  <input
                    id={id(field)}
                    value={row[field]}
                    maxLength={40}
                    dir="ltr"
                    autoComplete="off"
                    aria-invalid={wrong(index, field)}
                    onChange={(event) => {
                      change(index, { [field]: event.target.value });
                    }}
                    className={inputClass}
                  />
                </div>
              ))}
            </div>
            {rows.length > 1 ? (
              <div>
                <button
                  type="button"
                  className={buttonClass("secondary")}
                  onClick={() => {
                    setRows((before) => before.filter((_, i) => i !== index));
                    setMarked((before) =>
                      before.filter((i) => i !== index).map((i) => (i > index ? i - 1 : i)),
                    );
                    setProblems([]);
                  }}
                >
                  {t("rooms.remove", { n })}
                </button>
              </div>
            ) : null}
          </fieldset>
        );
      })}
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          className={buttonClass("secondary")}
          disabled={rows.length >= 40}
          onClick={() => {
            setRows((before) => [...before, { ...EMPTY }]);
          }}
        >
          {t("rooms.add")}
        </button>
        <button
          type="button"
          className={buttonClass("primary")}
          disabled={busy}
          onClick={() => {
            // Empty fields are named here; everything else is the server's to say.
            const missing: Problem[] = rows.flatMap((row, index) =>
              (["name", "width", "length"] as const)
                .filter((field) => row[field].trim() === "")
                .map((field) => ({ index, field, code: "missing" })),
            );
            if (missing.length > 0) {
              setProblems(missing);
              return;
            }
            void onSave(rows.map((row) => ({ ...row, name: row.name.trim() }))).then(setProblems);
          }}
        >
          {t("rooms.save")}
        </button>
      </div>
    </Card>
  );
}

/** The look, the budget tier and who the visitor is. */
function DetailsForm({
  title,
  message,
  config,
  labels,
  busy,
  onFinish,
  onMissing,
}: {
  title: React.ReactNode;
  message: React.ReactNode;
  config: PlanStartConfig;
  labels: { styles: Record<string, string>; tiers: Record<string, string> };
  busy: boolean;
  onFinish: (details: Record<string, unknown>) => Promise<void>;
  onMissing: () => void;
}) {
  const t = useTranslations("planStart");
  const [style, setStyle] = useState(config.styles[0]?.key ?? "");
  const [tier, setTier] = useState(config.tiers.includes("standard") ? "standard" : (config.tiers[0] ?? ""));
  const [who, setWho] = useState({ name: "", phone: "", email: "", city: "" });
  const [marketing, setMarketing] = useState(false);
  const text = (name: keyof typeof who, label: string, extra: Record<string, unknown> = {}) => (
    <div className="flex flex-col gap-1">
      <label htmlFor={`who-${name}`} className="text-sm font-semibold text-ink">
        {label}
      </label>
      <input
        id={`who-${name}`}
        value={who[name]}
        onChange={(event) => {
          setWho((before) => ({ ...before, [name]: event.target.value }));
        }}
        className={inputClass}
        {...extra}
      />
    </div>
  );
  return (
    <Card className="flex flex-col gap-4">
      {title}
      {message}
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 font-semibold text-ink">{t("details.style")}</legend>
        {config.styles.map((one) => (
          <label key={one.key} className="flex min-h-11 items-center gap-3">
            <input
              type="radio"
              name="style"
              value={one.key}
              checked={style === one.key}
              onChange={() => {
                setStyle(one.key);
              }}
              className="size-5"
            />
            <span className="font-semibold text-ink">{labels.styles[one.key] ?? one.key}</span>
            <span className="flex gap-1" aria-hidden="true">
              {one.palette.map((colour) => (
                <span
                  key={colour}
                  className="inline-block size-5 rounded-sm border border-line"
                  style={{ backgroundColor: /^#[0-9a-f]{6}$/i.test(colour) ? colour : "#ffffff" }}
                />
              ))}
            </span>
          </label>
        ))}
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 font-semibold text-ink">{t("details.tier")}</legend>
        {config.tiers.map((one) => (
          <label key={one} className="flex min-h-11 items-center gap-3">
            <input
              type="radio"
              name="tier"
              value={one}
              checked={tier === one}
              onChange={() => {
                setTier(one);
              }}
              className="size-5"
            />
            <span className="font-semibold text-ink">{labels.tiers[one] ?? one}</span>
          </label>
        ))}
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        {text("name", t("details.name"), { maxLength: 120, autoComplete: "name", required: true })}
        {text("phone", t("details.phone"), {
          maxLength: 30,
          inputMode: "tel",
          autoComplete: "tel",
          dir: "ltr",
          required: true,
        })}
        {text("email", t("details.email"), {
          maxLength: 254,
          inputMode: "email",
          autoComplete: "email",
          dir: "ltr",
        })}
        {text("city", t("details.city"), { maxLength: 80, autoComplete: "address-level2" })}
      </div>
      <label className="flex min-h-11 items-start gap-3">
        <input
          type="checkbox"
          checked={marketing}
          onChange={(event) => {
            setMarketing(event.target.checked);
          }}
          className="mt-1 size-5"
        />
        <span className="text-ink-soft">{t("details.marketing")}</span>
      </label>
      <div>
        <button
          type="button"
          className={buttonClass("primary")}
          disabled={busy}
          onClick={() => {
            if (who.name.trim() === "" || who.phone.trim() === "") {
              onMissing();
              return;
            }
            void onFinish({
              style,
              budgetTier: tier,
              name: who.name.trim(),
              phone: who.phone.trim(),
              ...(who.email.trim() === "" ? {} : { email: who.email.trim() }),
              ...(who.city.trim() === "" ? {} : { city: who.city.trim() }),
              marketingConsent: marketing,
            });
          }}
        >
          {t("details.finish")}
        </button>
      </div>
    </Card>
  );
}
