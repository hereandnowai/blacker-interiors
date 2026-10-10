"use client";

import {
  floorProblems,
  FloorPlanError,
  lengthText,
  parseLength,
  placementProblems,
  placeOnFloor,
  placeOnWall,
  readFloorPlan,
  roomCorner,
  sceneOf,
  snapToWall,
  wallFacing,
  wallsOfRoom,
  type Pt,
} from "@designos/floorplan";
import { buttonClass, inputClass } from "@designos/ui";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { PlanView3dLoader } from "@/components/plan-view-3d-loader";
import { saveDesignPlaces } from "@/lib/design-actions";
import { sideOfWall, type FurnishLine, type Furnishing } from "@/lib/designs";

/** How far a press on "Nearer" or "Farther" moves a line along its wall: ten centimetres. */
const STEP_UM = 100_000;
const keyOf = (line: FurnishLine): string => `${String(line.room)}.${String(line.item)}`;
const KNOWN = ["generic", "lines_changed", "design_wrong_state"];
/** What the "against" chooser says of a line that stands free on the floor. */
const ON_FLOOR = "__floor";
const TURNS = [0, 90, 180, 270] as const;
type Place = Pick<FurnishLine, "wallKey" | "fromCornerUm" | "floor">;

/**
 * Furnishing a design in 3D (PRD M4; Phase 3 V3): the plan raised, with every line that has a place built from
 * its parts, and under it the lines themselves. A line is put against a wall of its room and moved along it,
 * from the keyboard in the list or, with a mouse, by clicking the floor near a wall; the picture follows at
 * once, and what does not fit is said as the server would say it (the same pure functions work it out here).
 * Nothing is kept until "Save where things stand". Whoever may not change the design sees the picture alone.
 */
