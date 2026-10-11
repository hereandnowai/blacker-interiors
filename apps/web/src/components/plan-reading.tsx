"use client";

import { buttonClass, focusRing, inputClass } from "@designos/ui";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { PlanRoomsForm } from "@/components/plan-rooms-form";
import {
  coverPlanReading,
  planReadingState,
  readPlanReading,
  startPlanReading,
  type CoverBox,
  type PlanReading as Reading,
  type ReadingResult,
} from "@/lib/plan-reading-actions";

/** Whether AI can be asked here, how this person answered the notice, and whether their role may use AI. */
export interface AiForReading {
  available: boolean;
  consent: "granted" | "declined" | "none";
  canUse: boolean;
}

const POLL_MS = 1_500;
const POLL_TIMES = 80;
const CUT_MAX = 45;
const BY_HAND = [
  "consent_declined",
  "allowance_used",
  "all_failed",
  "ai_not_enabled",
  "policy_off",
  "ai_not_set_up",
  "picture_missing",
  "invalid_answer",
  "not_a_picture",
  "covering_off",
] as const;
const ERRORS = ["signIn", "covering_off", "no_picture", "reading_wrong_state", "queue_unavailable"] as const;

const within = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));
const percent = (text: string, high: number): number => {
  const value = Number(text);
  return Number.isFinite(value) ? within(Math.round(value), 0, high) : 0;
};

/**
 * Reading the rooms from a plan's drawing, for the firm's own people (Phase 3 S12 and S13). Step by step: keep
 * only the drawing; personal details on it are found and covered on our own server; a person looks at what is
 * covered and may cover more or less; only then may the covered copy be read by AI; what comes back is a room
 * list that a person checks and corrects before it becomes the plan. Without AI the steps up to the covered copy
 * still work, and the rooms are typed by hand.
 */
