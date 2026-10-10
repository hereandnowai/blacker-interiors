"use client";

import { buttonClass, Field, inputClass } from "@designos/ui";
import { useLocale, useTranslations } from "next-intl";
import { useActionState, useState } from "react";
import { saveDesign } from "@/lib/design-actions";
import {
  DESIGN_ITEMS_MAX,
  DESIGN_ROOMS_MAX,
  PALETTE_MAX,
  DESIGN_ITEM_KINDS,
  ROOM_ASPECTS,
  sideOfWall,
  type DesignCatalogueItem,
  type DesignFormState,
  type DesignRoom,
  type DesignView,
} from "@/lib/designs";
import { useFormSubmit } from "@/lib/use-form-submit";
import { RoomWords, type AiForWords } from "./room-words";

interface ItemDraft {
  catalogItemId: string;
  description: string;
  width: string;
  height: string;
  depth: string;
  quantity: string;
  wallKey: string;
  fromCorner: string;
  /** Where it stands on the floor, as the 3D page left it: kept as it is, and given up when a wall is chosen. */
  floor: { x: string; y: string; turn: number } | null;
  kind: string;
  fromFloor: string;
  finish: string;
}
interface RoomDraft {
  roomKey: string | null;
  name: string;
  type: string;
  area: string | null;
  finishes: string;
  lighting: string;
  ceiling: string;
  flooring: string;
  walls: string;
  notes: string;
  planWalls: DesignRoom["planWalls"];
  /** What was wrong with where things stood when the design was last saved, in the server's words. */
  warnings: { n: number; description: string; problems: string[] }[];
  items: ItemDraft[];
}
/** What the "against" chooser says of a line that stands free on the floor. */
const ON_FLOOR = "__floor";
const KNOWN_ERRORS = ["name", "design_item_invalid", "design_wrong_state", "too_large"];

/**
 * The studio's form for a draft design (PRD M4): its name, style, palette, budget tier and brief, and room by
 * room what was chosen and the modules that go in. Everything is kept here until "Save the design", which hands
 * the whole design to the server; lengths go as they are typed and the server reads them, saying line by line
 * what it cannot read.
 */