export function DesignFurnish({
  slug,
  projectId,
  designId,
  furnishing,
}: {
  slug: string;
  projectId: string;
  designId: string;
  furnishing: Furnishing;
}) {
  const t = useTranslations("designs");
  const t3 = useTranslations("plan3d");
  const router = useRouter();
  const { canPlace, lengthUnit } = furnishing;
  const [lines, setLines] = useState(furnishing.lines);
  const [changed, setChanged] = useState<string[]>([]);
  const [picking, setPicking] = useState<string | null>(null);
  const [unread, setUnread] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const drawn = useMemo(() => {
    try {
      return readFloorPlan(furnishing.plan);
    } catch (err) {
      if (err instanceof FloorPlanError) return null;
      throw err;
    }
  }, [furnishing.plan]);
  const level = drawn?.levels[0];

  // For every line: the walls of its room, and what is wrong with where it stands. A line is checked against
  // the lines of its room before it, as the server checks them.
  const worked = useMemo(() => {
    const out = new Map<
      string,
      { walls: { key: string; facing: ReturnType<typeof wallFacing> }[]; problems: string[] }
    >();
    if (!level) return out;
    const standing = new Map<string, { polygon: Pt[] }[]>();
    for (const line of lines) {
      const room = level.rooms.find((r) => r.id === line.roomKey);
      const sides = room ? wallsOfRoom(level, room) : [];
      const walls = sides
        .filter((side, i) => sides.findIndex((other) => other.wall.id === side.wall.id) === i)
        .map((side) => ({ key: side.wall.id, facing: wallFacing(side.inward) }));
      let problems: string[] = [];
      if (room && line.floor) {
        if (line.widthUm === null || line.depthUm === null) problems = ["no_size"];
        else {
          const corner = roomCorner(room);
          const on = placeOnFloor(
            { xUm: corner.x + line.floor.xUm, yUm: corner.y + line.floor.yUm, turnDeg: line.floor.turnDeg },
            { widthUm: line.widthUm, depthUm: line.depthUm },
          );
          // A rug lies under things: it is not in their way, nor they in its.
          const others = standing.get(room.id) ?? [];
          problems = floorProblems(room, on.polygon, line.kind === "rug" ? [] : others);
          if (line.kind !== "rug") standing.set(room.id, [...others, { polygon: on.polygon }]);
        }
      } else if (room && line.wallKey !== null && line.fromCornerUm !== null) {
        if (line.widthUm === null || line.depthUm === null) problems = ["no_size"];
        else {
          const module = { widthUm: line.widthUm, depthUm: line.depthUm };
          const at = placeOnWall(level, room, line.wallKey, line.fromCornerUm, module);
          if (!at) problems = ["not_on_a_wall"];
          else {
            const others = standing.get(room.id) ?? [];
            problems = placementProblems(level, room, at, module, others);
            standing.set(room.id, [...others, { polygon: at.polygon }]);
          }
        }
      }
      out.set(keyOf(line), { walls, problems });
    }
    return out;
  }, [level, lines]);

  const scene = useMemo(
    () =>
      drawn
        ? sceneOf(
            drawn,
            lines.flatMap((line) =>
              (line.floor !== null || (line.wallKey !== null && line.fromCornerUm !== null)) &&
              line.widthUm !== null &&
              line.depthUm !== null
                ? [
                    {
                      key: `${String(line.room + 1)}.${String(line.item + 1)}`,
                      roomId: line.roomKey,
                      ...(line.floor
                        ? { floor: line.floor }
                        : { wallId: line.wallKey ?? "", fromCornerUm: line.fromCornerUm ?? 0 }),
                      widthUm: line.widthUm,
                      depthUm: line.depthUm,
                      heightUm: line.heightUm,
                      floorUm: line.floorUm,
                      kind: line.kind,
                      finish: line.finish,
                    },
                  ]
                : [],
            ),
          )
        : null,
    [drawn, lines],
  );
  if (!scene || !level) return <p className="text-muted">{t("view3d.noPlan")}</p>;

  const put = (line: FurnishLine, place: Place): void => {
    const key = keyOf(line);
    setLines((now) => now.map((other) => (keyOf(other) === key ? { ...other, ...place } : other)));
    setChanged((now) => (now.includes(key) ? now : [...now, key]));
    setDone(false);
    setProblem(null);
  };
  /** A click on the floor puts the line that waits for one against the nearest wall of its room. */
  const dropped = (at: { x: number; y: number }): void => {
    const line = lines.find((one) => keyOf(one) === picking);
    const room = line ? level.rooms.find((r) => r.id === line.roomKey) : undefined;
    setPicking(null);
    if (!line || !room || line.widthUm === null || line.depthUm === null) return;
    if (line.floor) {
      // A piece on the floor goes where the click fell, as it is turned.
      const corner = roomCorner(room);
      put(line, {
        wallKey: null,
        fromCornerUm: null,
        floor: {
          xUm: Math.max(0, Math.round(at.x * 1_000_000) - corner.x),
          yUm: Math.max(0, Math.round(at.y * 1_000_000) - corner.y),
          turnDeg: line.floor.turnDeg,
        },
      });
      return;
    }
    const snapped = snapToWall(
      level,
      room,
      { x: Math.round(at.x * 1_000_000), y: Math.round(at.y * 1_000_000) },
      { widthUm: line.widthUm, depthUm: line.depthUm },
    );
    if (!snapped) return;
    const side = wallsOfRoom(level, room).find((one) => one.wall.id === snapped.wallId);
    put(line, {
      wallKey: snapped.wallId,
      fromCornerUm: Math.max(0, snapped.offsetUm - (side?.fromUm ?? 0)),
      floor: null,
    });
  };
  const save = async (): Promise<void> => {
    setBusy(true);
    setProblem(null);
    const result = await saveDesignPlaces({
      slug,
      projectId,
      designId,
      places: lines
        .filter((line) => changed.includes(keyOf(line)))
        .map((line) => ({
          room: line.room,
          item: line.item,
          wallKey: line.floor ? null : line.wallKey,
          fromCornerUm: line.floor || line.wallKey === null ? null : (line.fromCornerUm ?? 0),
          floor: line.floor,
        })),
    });
    setBusy(false);
    if (result.signIn) {
      window.location.assign(`/auth/login?returnTo=${encodeURIComponent(window.location.pathname)}`);
      return;
    }
    if (!result.ok) {
      setProblem(result.problem ?? "generic");
      return;
    }
    setChanged([]);
    setDone(true);
    router.refresh();
  };

  const toCheck = [...worked.values()].filter((one) => one.problems.length > 0).length;
  const waiting = lines.find((one) => keyOf(one) === picking);
  return (
    <div className="flex flex-col gap-4">
      {scene.modules.length === 0 ? <p className="max-w-3xl text-ink">{t("view3d.none")}</p> : null}
      {toCheck > 0 ? (
        <p role="note" className="max-w-3xl rounded-lg border border-warn bg-warn-tint p-3 text-ink">
          {t("view3d.toCheck", { count: toCheck })}
        </p>
      ) : null}
      <PlanView3dLoader
        scene={scene}
        picking={picking !== null}
        {...(picking === null ? {} : { onFloor: dropped })}
        {...(canPlace
          ? {
              picture: {
                slug,
                projectId,
                designId,
                take: t("view3d.take"),
                taking: t("view3d.taking"),
                taken: t.raw("view3d.taken") as string,
                failed: t("view3d.takeFailed"),
              },
            }
          : {})}
        labels={{
          canvas: t("view3d.canvas", { rooms: scene.floors.length, modules: scene.modules.length }),
          corner: t3("corner"),
          top: t3("top"),
          left: t3("left"),
          right: t3("right"),
          closer: t3("closer"),
          farther: t3("farther"),
          noWebgl: t3("noWebgl"),
          lookAt: t3("lookAt"),
          whole: t3("whole"),
          fromDoor: t3("fromDoor"),
          fromCorner: t3.raw("fromCorner") as string,
          fromAbove: t3("fromAbove"),
        }}
      />
      <p className="max-w-3xl text-sm text-ink-soft">{t("view3d.note")}</p>

      {canPlace && lines.length > 0 ? (
        <section aria-labelledby="furnish-title" className="flex flex-col gap-3">
          <h2 id="furnish-title" className="text-lg font-bold text-ink">
            {t("furnish.title")}
          </h2>
          <p className="max-w-3xl text-ink-soft">{t("furnish.intro")}</p>
          <p role="status" className="min-h-6 text-sm text-ink-soft">
            {waiting
              ? t("furnish.picking", { what: waiting.description, room: waiting.roomName })
              : done
                ? t("furnish.saved")
                : ""}
          </p>
          <ul className="flex flex-col gap-3">
            {lines.map((line) => {
              const key = keyOf(line);
              const about = worked.get(key) ?? { walls: [], problems: [] };
              const names = { what: line.description, room: line.roomName };
              const sized = line.widthUm !== null && line.depthUm !== null;
              const placed = line.wallKey !== null && line.fromCornerUm !== null;
              const floor = line.floor;
              /** One of the two distances of a piece on the floor, typed: read on leaving the field. */
              const typed = (which: "xUm" | "yUm", label: string) =>
                floor ? (
                  <input
                    key={`${key}:${which}:${String(floor[which])}`}
                    defaultValue={lengthText(floor[which], lengthUnit)}
                    maxLength={40}
                    autoComplete="off"
                    dir="ltr"
                    aria-label={label}
                    aria-invalid={unread === key || undefined}
                    onBlur={(event) => {
                      const um = parseLength(event.target.value, lengthUnit);
                      if (um === null || um < 0) {
                        setUnread(key);
                        return;
                      }
                      setUnread((now) => (now === key ? null : now));
                      if (um !== floor[which])
                        put(line, { wallKey: null, fromCornerUm: null, floor: { ...floor, [which]: um } });
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") event.currentTarget.blur();
                    }}
                    className={`${inputClass} w-28`}
                  />
                ) : null;
              return (
                <li
                  key={key}
                  data-line={key}
                  className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-3"
                >
                  <p className="text-ink">
                    <span className="font-semibold" dir="auto">
                      {line.description}
                    </span>{" "}
                    <span className="text-ink-soft">
                      {t("furnish.inRoom", { room: line.roomName })}
                      {sized ? (
                        <>
                          {", "}
                          <bdi dir="ltr">
                            {[line.widthUm, line.heightUm, line.depthUm]
                              .filter((side) => side !== null)
                              .map((side) => lengthText(side, lengthUnit))
                              .join(" x ")}
                          </bdi>
                        </>
                      ) : null}
                    </span>
                  </p>
                  {sized ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={floor ? ON_FLOOR : (line.wallKey ?? "")}
                        aria-label={t("furnish.wallOf", names)}
                        onChange={(event) => {
                          if (event.target.value === ON_FLOOR) {
                            // It starts in the middle of its room, facing down the plan.
                            const room = level.rooms.find((r) => r.id === line.roomKey);
                            const corner = room ? roomCorner(room) : { x: 0, y: 0 };
                            const xs = room?.polygon.map((p) => p.x - corner.x) ?? [0];
                            const ys = room?.polygon.map((p) => p.y - corner.y) ?? [0];
                            put(line, {
                              wallKey: null,
                              fromCornerUm: null,
                              floor: {
                                xUm: Math.round(Math.max(...xs) / 2),
                                yUm: Math.round(Math.max(...ys) / 2),
                                turnDeg: 0,
                              },
                            });
                            return;
                          }
                          const wallKey = event.target.value === "" ? null : event.target.value;
                          put(line, {
                            wallKey,
                            fromCornerUm: wallKey === null ? null : (line.fromCornerUm ?? 0),
                            floor: null,
                          });
                        }}
                        className={`${inputClass} w-44`}
                      >
                        <option value="">{t("items.notPlaced")}</option>
                        <option value={ON_FLOOR}>{t("items.onFloor")}</option>
                        {about.walls.map((wall, wi) => {
                          const side = sideOfWall(about.walls, wall.key);
                          return (
                            <option key={wall.key} value={wall.key}>
                              {side ? t(`items.sides.${side}`) : t("items.wallN", { n: wi + 1 })}
                            </option>
                          );
                        })}
                        {/* A wall that is no longer along the room is still named, so that it can be left. */}
                        {line.wallKey !== null && !about.walls.some((wall) => wall.key === line.wallKey) ? (
                          <option value={line.wallKey}>{t("furnish.goneWall")}</option>
                        ) : null}
                      </select>
                      {floor ? (
                        <>
                          {typed("xUm", t("furnish.acrossOf", names))}
                          {typed("yUm", t("furnish.downOf", names))}
                          <select
                            value={floor.turnDeg}
                            aria-label={t("furnish.turnOf", names)}
                            onChange={(event) => {
                              put(line, {
                                wallKey: null,
                                fromCornerUm: null,
                                floor: { ...floor, turnDeg: Number(event.target.value) },
                              });
                            }}
                            className={`${inputClass} w-44`}
                          >
                            {TURNS.map((turn) => (
                              <option key={turn} value={turn}>
                                {t(`furnish.turns.${String(turn)}`)}
                              </option>
                            ))}
                          </select>
                        </>
                      ) : null}
                      {placed && !floor ? (
                        <>
                          <input
                            key={`${key}:${String(line.fromCornerUm)}`}
                            defaultValue={lengthText(line.fromCornerUm ?? 0, lengthUnit)}
                            maxLength={40}
                            autoComplete="off"
                            dir="ltr"
                            aria-label={t("furnish.distanceOf", names)}
                            aria-invalid={unread === key || undefined}
                            onBlur={(event) => {
                              const um = parseLength(event.target.value, lengthUnit);
                              if (um === null || um < 0) {
                                setUnread(key);
                                return;
                              }
                              setUnread((now) => (now === key ? null : now));
                              if (um !== line.fromCornerUm)
                                put(line, { wallKey: line.wallKey, fromCornerUm: um, floor: null });
                            }}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") event.currentTarget.blur();
                            }}
                            className={`${inputClass} w-32`}
                          />
                          <button
                            type="button"
                            aria-label={t("furnish.nearerOf", names)}
                            disabled={(line.fromCornerUm ?? 0) === 0}
                            onClick={() => {
                              put(line, {
                                wallKey: line.wallKey,
                                fromCornerUm: Math.max(0, (line.fromCornerUm ?? 0) - STEP_UM),
                                floor: null,
                              });
                            }}
                            className={buttonClass("ghost")}
                          >
                            {t("furnish.nearer")}
                          </button>
                          <button
                            type="button"
                            aria-label={t("furnish.fartherOf", names)}
                            onClick={() => {
                              put(line, {
                                wallKey: line.wallKey,
                                fromCornerUm: (line.fromCornerUm ?? 0) + STEP_UM,
                                floor: null,
                              });
                            }}
                            className={buttonClass("ghost")}
                          >
                            {t("furnish.farther")}
                          </button>
                        </>
                      ) : null}
                      <button
                        type="button"
                        aria-label={t("furnish.pickOf", names)}
                        aria-pressed={picking === key}
                        onClick={() => {
                          setPicking((now) => (now === key ? null : key));
                        }}
                        className={buttonClass(picking === key ? "primary" : "ghost")}
                      >
                        {t("furnish.pick")}
                      </button>
                    </div>
                  ) : (
                    <p className="text-sm text-ink-soft">{t("furnish.noSize")}</p>
                  )}
                  {unread === key ? (
                    <p role="alert" className="text-sm font-semibold text-bad">
                      {t("furnish.unread")}
                    </p>
                  ) : null}
                  {about.problems.length > 0 ? (
                    <p className="text-sm font-semibold text-warn">
                      {t("problems.check", {
                        why: about.problems
                          .map((code) => (t.has(`problems.${code}`) ? t(`problems.${code}`) : code))
                          .join("; "),
                      })}
                    </p>
                  ) : placed || floor ? (
                    <p className="text-sm text-good">{t("furnish.fits")}</p>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {problem ? (
            <p role="alert" className="rounded-lg bg-bad-tint p-3 font-semibold text-bad">
              {t(`furnish.errors.${KNOWN.includes(problem) ? problem : "generic"}`)}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={busy || changed.length === 0}
              onClick={() => {
                void save();
              }}
              className={buttonClass("primary")}
            >
              {t("furnish.save")}
            </button>
            {changed.length > 0 ? (
              <span className="text-sm text-ink-soft">{t("furnish.unsaved")}</span>
            ) : null}
          </div>
        </section>
      ) : null}
    </div>
  );
}
