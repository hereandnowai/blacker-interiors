"use client";

import {
  addOpening,
  addRoom,
  areaIn,
  boxOf,
  calibratePlan,
  changeOpening,
  changeRoom,
  FloorPlanError,
  levelAreaUm2,
  levelProblems,
  lengthText,
  moveRoom,
  normalise,
  parseLength,
  readFloorPlan,
  removeOpening,
  removeRoom,
  roomAreaUm2,
  ROOM_TYPES,
  setBox,
  wallIdOf,
  wallLengthUm,
  wallsFromRooms,
  type Box,
  type FloorPlan,
  type Opening,
  type Pt,
} from "@designos/floorplan";
import { buttonClass, Field, inputClass } from "@designos/ui";
import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import { useActionState, useMemo, useState } from "react";
import { savePlanDrawing } from "@/lib/floor-plan-actions";
import type { LengthUnitCode, PlanFormState } from "@/lib/floor-plans";
import { useFormSubmit } from "@/lib/use-form-submit";

// The canvas draws with the browser's own canvas, which the server does not have.
const PlanCanvas = dynamic(() => import("./plan-canvas"), { ssr: false });

const OPENING_KINDS: readonly Opening["kind"][] = ["door", "window", "arch", "sliding"];
/** What a new opening starts as: a door of 900 mm or a window of 1.2 m, 300 mm from the corner. */
const OPENING_START = { door: 900_000, window: 1_200_000, fromCornerUm: 300_000 } as const;
const SIDES = ["top", "right", "bottom", "left"] as const;

/** How many plans back "undo" goes. */
const HISTORY_MAX = 50;
const KNOWN_ERRORS = ["name", "plan_invalid", "plan_not_a_plan", "plan_other_id", "too_large"];

/** A length that is typed and taken when the field is left or Enter is pressed. What cannot be read is marked and left alone. */
function LengthField({
  um,
  unit,
  label,
  accept,
  onCommit,
}: {
  um: number;
  unit: LengthUnitCode;
  label: string;
  /** Whether a length that reads is also one that fits; without it every length that reads is taken. */
  accept?: (um: number) => boolean;
  onCommit: (um: number) => void;
}) {
  const shown = lengthText(um, unit);
  const [text, setText] = useState(shown);
  const [was, setWas] = useState(shown);
  const [bad, setBad] = useState(false);
  // The plan changed under the field (a drag, an undo): it shows the new length.
  if (was !== shown) {
    setWas(shown);
    setText(shown);
    setBad(false);
  }
  const commit = (): void => {
    const read = parseLength(text, unit);
    if (read === null || (accept && !accept(read))) {
      setBad(true);
      return;
    }
    setBad(false);
    if (read !== um) onCommit(read);
    else setText(shown);
  };
  return (
    <input
      value={text}
      onChange={(event) => {
        setText(event.target.value);
      }}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          commit();
        }
      }}
      maxLength={40}
      autoComplete="off"
      dir="ltr"
      aria-label={label}
      aria-invalid={bad || undefined}
      className={`${inputClass} w-28`}
    />
  );
}

/**
 * The 2D editor of a floor plan (PRD M3; Phase 3 S4). Rooms are drawn, moved and reshaped on the canvas, or
 * typed and changed in the table under it, which does everything the canvas does from the keyboard. The walls
 * follow the rooms. Nothing is kept until "Save the drawing"; the server checks the plan again and works out the
 * areas that are kept. The areas shown here come from the same functions, as the hand draws.
 */