export function DesignForm({
  slug,
  design,
  roomTypes,
  catalogue,
  ai,
}: {
  slug: string;
  design: DesignView;
  /** Whether AI may suggest a room's words here. Left out, the form is as it was: everything by hand. */
  ai?: AiForWords | undefined;
  /** The kinds of room, as the floor plan knows them. */
  roomTypes: string[];
  /** Catalogue items a line can be picked from. */
  catalogue: DesignCatalogueItem[];
}) {
  const t = useTranslations("designs");
  const tp = useTranslations("plans");
  const locale = useLocale();
  const [state, dispatch, pending] = useActionState<DesignFormState, FormData>(saveDesign, {});
  const submit = useFormSubmit(dispatch);
  const [name, setName] = useState(design.name);
  const [style, setStyle] = useState(design.style ?? "");
  const [tier, setTier] = useState(design.budgetTier);
  const [palette, setPalette] = useState<string[]>(design.palette);
  const [brief, setBrief] = useState(design.brief ?? "");
  const [rooms, setRooms] = useState<RoomDraft[]>(
    design.rooms.map((room) => ({
      roomKey: room.roomKey,
      name: room.name,
      type: room.type,
      area: room.area,
      finishes: room.finishes ?? "",
      lighting: room.lighting ?? "",
      ceiling: room.ceiling ?? "",
      flooring: room.flooring ?? "",
      walls: room.walls ?? "",
      notes: room.notes ?? "",
      planWalls: room.planWalls,
      warnings: room.items
        .map((item, n) => ({ n: n + 1, description: item.description, problems: item.problems }))
        .filter((item) => item.problems.length > 0),
      items: room.items.map((item) => ({
        catalogItemId: item.catalogItemId ?? "",
        description: item.description,
        width: item.width ?? "",
        height: item.height ?? "",
        depth: item.depth ?? "",
        quantity: item.quantity,
        wallKey: item.wallKey ?? "",
        fromCorner: item.fromCorner ?? "",
        floor: item.floor,
        kind: item.kind,
        fromFloor: item.fromFloor ?? "",
        finish: item.finish ?? "",
      })),
    })),
  );
  const unit = tp(`areaUnits.${design.areaUnit}`);
  const wrong = new Set((state.problems ?? []).map((p) => `${String(p.room)}:${String(p.item)}:${p.field}`));
  const room = (r: number, patch: Partial<RoomDraft>): void => {
    setRooms((now) => now.map((old, i) => (i === r ? { ...old, ...patch } : old)));
  };
  const item = (r: number, n: number, patch: Partial<ItemDraft>): void => {
    setRooms((now) =>
      now.map((old, i) =>
        i === r
          ? { ...old, items: old.items.map((line, j) => (j === n ? { ...line, ...patch } : line)) }
          : old,
      ),
    );
  };
  /** What goes to the server: the lines that have a description, and nothing that is only for show. */
  const payload = JSON.stringify({
    name,
    style: style === "" ? null : style,
    budgetTier: tier,
    palette,
    brief,
    rooms: rooms.map((r) => ({
      roomKey: r.roomKey,
      name: r.name,
      type: r.type,
      ...Object.fromEntries(ROOM_ASPECTS.map((aspect) => [aspect, r[aspect]])),
      notes: r.notes,
      items: r.items
        .filter((line) => line.description.trim() !== "")
        .map((line) => ({
          catalogItemId: line.catalogItemId === "" ? null : line.catalogItemId,
          description: line.description,
          width: line.width,
          height: line.height,
          depth: line.depth,
          quantity: line.quantity.trim() === "" ? "1" : line.quantity.trim(),
          wallKey: line.wallKey === "" ? null : line.wallKey,
          fromCorner: line.wallKey === "" ? "" : line.fromCorner,
          floor: line.wallKey === "" ? line.floor : null,
          kind: line.kind,
          fromFloor: line.fromFloor,
          finish: line.finish === "" ? null : line.finish,
        })),
    })),
  });
  const starting = design.styles.find((s) => s.key === style)?.palette ?? [];

  return (
    <form action={dispatch} onSubmit={submit} aria-busy={pending} className="flex flex-col gap-6">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="projectId" value={design.project.id} />
      <input type="hidden" name="designId" value={design.id} />
      <input type="hidden" name="design" value={payload} />
      {state.error ? (
        <div role="alert" className="rounded-lg bg-bad-tint p-3 text-sm text-bad">
          <p className="font-semibold">
            {t(`errors.${KNOWN_ERRORS.includes(state.error) ? state.error : "generic"}`)}
          </p>
          {(state.problems ?? []).length > 0 ? (
            <ul className="mt-1 list-disc ps-5">
              {(state.problems ?? []).map((p) => (
                <li key={`${String(p.room)}:${String(p.item)}:${p.field}`}>
                  {t("errors.line", {
                    room: rooms[p.room]?.name ?? String(p.room + 1),
                    n: p.item + 1,
                    field: t.has(`errors.fields.${p.field}`) ? t(`errors.fields.${p.field}`) : p.field,
                    why: t.has(`errors.whys.${p.code}`) ? t(`errors.whys.${p.code}`) : t("errors.whys.other"),
                  })}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <section aria-labelledby="design-look" className="flex flex-col gap-4">
        <h2 id="design-look" className="text-lg font-bold text-ink">
          {t("look.title")}
        </h2>
        <div className="grid max-w-3xl gap-4 sm:grid-cols-2">
          <Field label={t("look.name")} htmlFor="design-name">
            <input
              id="design-name"
              value={name}
              onChange={(event) => {
                setName(event.target.value);
              }}
              required
              maxLength={120}
              autoComplete="off"
              className={inputClass}
            />
          </Field>
          <Field label={t("look.tier")} htmlFor="design-tier">
            <select
              id="design-tier"
              value={tier}
              onChange={(event) => {
                setTier(event.target.value);
              }}
              className={inputClass}
            >
              {design.budgetTiers.map((key) => (
                <option key={key} value={key}>
                  {t(`tiers.${key}`)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("look.style")} htmlFor="design-style">
            <select
              id="design-style"
              value={style}
              onChange={(event) => {
                setStyle(event.target.value);
              }}
              className={inputClass}
            >
              <option value="">{t("look.noStyle")}</option>
              {design.styles.map((s) => (
                <option key={s.key} value={s.key}>
                  {t(`styles.${s.key}`)}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <fieldset className="flex flex-col gap-2">
          <legend className="text-sm font-semibold text-ink">{t("look.palette")}</legend>
          <div className="flex flex-wrap items-center gap-3">
            {palette.map((colour, i) => (
              <span key={i} className="flex items-center gap-1">
                <input
                  type="color"
                  value={colour}
                  aria-label={t("look.colour", { n: i + 1 })}
                  onChange={(event) => {
                    setPalette((now) => now.map((old, j) => (j === i ? event.target.value : old)));
                  }}
                  className="size-11 cursor-pointer rounded border border-line bg-surface p-1"
                />
                <button
                  type="button"
                  aria-label={t("look.removeColour", { n: i + 1 })}
                  onClick={() => {
                    setPalette((now) => now.filter((_, j) => j !== i));
                  }}
                  className={buttonClass("ghost")}
                >
                  {t("remove")}
                </button>
              </span>
            ))}
            {palette.length === 0 ? <span className="text-muted">{t("look.noPalette")}</span> : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {palette.length < PALETTE_MAX ? (
              <button
                type="button"
                onClick={() => {
                  setPalette((now) => [...now, "#ffffff"]);
                }}
                className={buttonClass("ghost")}
              >
                {t("look.addColour")}
              </button>
            ) : null}
            {starting.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setPalette(starting);
                }}
                className={buttonClass("secondary")}
              >
                {t("look.takePalette")}
              </button>
            ) : null}
          </div>
        </fieldset>
        <div className="max-w-3xl">
          <Field label={t("look.brief")} htmlFor="design-brief">
            <textarea
              id="design-brief"
              value={brief}
              onChange={(event) => {
                setBrief(event.target.value);
              }}
              rows={3}
              maxLength={2000}
              className={inputClass}
            />
          </Field>
        </div>
      </section>

      <section aria-labelledby="design-rooms" className="flex flex-col gap-4">
        <h2 id="design-rooms" className="text-lg font-bold text-ink">
          {t("rooms.title")}
        </h2>
        <p className="max-w-3xl text-sm text-ink-soft">
          {t("rooms.hint", { unit: tp(`form.lengthUnits.${design.lengthUnit}`) })}
        </p>
        {rooms.length === 0 ? <p className="text-muted">{t("rooms.none")}</p> : null}
        {rooms.map((r, ri) => {
          const rn = ri + 1;
          return (
            <fieldset key={ri} className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4">
              <legend className="px-1 font-semibold text-ink">
                {r.name.trim() === "" ? t("rooms.unnamed", { n: rn }) : r.name}
                {r.area ? ` (${tp("area", { area: r.area, unit })})` : ""}
              </legend>
              <div className="flex flex-wrap items-end gap-3">
                <div className="flex min-w-48 flex-1 flex-col gap-1">
                  <label htmlFor={`room-${String(ri)}-name`} className="text-sm font-semibold text-ink">
                    {t("rooms.name")}
                  </label>
                  <input
                    id={`room-${String(ri)}-name`}
                    value={r.name}
                    onChange={(event) => {
                      room(ri, { name: event.target.value });
                    }}
                    required
                    maxLength={120}
                    autoComplete="off"
                    className={inputClass}
                  />
                </div>
                <div className="flex w-48 flex-col gap-1">
                  <label htmlFor={`room-${String(ri)}-type`} className="text-sm font-semibold text-ink">
                    {t("rooms.type")}
                  </label>
                  <select
                    id={`room-${String(ri)}-type`}
                    value={r.type}
                    onChange={(event) => {
                      room(ri, { type: event.target.value });
                    }}
                    className={inputClass}
                  >
                    {roomTypes.map((type) => (
                      <option key={type} value={type}>
                        {tp.has(`roomTypes.${type}`) ? tp(`roomTypes.${type}`) : type}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  aria-label={t("rooms.removeNamed", { name: r.name.trim() === "" ? String(rn) : r.name })}
                  onClick={() => {
                    setRooms((now) => now.filter((_, i) => i !== ri));
                  }}
                  className={buttonClass("ghost")}
                >
                  {t("rooms.remove")}
                </button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {ROOM_ASPECTS.map((aspect) => (
                  <div key={aspect} className="flex flex-col gap-1">
                    <label
                      htmlFor={`room-${String(ri)}-${aspect}`}
                      className="text-sm font-semibold text-ink"
                    >
                      {t(`aspects.${aspect}`)}
                    </label>
                    <input
                      id={`room-${String(ri)}-${aspect}`}
                      value={r[aspect]}
                      onChange={(event) => {
                        room(ri, { [aspect]: event.target.value });
                      }}
                      maxLength={500}
                      autoComplete="off"
                      className={inputClass}
                    />
                  </div>
                ))}
                <div className="flex flex-col gap-1">
                  <label htmlFor={`room-${String(ri)}-notes`} className="text-sm font-semibold text-ink">
                    {t("rooms.notes")}
                  </label>
                  <input
                    id={`room-${String(ri)}-notes`}
                    value={r.notes}
                    onChange={(event) => {
                      room(ri, { notes: event.target.value });
                    }}
                    maxLength={1000}
                    autoComplete="off"
                    className={inputClass}
                  />
                  {ai && r.name.trim() !== "" ? (
                    <RoomWords
                      slug={slug}
                      designId={design.id}
                      ai={ai}
                      roomName={r.name.trim()}
                      room={() => ({
                        room: r.name.trim(),
                        roomType: r.type,
                        style: style === "" ? null : style,
                        chosen: {
                          finishes: r.finishes,
                          lighting: r.lighting,
                          ceiling: r.ceiling,
                          flooring: r.flooring,
                          walls: r.walls,
                        },
                        // What goes into the room, by its words only: no sizes, no quantities, no money.
                        items: r.items
                          .map((line) => line.description.trim().slice(0, 300))
                          .filter((words) => words !== "")
                          .slice(0, 40),
                        notes: r.notes.trim(),
                        locale,
                      })}
                      onUse={(words) => {
                        room(ri, { notes: words });
                      }}
                    />
                  ) : null}
                </div>
              </div>
              {r.warnings.length > 0 ? (
                <div role="note" className="rounded-lg border border-warn bg-warn-tint p-3 text-sm text-ink">
                  <p className="font-semibold">{t("problems.title")}</p>
                  <ul className="mt-1 list-disc ps-5">
                    {r.warnings.map((warning) => (
                      <li key={warning.n}>
                        {t("problems.line", {
                          n: warning.n,
                          what: warning.description,
                          why: warning.problems
                            .map((code) => (t.has(`problems.${code}`) ? t(`problems.${code}`) : code))
                            .join("; "),
                        })}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <div className="flex flex-col gap-2">
                <p className="text-sm font-semibold text-ink">{t("items.title")}</p>
                {r.planWalls.length > 0 ? (
                  <p className="max-w-3xl text-sm text-ink-soft">{t("items.placeHint")}</p>
                ) : null}
                {r.items.map((line, li) => {
                  const ln = li + 1;
                  const at = { room: r.name.trim() === "" ? String(rn) : r.name, n: ln };
                  const bad = (field: string): true | undefined =>
                    wrong.has(`${String(ri)}:${String(li)}:${field}`) || undefined;
                  return (
                    <div key={li} className="flex flex-wrap items-center gap-2 border-t border-line pt-2">
                      <input
                        value={line.description}
                        onChange={(event) => {
                          item(ri, li, { description: event.target.value });
                        }}
                        maxLength={300}
                        autoComplete="off"
                        aria-label={t("items.fields.description", at)}
                        placeholder={t("items.description")}
                        className={`${inputClass} min-w-44 flex-1`}
                      />
                      {catalogue.length > 0 ? (
                        <select
                          value={line.catalogItemId}
                          aria-label={t("items.fields.catalogue", at)}
                          aria-invalid={bad("catalogItemId")}
                          onChange={(event) => {
                            const picked = catalogue.find((c) => c.id === event.target.value);
                            item(ri, li, {
                              catalogItemId: event.target.value,
                              // An empty line takes the catalogue item's name; what is not said yet takes
                              // the item's usual size and how it is built.
                              ...(picked && line.description.trim() === ""
                                ? { description: picked.name }
                                : {}),
                              ...(picked?.usualWidthMm && line.width.trim() === ""
                                ? { width: `${picked.usualWidthMm} mm` }
                                : {}),
                              ...(picked?.usualHeightMm && line.height.trim() === ""
                                ? { height: `${picked.usualHeightMm} mm` }
                                : {}),
                              ...(picked?.usualDepthMm && line.depth.trim() === ""
                                ? { depth: `${picked.usualDepthMm} mm` }
                                : {}),
                              ...(picked?.shapeKind && line.kind === "box" ? { kind: picked.shapeKind } : {}),
                            });
                          }}
                          className={`${inputClass} w-52`}
                        >
                          <option value="">{t("items.notFromCatalogue")}</option>
                          {catalogue.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      ) : null}
                      {(["width", "height", "depth"] as const).map((field) => (
                        <input
                          key={field}
                          value={line[field]}
                          onChange={(event) => {
                            item(ri, li, { [field]: event.target.value });
                          }}
                          maxLength={40}
                          autoComplete="off"
                          dir="ltr"
                          aria-label={t(`items.fields.${field}`, at)}
                          aria-invalid={bad(field)}
                          placeholder={t(`items.${field}`)}
                          className={`${inputClass} w-24`}
                        />
                      ))}
                      <input
                        value={line.quantity}
                        onChange={(event) => {
                          item(ri, li, { quantity: event.target.value });
                        }}
                        maxLength={10}
                        inputMode="decimal"
                        autoComplete="off"
                        dir="ltr"
                        aria-label={t("items.fields.quantity", at)}
                        placeholder={t("items.quantity")}
                        className={`${inputClass} w-20`}
                      />
                      {r.planWalls.length > 0 ? (
                        <>
                          <select
                            value={line.wallKey !== "" ? line.wallKey : line.floor ? ON_FLOOR : ""}
                            aria-label={t("items.fields.wall", at)}
                            onChange={(event) => {
                              // A piece on the floor is moved on the 3D page; here it stays, or leaves the floor.
                              if (event.target.value !== ON_FLOOR)
                                item(ri, li, { wallKey: event.target.value, floor: null });
                            }}
                            className={`${inputClass} w-44`}
                          >
                            <option value="">{t("items.notPlaced")}</option>
                            {line.floor ? <option value={ON_FLOOR}>{t("items.onFloor")}</option> : null}
                            {r.planWalls.map((wall, wi) => {
                              const side = sideOfWall(r.planWalls, wall.key);
                              return (
                                <option key={wall.key} value={wall.key}>
                                  {side ? t(`items.sides.${side}`) : t("items.wallN", { n: wi + 1 })}
                                </option>
                              );
                            })}
                          </select>
                          {line.wallKey === "" ? null : (
                            <input
                              value={line.fromCorner}
                              onChange={(event) => {
                                item(ri, li, { fromCorner: event.target.value });
                              }}
                              maxLength={40}
                              autoComplete="off"
                              dir="ltr"
                              aria-label={t("items.fields.fromCorner", at)}
                              aria-invalid={bad("fromCorner")}
                              placeholder={t("items.fromCorner")}
                              className={`${inputClass} w-32`}
                            />
                          )}
                          {line.wallKey === "" && !line.floor ? null : (
                            <>
                              <select
                                value={line.kind}
                                aria-label={t("items.fields.kind", at)}
                                onChange={(event) => {
                                  item(ri, li, { kind: event.target.value });
                                }}
                                className={`${inputClass} w-40`}
                              >
                                {DESIGN_ITEM_KINDS.map((kind) => (
                                  <option key={kind} value={kind}>
                                    {t(`items.kinds.${kind}`)}
                                  </option>
                                ))}
                              </select>
                              <input
                                value={line.fromFloor}
                                onChange={(event) => {
                                  item(ri, li, { fromFloor: event.target.value });
                                }}
                                maxLength={40}
                                autoComplete="off"
                                dir="ltr"
                                aria-label={t("items.fields.fromFloor", at)}
                                aria-invalid={bad("fromFloor")}
                                placeholder={t("items.fromFloor")}
                                className={`${inputClass} w-32`}
                              />
                              <select
                                value={line.finish}
                                aria-label={t("items.fields.finish", at)}
                                onChange={(event) => {
                                  item(ri, li, { finish: event.target.value });
                                }}
                                className={`${inputClass} w-40`}
                              >
                                <option value="">{t("items.noFinish")}</option>
                                {/* The design's own colours, and the line's colour if it is no longer one of them. */}
                                {[...new Set([...palette, ...(line.finish === "" ? [] : [line.finish])])].map(
                                  (colour) => (
                                    <option key={colour} value={colour}>
                                      {palette.includes(colour)
                                        ? t("items.finishColour", { n: palette.indexOf(colour) + 1, colour })
                                        : t("items.finishOther", { colour })}
                                    </option>
                                  ),
                                )}
                              </select>
                            </>
                          )}
                        </>
                      ) : null}
                      <button
                        type="button"
                        aria-label={t("items.removeNamed", at)}
                        onClick={() => {
                          room(ri, { items: r.items.filter((_, j) => j !== li) });
                        }}
                        className={buttonClass("ghost")}
                      >
                        {t("remove")}
                      </button>
                    </div>
                  );
                })}
                {r.items.length < DESIGN_ITEMS_MAX ? (
                  <div>
                    <button
                      type="button"
                      aria-label={t("items.addIn", { room: r.name.trim() === "" ? String(rn) : r.name })}
                      onClick={() => {
                        room(ri, {
                          items: [
                            ...r.items,
                            {
                              catalogItemId: "",
                              description: "",
                              width: "",
                              height: "",
                              depth: "",
                              quantity: "1",
                              wallKey: "",
                              fromCorner: "",
                              floor: null,
                              kind: "box",
                              fromFloor: "",
                              finish: "",
                            },
                          ],
                        });
                      }}
                      className={buttonClass("ghost")}
                    >
                      {t("items.add")}
                    </button>
                  </div>
                ) : null}
              </div>
            </fieldset>
          );
        })}
        {rooms.length < DESIGN_ROOMS_MAX ? (
          <div>
            <button
              type="button"
              onClick={() => {
                setRooms((now) => [
                  ...now,
                  {
                    roomKey: null,
                    name: "",
                    type: "other",
                    area: null,
                    finishes: "",
                    lighting: "",
                    ceiling: "",
                    flooring: "",
                    walls: "",
                    notes: "",
                    planWalls: [],
                    warnings: [],
                    items: [],
                  },
                ]);
              }}
              className={buttonClass("secondary")}
            >
              {t("rooms.add")}
            </button>
          </div>
        ) : null}
      </section>
      <div>
        <button type="submit" className={buttonClass("primary")}>
          {t("save")}
        </button>
      </div>
    </form>
  );
}