export function PlanReading({
  slug,
  projectId,
  planId,
  planName,
  page,
  pictureUrl,
  canWrite,
  ai,
  roomTypes,
  initial,
}: {
  slug: string;
  projectId: string;
  planId: string;
  planName: string;
  /** The plan page's own address: the reading's pictures live under it. */
  page: string;
  /** The drawing as it was added to the plan. */
  pictureUrl: string;
  canWrite: boolean;
  ai: AiForReading;
  roomTypes: string[];
  initial: Reading | null;
}) {
  const t = useTranslations("planReading");
  const [reading, setReading] = useState<Reading | null>(initial);
  const [fresh, setFresh] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);

  const take = (result: ReadingResult): void => {
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      return;
    }
    setProblem(null);
    setSlow(false);
    setFresh(false);
    setReading(result.reading);
  };

  // While our server covers the drawing, or AI reads it, ask now and then how far it is.
  const status = reading?.status;
  useEffect(() => {
    if (status !== "waiting" && status !== "reading") return;
    let stopped = false;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = async (): Promise<void> => {
      tries += 1;
      const result = await planReadingState({ slug, planId });
      if (stopped) return;
      if (!result.ok) {
        setProblem(result.problem);
        return;
      }
      if (result.reading?.status !== status) {
        setReading(result.reading);
        return;
      }
      if (tries >= POLL_TIMES) {
        setSlow(true);
        return;
      }
      timer = setTimeout(() => void look(), POLL_MS);
    };
    timer = setTimeout(() => void look(), POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [status, slug, planId]);

  const again = canWrite ? (
    <div>
      <button
        type="button"
        className={buttonClass("ghost")}
        onClick={() => {
          setProblem(null);
          setFresh(true);
        }}
      >
        {t("again")}
      </button>
    </div>
  ) : null;

  const alert = problem ? (
    <p role="alert" className="rounded-lg bg-bad-tint p-3 text-sm font-semibold text-bad">
      {t(`errors.${(ERRORS as readonly string[]).includes(problem) ? problem : "generic"}`)}
    </p>
  ) : null;

  if (!reading || fresh)
    return (
      <div className="flex flex-col gap-4">
        <p className="max-w-3xl text-ink-soft">{t("intro")}</p>
        {alert}
        {canWrite ? (
          <Crop
            pictureUrl={pictureUrl}
            busy={busy}
            onStart={(crop) => {
              setBusy(true);
              void startPlanReading({ slug, planId, crop }).then(take);
            }}
          />
        ) : null}
      </div>
    );

  const picture = `${page}/reading/${reading.id}/picture`;
  const covered = `${page}/reading/${reading.id}/covered`;
  return (
    <div className="flex flex-col gap-4">
      <p className="max-w-3xl text-ink-soft">{t("intro")}</p>
      {alert}
      <div role="status" aria-live="polite" className="flex flex-col gap-2">
        {reading.status === "waiting" ? <p className="text-ink">{t("waiting")}</p> : null}
        {reading.status === "reading" ? <p className="text-ink">{t("reading")}</p> : null}
        {slow ? <p className="font-semibold text-ink">{t("slow")}</p> : null}
        {reading.status === "ready" ? <p className="font-semibold text-good">{t("ready")}</p> : null}
      </div>

      {reading.status === "review" ? (
        <div role="note" className="max-w-3xl rounded-lg border border-warn bg-warn-tint p-3 text-ink">
          <p className="font-bold">{t("review.heading")}</p>
          {reading.reviewWhy ? <p>{t(`review.${reading.reviewWhy}`)}</p> : null}
        </div>
      ) : null}

      {(reading.status === "review" || reading.status === "ready") && reading.width && reading.height ? (
        <Boxes
          key={`${reading.id}:${reading.status}`}
          picture={picture}
          width={reading.width}
          height={reading.height}
          boxes={reading.boxes}
          canCover={reading.canCover}
          mustSay={reading.status === "review"}
          busy={busy}
          onSave={(boxes) => {
            setBusy(true);
            void coverPlanReading({ slug, readingId: reading.id, boxes }).then(take);
          }}
        />
      ) : null}

      {reading.status === "ready" ? (
        <div className="flex flex-col gap-3">
          <p>
            <a
              href={covered}
              target="_blank"
              rel="noreferrer"
              className={`font-semibold text-ink underline underline-offset-4 ${focusRing}`}
            >
              {t("boxes.seeCovered")}
            </a>
          </p>
          {!canWrite ? null : !ai.available || !ai.canUse ? (
            <p className="max-w-3xl text-ink-soft">{t("noAi")}</p>
          ) : ai.consent !== "granted" ? (
            <p className="text-ink-soft">
              {t("notice")}{" "}
              <Link
                href={`/t/${slug}/settings/ai`}
                className={`font-semibold text-ink underline underline-offset-4 ${focusRing}`}
              >
                {t("noticeLink")}
              </Link>
            </p>
          ) : (
            <div>
              <button
                type="button"
                className={buttonClass("primary")}
                disabled={busy}
                onClick={() => {
                  setBusy(true);
                  void readPlanReading({ slug, readingId: reading.id }).then(take);
                }}
              >
                {t("read")}
              </button>
            </div>
          )}
        </div>
      ) : null}

      {reading.status === "read" && reading.rooms ? (
        <div className="flex flex-col gap-3">
          <p className="max-w-3xl text-ink">{t("rooms.intro")}</p>
          {canWrite ? (
            <PlanRoomsForm
              slug={slug}
              projectId={projectId}
              planId={planId}
              name={planName}
              rows={reading.rooms.rows}
              roomTypes={roomTypes}
              lengthUnit={reading.rooms.bareUnit}
              reading={{
                unsure: reading.rooms.unsure,
                unsureLabel: t("rooms.unsure"),
                saveLabel: t("rooms.save"),
              }}
            />
          ) : null}
        </div>
      ) : null}

      {reading.status === "by_hand" || reading.status === "failed" ? (
        <div role="note" className="max-w-3xl rounded-lg border border-line bg-surface p-3 text-ink">
          <p className="font-bold">{t("byHand.heading")}</p>
          <p>
            {t(
              `byHand.${(BY_HAND as readonly string[]).includes(reading.reason ?? "") ? (reading.reason ?? "other") : "other"}`,
            )}
          </p>
        </div>
      ) : null}

      {reading.status === "waiting" || reading.status === "reading" ? null : again}
    </div>
  );
}

/** Keeping only the drawing: what is cut from each side, in percent, with the cut shown over the picture. */
function Crop({
  pictureUrl,
  busy,
  onStart,
}: {
  pictureUrl: string;
  busy: boolean;
  onStart: (crop: { left: number; top: number; width: number; height: number } | null) => void;
}) {
  const t = useTranslations("planReading");
  const [cut, setCut] = useState({ left: 0, right: 0, top: 0, bottom: 0 });
  const sides = ["left", "right", "top", "bottom"] as const;
  const shade = "rgba(20, 20, 20, 0.55)";
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        const none = sides.every((side) => cut[side] === 0);
        onStart(
          none
            ? null
            : {
                left: cut.left / 100,
                top: cut.top / 100,
                width: (100 - cut.left - cut.right) / 100,
                height: (100 - cut.top - cut.bottom) / 100,
              },
        );
      }}
    >
      <fieldset className="flex flex-col gap-2">
        <legend className="font-bold text-ink">{t("crop.heading")}</legend>
        <p className="max-w-3xl text-ink-soft">{t("crop.hint")}</p>
        <div className="flex flex-wrap gap-3">
          {sides.map((side) => (
            <label key={side} className="flex flex-col gap-1 text-sm font-semibold text-ink">
              {t(`crop.${side}`)}
              <input
                type="number"
                min={0}
                max={CUT_MAX}
                step={1}
                value={cut[side]}
                onChange={(event) => {
                  setCut((now) => ({ ...now, [side]: percent(event.target.value, CUT_MAX) }));
                }}
                className={`${inputClass} w-28`}
              />
            </label>
          ))}
        </div>
      </fieldset>
      {/* Left and right are sides of the drawing, whichever way the page reads. */}
      <div dir="ltr" className="relative inline-block max-w-full self-start">
        <img
          src={pictureUrl}
          alt={t("crop.preview")}
          className="block max-h-[28rem] w-auto max-w-full rounded-lg border border-line"
        />
        <span
          aria-hidden="true"
          className="absolute inset-y-0 left-0"
          style={{ width: `${String(cut.left)}%`, background: shade }}
        />
        <span
          aria-hidden="true"
          className="absolute inset-y-0 right-0"
          style={{ width: `${String(cut.right)}%`, background: shade }}
        />
        <span
          aria-hidden="true"
          className="absolute top-0"
          style={{
            left: `${String(cut.left)}%`,
            right: `${String(cut.right)}%`,
            height: `${String(cut.top)}%`,
            background: shade,
          }}
        />
        <span
          aria-hidden="true"
          className="absolute bottom-0"
          style={{
            left: `${String(cut.left)}%`,
            right: `${String(cut.right)}%`,
            height: `${String(cut.bottom)}%`,
            background: shade,
          }}
        />
      </div>
      <div>
        <button type="submit" className={buttonClass("primary")} disabled={busy}>
          {t("start")}
        </button>
      </div>
    </form>
  );
}