export function PlanEditor({
  slug,
  projectId,
  planId,
  name,
  data,
  pictureUrl,
  lengthUnit,
  areaUnit,
}: {
  slug: string;
  projectId: string;
  planId: string;
  name: string;
  /** The plan's document as the API gave it. */
  data: unknown;
  /** The drawing the plan is traced over, served by this site; null without one. */
  pictureUrl: string | null;
  lengthUnit: LengthUnitCode;
  areaUnit: "sqft" | "sqm";
}) {
  const t = useTranslations("planEditor");
  const tp = useTranslations("plans");
  const initial = useMemo((): FloorPlan | null => {
    try {
      return readFloorPlan(data);
    } catch (err) {
      if (err instanceof FloorPlanError) return null;
      throw err;
    }
  }, [data]);
  const [plan, setPlan] = useState<FloorPlan | null>(initial);
  const [past, setPast] = useState<FloorPlan[]>([]);
  const [future, setFuture] = useState<FloorPlan[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [tool, setTool] = useState<"select" | "room">("select");
  const [lost, setLost] = useState(0);
  const [scaleSide, setScaleSide] = useState("");
  const [scaleText, setScaleText] = useState("");
  const [scaleBad, setScaleBad] = useState(false);
  const [state, dispatch, pending] = useActionState<PlanFormState, FormData>(savePlanDrawing, {});
  const submit = useFormSubmit(dispatch);

  if (!plan) return <p className="text-bad">{t("notAPlan")}</p>;
  const level = plan.levels[0] ?? { walls: [], rooms: [], openings: [], fixtures: [] };
  const unit = tp(`areaUnits.${areaUnit}`);
  const areaOf = (polygon: Pt[]): string => areaIn(roomAreaUm2({ polygon }), areaUnit);
  const areas = Object.fromEntries(
    level.rooms.map((room) => [room.id, tp("area", { area: areaOf(room.polygon), unit })]),
  );
  const problems = levelProblems(level);
  const nameOf = (id: string): string => level.rooms.find((room) => room.id === id)?.name ?? id;
  /** Every side of every room as a wall an opening can be in, with the words that say which one it is. */
  const sides = level.rooms.flatMap((room) =>
    normalise(room.polygon).map((_, side) => {
      const wall = level.walls.find((w) => w.id === wallIdOf(room.id, side));
      return {
        wallId: wallIdOf(room.id, side),
        label: t("openings.side", {
          room: room.name,
          side: boxOf(room)
            ? t(`openings.sides.${SIDES[side] ?? "top"}`)
            : t("openings.sideN", { n: side + 1 }),
        }),
        // A wall starts its own thickness before the room's corner.
        cornerUm: wall?.thicknessUm ?? 0,
        lengthUm: wall ? wallLengthUm(wall) : 0,
      };
    }),
  );
  const sideOf = (wallId: string) => sides.find((side) => side.wallId === wallId);
  const whereOf = (id: string): string => {
    const opening = level.openings.find((o) => o.id === id);
    return opening ? (sideOf(opening.wallId)?.label ?? id) : nameOf(id);
  };

  /** Takes a step: the plan before is kept for "undo", and the walls are put around the rooms as they now are. */
  const apply = (change: (now: FloorPlan) => FloorPlan): void => {
    setPast((before) => [...before.slice(-(HISTORY_MAX - 1)), plan]);
    setFuture([]);
    const changed = change(plan);
    const next = wallsFromRooms(changed);
    // A door or a window that no longer fits in its wall goes with the change; that is said, not done silently.
    setLost((changed.levels[0]?.openings.length ?? 0) - (next.levels[0]?.openings.length ?? 0));
    setPlan(next);
  };
  const undo = (): void => {
    const before = past[past.length - 1];
    if (!before) return;
    setPast(past.slice(0, -1));
    setFuture([plan, ...future]);
    setLost(0);
    setPlan(before);
  };
  const redo = (): void => {
    const [next, ...rest] = future;
    if (!next) return;
    setFuture(rest);
    setPast([...past, plan]);
    setLost(0);
    setPlan(next);
  };
  const add = (polygon: Pt[]): void => {
    const made = addRoom(plan, {
      name: t("newRoom", { n: level.rooms.length + 1 }),
      type: "other",
      polygon,
    });
    apply(() => made.plan);
    setSelected(made.id);
    setTool("select");
  };
  /** A room of three metres by three, to the right of what is there: the start of a room that is typed. */
  const addTyped = (): void => {
    const right = Math.max(0, ...level.rooms.flatMap((room) => room.polygon.map((p) => p.x)));
    const top =
      level.rooms.length === 0
        ? 150_000
        : Math.min(...level.rooms.flatMap((room) => room.polygon.map((p) => p.y)));
    const x = level.rooms.length === 0 ? 150_000 : right + 300_000;
    add([
      { x, y: top },
      { x: x + 3_000_000, y: top },
      { x: x + 3_000_000, y: top + 3_000_000 },
      { x, y: top + 3_000_000 },
    ]);
  };
  const box = (id: string, now: Box, patch: Partial<Box>): void => {
    apply((p) => setBox(p, id, { ...now, ...patch }));
  };
  /** A door or a window in the first wall of the room that is picked (or of the first room). */
  const addOpeningOf = (kind: "door" | "window"): void => {
    const roomId = selected ?? level.rooms[0]?.id;
    const side = sides.find((s) => s.wallId === wallIdOf(roomId ?? "", 0));
    if (!side) return;
    apply(
      (p) =>
        addOpening(p, {
          wallId: side.wallId,
          kind,
          offsetUm: side.cornerUm + OPENING_START.fromCornerUm,
          widthUm: OPENING_START[kind],
        }).plan,
    );
  };

  return (
    <div className="flex flex-col gap-6">
      {plan.source.kind === "form" ? <p className="max-w-3xl text-ink-soft">{t("listNote")}</p> : null}
      <section aria-labelledby="editor-drawing" className="flex flex-col gap-3">
        <h2 id="editor-drawing" className="text-lg font-bold text-ink">
          {t("drawing")}
        </h2>
        <div role="group" aria-label={t("tools.title")} className="flex flex-wrap gap-2">
          {(["select", "room"] as const).map((which) => (
            <button
              key={which}
              type="button"
              aria-pressed={tool === which}
              onClick={() => {
                setTool(which);
              }}
              className={buttonClass(tool === which ? "primary" : "secondary")}
            >
              {t(`tools.${which}`)}
            </button>
          ))}
          <button type="button" onClick={undo} disabled={past.length === 0} className={buttonClass("ghost")}>
            {t("undo")}
          </button>
          <button
            type="button"
            onClick={redo}
            disabled={future.length === 0}
            className={buttonClass("ghost")}
          >
            {t("redo")}
          </button>
        </div>
        <p className="max-w-3xl text-sm text-ink-soft">
          {t(tool === "room" ? "tools.roomHint" : "tools.selectHint")}
        </p>
        <PlanCanvas
          plan={plan}
          selected={selected}
          tool={tool}
          areas={areas}
          pictureUrl={pictureUrl}
          labels={{ canvas: t("canvas"), zoomIn: t("zoomIn"), zoomOut: t("zoomOut"), fit: t("fit") }}
          onSelect={setSelected}
          onMove={(id, dx, dy) => {
            apply((p) => moveRoom(p, id, dx, dy));
          }}
          onCorner={(id, corner, to) => {
            apply((p) => {
              const room = (p.levels[0]?.rooms ?? []).find((r) => r.id === id);
              if (!room) return p;
              return changeRoom(p, id, {
                polygon: normalise(room.polygon).map((point, i) => (i === corner ? to : point)),
              });
            });
          }}
          onDraw={add}
        />
      </section>

      <section aria-labelledby="editor-rooms" className="flex flex-col gap-3">
        <h2 id="editor-rooms" className="text-lg font-bold text-ink">
          {t("rooms.title")}
        </h2>
        <p className="max-w-3xl text-sm text-ink-soft">
          {t("rooms.hint", { unit: tp(`form.lengthUnits.${lengthUnit}`) })}
        </p>
        {level.rooms.length === 0 ? <p className="text-muted">{t("rooms.none")}</p> : null}
        <ul className="flex flex-col gap-3">
          {level.rooms.map((room, i) => {
            const n = i + 1;
            const asBox = boxOf(room);
            return (
              <li
                key={room.id}
                className={`flex flex-wrap items-center gap-2 rounded-xl border p-3 ${room.id === selected ? "border-accent" : "border-line"} bg-surface`}
              >
                <input
                  defaultValue={room.name}
                  key={`${room.id}:${room.name}`}
                  maxLength={120}
                  autoComplete="off"
                  aria-label={t("rooms.fields.name", { n })}
                  onFocus={() => {
                    setSelected(room.id);
                  }}
                  onBlur={(event) => {
                    const typed = event.target.value.trim();
                    if (typed !== "" && typed !== room.name)
                      apply((p) => changeRoom(p, room.id, { name: typed }));
                    else event.target.value = room.name;
                  }}
                  className={`${inputClass} min-w-36 flex-1`}
                />
                <select
                  value={room.type}
                  aria-label={t("rooms.fields.type", { n })}
                  onChange={(event) => {
                    const type = ROOM_TYPES.find((known) => known === event.target.value);
                    if (type) apply((p) => changeRoom(p, room.id, { type }));
                  }}
                  className={`${inputClass} w-44`}
                >
                  {ROOM_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {tp.has(`roomTypes.${type}`) ? tp(`roomTypes.${type}`) : type}
                    </option>
                  ))}
                </select>
                {asBox ? (
                  <>
                    <LengthField
                      um={asBox.widthUm}
                      unit={lengthUnit}
                      label={t("rooms.fields.width", { n })}
                      onCommit={(widthUm) => {
                        box(room.id, asBox, { widthUm });
                      }}
                    />
                    <LengthField
                      um={asBox.lengthUm}
                      unit={lengthUnit}
                      label={t("rooms.fields.length", { n })}
                      onCommit={(lengthUm) => {
                        box(room.id, asBox, { lengthUm });
                      }}
                    />
                    <LengthField
                      um={Math.max(0, asBox.x)}
                      unit={lengthUnit}
                      label={t("rooms.fields.x", { n })}
                      onCommit={(x) => {
                        box(room.id, asBox, { x });
                      }}
                    />
                    <LengthField
                      um={Math.max(0, asBox.y)}
                      unit={lengthUnit}
                      label={t("rooms.fields.y", { n })}
                      onCommit={(y) => {
                        box(room.id, asBox, { y });
                      }}
                    />
                  </>
                ) : (
                  <span className="text-sm text-ink-soft">
                    {t("rooms.freeShape", { count: room.polygon.length })}
                  </span>
                )}
                <span className="min-w-24 text-end text-ink tabular-nums">{areas[room.id]}</span>
                <button
                  type="button"
                  aria-label={t("rooms.removeNamed", { name: room.name })}
                  onClick={() => {
                    apply((p) => removeRoom(p, room.id));
                    setSelected(null);
                  }}
                  className={buttonClass("ghost")}
                >
                  {t("rooms.remove")}
                </button>
              </li>
            );
          })}
        </ul>
        <div className="flex flex-wrap items-center gap-4">
          <button type="button" onClick={addTyped} className={buttonClass("secondary")}>
            {t("rooms.add")}
          </button>
          <p role="status" className="font-semibold text-ink">
            {t("rooms.total", {
              count: level.rooms.length,
              area: areaIn(levelAreaUm2(level), areaUnit),
              unit,
            })}
          </p>
        </div>
        {problems.length > 0 ? (
          <div className="rounded-lg border border-warn bg-warn-tint p-3 text-sm text-ink">
            <p className="font-semibold">{t("problems.title")}</p>
            <ul className="mt-1 list-disc ps-5">
              {problems.map((problem, i) => (
                <li key={`${problem.code}:${problem.id}:${String(i)}`}>
                  {t.has(`problems.${problem.code}`)
                    ? t(`problems.${problem.code}`, { name: whereOf(problem.id) })
                    : t("problems.other", { name: whereOf(problem.id) })}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>

      <section aria-labelledby="editor-openings" className="flex flex-col gap-3">
        <h2 id="editor-openings" className="text-lg font-bold text-ink">
          {t("openings.title")}
        </h2>
        {level.rooms.length === 0 ? (
          <p className="text-muted">{t("openings.needRoom")}</p>
        ) : (
          <>
            <p className="max-w-3xl text-sm text-ink-soft">{t("openings.hint")}</p>
            {level.openings.length === 0 ? <p className="text-muted">{t("openings.none")}</p> : null}
            <ul className="flex flex-col gap-3">
              {level.openings.map((opening, i) => {
                const n = i + 1;
                const corner = sideOf(opening.wallId)?.cornerUm ?? 0;
                return (
                  <li
                    key={opening.id}
                    className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface p-3"
                  >
                    <select
                      value={opening.kind}
                      aria-label={t("openings.fields.kind", { n })}
                      onChange={(event) => {
                        const kind = OPENING_KINDS.find((known) => known === event.target.value);
                        if (kind) apply((p) => changeOpening(p, opening.id, { kind }));
                      }}
                      className={`${inputClass} w-40`}
                    >
                      {OPENING_KINDS.map((kind) => (
                        <option key={kind} value={kind}>
                          {t(`openings.kinds.${kind}`)}
                        </option>
                      ))}
                    </select>
                    <select
                      value={opening.wallId}
                      aria-label={t("openings.fields.wall", { n })}
                      onChange={(event) => {
                        const to = sideOf(event.target.value);
                        // It keeps its distance from the corner in the wall it moves to.
                        if (to)
                          apply((p) =>
                            changeOpening(p, opening.id, {
                              wallId: to.wallId,
                              offsetUm: opening.offsetUm - corner + to.cornerUm,
                            }),
                          );
                      }}
                      className={`${inputClass} min-w-48 flex-1`}
                    >
                      {sides.map((side) => (
                        <option key={side.wallId} value={side.wallId}>
                          {side.label}
                        </option>
                      ))}
                    </select>
                    <LengthField
                      um={Math.max(0, opening.offsetUm - corner)}
                      unit={lengthUnit}
                      label={t("openings.fields.from", { n })}
                      accept={(from) =>
                        from + corner + opening.widthUm <= (sideOf(opening.wallId)?.lengthUm ?? 0)
                      }
                      onCommit={(from) => {
                        apply((p) => changeOpening(p, opening.id, { offsetUm: from + corner }));
                      }}
                    />
                    <LengthField
                      um={opening.widthUm}
                      unit={lengthUnit}
                      label={t("openings.fields.width", { n })}
                      accept={(widthUm) =>
                        widthUm >= 1_000 &&
                        opening.offsetUm + widthUm <= (sideOf(opening.wallId)?.lengthUm ?? 0)
                      }
                      onCommit={(widthUm) => {
                        apply((p) => changeOpening(p, opening.id, { widthUm }));
                      }}
                    />
                    <button
                      type="button"
                      aria-label={t("openings.removeNamed", {
                        n,
                        kind: t(`openings.kinds.${opening.kind}`),
                      })}
                      onClick={() => {
                        apply((p) => removeOpening(p, opening.id));
                      }}
                      className={buttonClass("ghost")}
                    >
                      {t("rooms.remove")}
                    </button>
                  </li>
                );
              })}
            </ul>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  addOpeningOf("door");
                }}
                className={buttonClass("secondary")}
              >
                {t("openings.addDoor")}
              </button>
              <button
                type="button"
                onClick={() => {
                  addOpeningOf("window");
                }}
                className={buttonClass("secondary")}
              >
                {t("openings.addWindow")}
              </button>
              <p role="status" className="text-ink">
                {t("openings.count", { count: level.openings.length })}
                {lost > 0 ? ` ${t("openings.lost", { count: lost })}` : ""}
              </p>
            </div>
          </>
        )}
      </section>

      {level.rooms.length > 0 ? (
        <section aria-labelledby="editor-scale" className="flex flex-col gap-3">
          <h2 id="editor-scale" className="text-lg font-bold text-ink">
            {t("scale.title")}
          </h2>
          <p role="status" className="max-w-3xl text-ink">
            {t(plan.scale.status === "calibrated" ? "scale.set" : "scale.notSet")}
          </p>
          <p className="max-w-3xl text-sm text-ink-soft">{t("scale.hint")}</p>
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1">
              <label htmlFor="editor-scale-side" className="text-sm font-semibold text-ink">
                {t("scale.side")}
              </label>
              <select
                id="editor-scale-side"
                value={scaleSide === "" ? (sides[0]?.wallId ?? "") : scaleSide}
                onChange={(event) => {
                  setScaleSide(event.target.value);
                }}
                className={`${inputClass} min-w-48`}
              >
                {sides.map((side) => (
                  <option key={side.wallId} value={side.wallId}>
                    {side.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="editor-scale-length" className="text-sm font-semibold text-ink">
                {t("scale.real")}
              </label>
              <input
                id="editor-scale-length"
                value={scaleText}
                onChange={(event) => {
                  setScaleText(event.target.value);
                  setScaleBad(false);
                }}
                maxLength={40}
                autoComplete="off"
                dir="ltr"
                aria-invalid={scaleBad || undefined}
                className={`${inputClass} w-32`}
              />
            </div>
            <button
              type="button"
              onClick={() => {
                // The side's two corners, as the room's outline has them, and the length it really has.
                const wallId = scaleSide === "" ? (sides[0]?.wallId ?? "") : scaleSide;
                const room = level.rooms.find((r) => wallId.startsWith(`${r.id}.`));
                const outline = room ? normalise(room.polygon) : [];
                const side = Number(wallId.slice(wallId.lastIndexOf(".") + 1));
                const a = outline[side];
                const b = outline[(side + 1) % Math.max(1, outline.length)];
                const real = parseLength(scaleText, lengthUnit);
                if (!a || !b || real === null || real < 100_000) {
                  setScaleBad(true);
                  return;
                }
                apply((p) => calibratePlan(p, a, b, real));
                setScaleText("");
              }}
              className={buttonClass("secondary")}
            >
              {t("scale.apply")}
            </button>
          </div>
        </section>
      ) : null}

      <form action={dispatch} onSubmit={submit} aria-busy={pending} className="flex flex-col gap-3">
        <input type="hidden" name="slug" value={slug} />
        <input type="hidden" name="projectId" value={projectId} />
        <input type="hidden" name="planId" value={planId} />
        <input type="hidden" name="data" value={JSON.stringify(plan)} />
        {state.error ? (
          <p role="alert" className="max-w-3xl rounded-lg bg-bad-tint p-3 text-sm font-semibold text-bad">
            {t(`errors.${KNOWN_ERRORS.includes(state.error) ? state.error : "generic"}`)}
          </p>
        ) : null}
        <div className="max-w-md">
          <Field label={tp("form.name")} htmlFor="editor-name">
            <input
              id="editor-name"
              name="name"
              required
              maxLength={120}
              defaultValue={name}
              autoComplete="off"
              className={inputClass}
            />
          </Field>
        </div>
        <div>
          <button type="submit" className={buttonClass("primary")}>
            {t("save")}
          </button>
        </div>
      </form>
    </div>
  );
}