/**
 * What is covered, over the drawing as it was worked on: each box can be uncovered, and a new one is drawn with
 * the mouse or typed in percent of the picture. Nothing changes on the server until the person says "cover
 * exactly these"; the covered copy is then made again from this list.
 */
function Boxes({
  picture,
  width,
  height,
  boxes: kept,
  canCover,
  mustSay,
  busy,
  onSave,
}: {
  picture: string;
  width: number;
  height: number;
  boxes: CoverBox[];
  canCover: boolean;
  /** A person has to have their say before anything may be sent, even if nothing is changed. */
  mustSay: boolean;
  busy: boolean;
  onSave: (boxes: CoverBox[]) => void;
}) {
  const t = useTranslations("planReading");
  const [boxes, setBoxes] = useState<CoverBox[]>(kept);
  const [typed, setTyped] = useState({ x: 10, y: 10, w: 20, h: 5 });
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const frame = useRef<SVGSVGElement>(null);
  const changed = JSON.stringify(boxes) !== JSON.stringify(kept);

  const add = (box: CoverBox["box"]): void => {
    const x0 = within(Math.round(Math.min(box.x0, box.x1)), 0, width - 1);
    const y0 = within(Math.round(Math.min(box.y0, box.y1)), 0, height - 1);
    const x1 = within(Math.round(Math.max(box.x0, box.x1)), x0 + 1, width);
    const y1 = within(Math.round(Math.max(box.y0, box.y1)), y0 + 1, height);
    setBoxes((now) => [...now, { kind: "by_hand", box: { x0, y0, x1, y1 } }]);
  };
  // Where the pointer is, in the picture's own pixels.
  const at = (event: PointerEvent<SVGSVGElement>): { x: number; y: number } | null => {
    const rect = frame.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return null;
    return {
      x: within(((event.clientX - rect.left) / rect.width) * width, 0, width),
      y: within(((event.clientY - rect.top) / rect.height) * height, 0, height),
    };
  };
  const fields = ["x", "y", "w", "h"] as const;

  return (
    <section aria-label={t("boxes.heading")} className="flex flex-col gap-3">
      <h3 className="font-bold text-ink">{t("boxes.heading")}</h3>
      {/* Boxes are measured from the picture's left edge, whichever way the page reads. */}
      <div dir="ltr" className="relative inline-block max-w-full self-start">
        <img
          src={picture}
          alt={t("boxes.picture")}
          className="block max-h-[36rem] w-auto max-w-full rounded-lg border border-line"
        />
        <svg
          ref={frame}
          aria-hidden="true"
          viewBox={`0 0 ${String(width)} ${String(height)}`}
          preserveAspectRatio="none"
          className="absolute inset-0 h-full w-full select-none"
          style={{ touchAction: "none", cursor: canCover ? "crosshair" : "default" }}
          onPointerDown={(event) => {
            const p = canCover ? at(event) : null;
            if (!p) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
          }}
          onPointerMove={(event) => {
            const p = drag ? at(event) : null;
            if (p) setDrag((now) => (now ? { ...now, x1: p.x, y1: p.y } : now));
          }}
          onPointerUp={() => {
            // A click without a drag covers nothing.
            if (drag && Math.abs(drag.x1 - drag.x0) >= 4 && Math.abs(drag.y1 - drag.y0) >= 4) add(drag);
            setDrag(null);
          }}
          onPointerCancel={() => {
            setDrag(null);
          }}
        >
          {boxes.map((b, i) => (
            <g key={`${String(i)}:${String(b.box.x0)}:${String(b.box.y0)}`}>
              <rect
                x={b.box.x0}
                y={b.box.y0}
                width={b.box.x1 - b.box.x0}
                height={b.box.y1 - b.box.y0}
                fill="#8f8f8f"
                stroke="#b42318"
                strokeWidth={Math.max(2, width / 400)}
              />
              <text
                x={b.box.x0 + (b.box.x1 - b.box.x0) / 2}
                y={b.box.y0 + (b.box.y1 - b.box.y0) / 2}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={Math.max(14, width / 60)}
                fontWeight="700"
                fill="#111111"
              >
                {i + 1}
              </text>
            </g>
          ))}
          {drag ? (
            <rect
              x={Math.min(drag.x0, drag.x1)}
              y={Math.min(drag.y0, drag.y1)}
              width={Math.abs(drag.x1 - drag.x0)}
              height={Math.abs(drag.y1 - drag.y0)}
              fill="rgba(143, 143, 143, 0.6)"
              stroke="#b42318"
              strokeDasharray={`${String(width / 100)} ${String(width / 200)}`}
              strokeWidth={Math.max(2, width / 400)}
            />
          ) : null}
        </svg>
      </div>

      {boxes.length === 0 ? (
        <p className="text-muted">{t("boxes.none")}</p>
      ) : (
        <ol className="flex flex-col gap-1">
          {boxes.map((b, i) => (
            <li
              key={`${String(i)}:${String(b.box.x0)}:${String(b.box.y0)}`}
              className="flex flex-wrap items-center gap-3 text-ink"
            >
              <span className="w-6 text-end tabular-nums">{i + 1}</span>
              <span className="min-w-40">{t(`kinds.${b.kind}`)}</span>
              {canCover ? (
                <button
                  type="button"
                  className={buttonClass("ghost")}
                  onClick={() => {
                    setBoxes((now) => now.filter((_, at) => at !== i));
                  }}
                >
                  {t("boxes.remove", { n: i + 1 })}
                </button>
              ) : null}
            </li>
          ))}
        </ol>
      )}

      {canCover ? (
        <>
          <fieldset className="flex flex-col gap-2">
            <legend className="font-bold text-ink">{t("boxes.addHeading")}</legend>
            <p className="max-w-3xl text-ink-soft">{t("boxes.addHint")}</p>
            <div className="flex flex-wrap items-end gap-3">
              {fields.map((field) => (
                <label key={field} className="flex flex-col gap-1 text-sm font-semibold text-ink">
                  {t(`boxes.${field}`)}
                  <input
                    type="number"
                    min={field === "w" || field === "h" ? 1 : 0}
                    max={100}
                    step={1}
                    value={typed[field]}
                    onChange={(event) => {
                      setTyped((now) => ({ ...now, [field]: percent(event.target.value, 100) }));
                    }}
                    className={`${inputClass} w-28`}
                  />
                </label>
              ))}
              <button
                type="button"
                className={buttonClass("secondary")}
                onClick={() => {
                  add({
                    x0: (typed.x / 100) * width,
                    y0: (typed.y / 100) * height,
                    x1: ((typed.x + Math.max(1, typed.w)) / 100) * width,
                    y1: ((typed.y + Math.max(1, typed.h)) / 100) * height,
                  });
                }}
              >
                {t("boxes.add")}
              </button>
            </div>
          </fieldset>
          <div>
            <button
              type="button"
              className={buttonClass(mustSay || changed ? "primary" : "secondary")}
              disabled={busy || (!mustSay && !changed)}
              onClick={() => {
                onSave(boxes);
              }}
            >
              {t("boxes.save")}
            </button>
          </div>
        </>
      ) : null}
    </section>
  );
}
