"use client";

import { pointAlong, type FloorPlan, type Pt } from "@designos/floorplan";
import { buttonClass } from "@designos/ui";
import type Konva from "konva";
import { useCallback, useEffect, useRef, useState } from "react";
import { Circle, Image as Picture, Layer, Line, Rect, Stage, Text } from "react-konva";

const HEIGHT = 480;
/** What is drawn or dragged lands on a centimetre. */
const SNAP_UM = 10_000;
/** A room that is drawn is at least 30 cm along each side: less is a slip of the hand. */
const DRAWN_MIN_UM = 300_000;
const snap = (um: number): number => Math.round(um / SNAP_UM) * SNAP_UM;

/** How the plan is shown: so many pixels to a micrometre, with this point of the plan at the top left. */
interface View {
  scale: number;
  x: number;
  y: number;
}

function fit(plan: FloorPlan, width: number, picture: { width: number; height: number } | null): View {
  const level = plan.levels[0];
  const points = [
    // The picture under the plan is part of what is shown.
    ...(picture
      ? [
          { x: 0, y: 0 },
          { x: picture.width, y: picture.height },
        ]
      : []),
    ...(level?.rooms.flatMap((room) => room.polygon) ?? []),
    ...(level?.walls.flatMap((wall) => [wall.start, wall.end]) ?? []),
  ];
  // An empty plan shows eight metres by six, starting at its corner.
  const box =
    points.length === 0
      ? { minX: 0, minY: 0, maxX: 8_000_000, maxY: 6_000_000 }
      : {
          minX: Math.min(...points.map((p) => p.x)),
          minY: Math.min(...points.map((p) => p.y)),
          maxX: Math.max(...points.map((p) => p.x)),
          maxY: Math.max(...points.map((p) => p.y)),
        };
  const margin = 600_000;
  const scale = Math.min(
    width / (box.maxX - box.minX + 2 * margin),
    HEIGHT / (box.maxY - box.minY + 2 * margin),
  );
  return { scale, x: box.minX - margin, y: box.minY - margin };
}

const colour = (name: string, fallback: string): string =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;

/**
 * The plan on a canvas (Konva): rooms that are picked up and moved, reshaped by their corners, and drawn anew
 * as rectangles. It only shows the plan and says what the hand did; the editor around it changes the plan, and
 * everything that is done here can also be done in the editor's table, from the keyboard.
 */
export default function PlanCanvas({
  plan,
  selected,
  tool,
  areas,
  pictureUrl,
  labels,
  onSelect,
  onMove,
  onCorner,
  onDraw,
}: {
  plan: FloorPlan;
  selected: string | null;
  tool: "select" | "room";
  /** Each room's area as it is shown, by the room's id. */
  areas: Record<string, string>;
  /** The drawing the plan is traced over, served by this site; none for a plan without a picture. */
  pictureUrl: string | null;
  labels: { canvas: string; zoomIn: string; zoomOut: string; fit: string };
  onSelect: (id: string | null) => void;
  onMove: (id: string, dx: number, dy: number) => void;
  onCorner: (id: string, corner: number, to: Pt) => void;
  onDraw: (polygon: Pt[]) => void;
}) {
  const holder = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [view, setView] = useState<View | null>(null);
  const [drawing, setDrawing] = useState<{ from: Pt; to: Pt } | null>(null);
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [colours, setColours] = useState({
    room: "#efebe3",
    wall: "#3f4641",
    ink: "#1c1f1d",
    accent: "#1f5c4d",
    gap: "#ffffff",
  });
  const level = plan.levels[0];

  useEffect(() => {
    setColours({
      room: colour("--color-tint", "#efebe3"),
      wall: colour("--color-ink-soft", "#3f4641"),
      ink: colour("--color-ink", "#1c1f1d"),
      accent: colour("--color-accent", "#1f5c4d"),
      gap: colour("--color-surface", "#ffffff"),
    });
    const el = holder.current;
    if (!el) return;
    const measure = (): void => {
      setWidth(Math.floor(el.clientWidth));
    };
    measure();
    const watcher = new ResizeObserver(measure);
    watcher.observe(el);
    return () => {
      watcher.disconnect();
    };
  }, []);
  // The picture is as large in the flat as its pixels are at the plan's scale.
  const perPixel = plan.scale.umPerPixel ?? 0;
  const picture =
    image && perPixel > 0
      ? { width: image.naturalWidth * perPixel, height: image.naturalHeight * perPixel }
      : null;
  const pictureWidth = picture?.width ?? 0;
  const pictureHeight = picture?.height ?? 0;
  useEffect(() => {
    if (!pictureUrl) {
      setImage(null);
      return;
    }
    const loading = new window.Image();
    loading.onload = () => {
      setImage(loading);
      // With the picture there, everything is put in view again.
      setView(null);
    };
    loading.src = pictureUrl;
    return () => {
      loading.onload = null;
    };
  }, [pictureUrl]);
  // The first time the canvas has a width, the whole plan is put in view.
  useEffect(() => {
    if (width > 0 && view === null)
      setView(fit(plan, width, pictureWidth > 0 ? { width: pictureWidth, height: pictureHeight } : null));
  }, [width, view, plan, pictureWidth, pictureHeight]);

  const at = useCallback(
    (stage: Konva.Stage | null): Pt | null => {
      const pointer = stage?.getPointerPosition();
      if (!pointer || !view) return null;
      return { x: snap(view.x + pointer.x / view.scale), y: snap(view.y + pointer.y / view.scale) };
    },
    [view],
  );
  const zoom = (by: number): void => {
    setView((now) => {
      if (!now) return now;
      // About the middle of what is shown.
      const cx = now.x + width / 2 / now.scale;
      const cy = now.y + HEIGHT / 2 / now.scale;
      const scale = now.scale * by;
      return { scale, x: cx - width / 2 / scale, y: cy - HEIGHT / 2 / scale };
    });
  };

  const start = (stage: Konva.Stage | null, onStage: boolean): void => {
    if (tool === "room") {
      const from = at(stage);
      if (from) setDrawing({ from, to: from });
    } else if (onStage) onSelect(null);
  };
  const move = (stage: Konva.Stage | null): void => {
    if (!drawing) return;
    const to = at(stage);
    if (to) setDrawing({ from: drawing.from, to });
  };
  const end = (): void => {
    if (!drawing) return;
    const x = Math.min(drawing.from.x, drawing.to.x);
    const y = Math.min(drawing.from.y, drawing.to.y);
    const w = Math.abs(drawing.to.x - drawing.from.x);
    const h = Math.abs(drawing.to.y - drawing.from.y);
    setDrawing(null);
    if (w >= DRAWN_MIN_UM && h >= DRAWN_MIN_UM)
      onDraw([
        { x, y },
        { x: x + w, y },
        { x: x + w, y: y + h },
        { x, y: y + h },
      ]);
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => {
            zoom(1.25);
          }}
          className={buttonClass("ghost")}
        >
          {labels.zoomIn}
        </button>
        <button
          type="button"
          onClick={() => {
            zoom(0.8);
          }}
          className={buttonClass("ghost")}
        >
          {labels.zoomOut}
        </button>
        <button
          type="button"
          onClick={() => {
            setView(fit(plan, width, picture));
          }}
          className={buttonClass("ghost")}
        >
          {labels.fit}
        </button>
      </div>
      <div
        ref={holder}
        role="img"
        aria-label={labels.canvas}
        data-testid="plan-canvas"
        data-rooms={level?.rooms.length ?? 0}
        data-openings={level?.openings.length ?? 0}
        data-picture={picture ? "shown" : "none"}
        className={`overflow-hidden rounded-xl border border-line bg-surface ${tool === "room" ? "cursor-crosshair" : ""}`}
        style={{ height: HEIGHT, touchAction: "none" }}
      >
        {view && width > 0 ? (
          <Stage
            width={width}
            height={HEIGHT}
            onMouseDown={(e) => {
              start(e.target.getStage(), e.target === e.target.getStage());
            }}
            onTouchStart={(e) => {
              start(e.target.getStage(), e.target === e.target.getStage());
            }}
            onMouseMove={(e) => {
              move(e.target.getStage());
            }}
            onTouchMove={(e) => {
              move(e.target.getStage());
            }}
            onMouseUp={end}
            onTouchEnd={end}
          >
            <Layer scaleX={view.scale} scaleY={view.scale} x={-view.x * view.scale} y={-view.y * view.scale}>
              {image && picture ? (
                <Picture
                  image={image}
                  x={0}
                  y={0}
                  width={picture.width}
                  height={picture.height}
                  listening={false}
                />
              ) : null}
              {(level?.rooms ?? []).map((room) => (
                <Line
                  key={room.id}
                  points={room.polygon.flatMap((p) => [p.x, p.y])}
                  closed
                  fill={colours.room}
                  // Over a picture a room is see-through, so that what is traced stays in sight.
                  opacity={picture ? 0.55 : 1}
                  stroke={room.id === selected ? colours.accent : colours.wall}
                  strokeWidth={room.id === selected ? 3 : 1}
                  strokeScaleEnabled={false}
                  draggable={tool === "select"}
                  listening={tool === "select"}
                  onMouseDown={() => {
                    onSelect(room.id);
                  }}
                  onTouchStart={() => {
                    onSelect(room.id);
                  }}
                  onDragEnd={(e) => {
                    const dx = snap(e.target.x());
                    const dy = snap(e.target.y());
                    e.target.position({ x: 0, y: 0 });
                    if (dx !== 0 || dy !== 0) onMove(room.id, dx, dy);
                  }}
                />
              ))}
              {(level?.walls ?? []).map((wall) => (
                <Line
                  key={wall.id}
                  points={[wall.start.x, wall.start.y, wall.end.x, wall.end.y]}
                  stroke={colours.wall}
                  strokeWidth={wall.thicknessUm}
                  listening={false}
                />
              ))}
              {/* A door or a window is a gap in its wall: light, with a firm line through it for a window. */}
              {(level?.openings ?? []).map((opening) => {
                const wall = level?.walls.find((w) => w.id === opening.wallId);
                if (!wall) return null;
                const from = pointAlong(wall, opening.offsetUm);
                const to = pointAlong(wall, opening.offsetUm + opening.widthUm);
                return [
                  <Line
                    key={opening.id}
                    points={[from.x, from.y, to.x, to.y]}
                    stroke={colours.gap}
                    strokeWidth={wall.thicknessUm * 0.8}
                    listening={false}
                  />,
                  <Line
                    key={`${opening.id}:mark`}
                    points={[from.x, from.y, to.x, to.y]}
                    stroke={colours.accent}
                    strokeWidth={opening.kind === "window" ? 3 : 1}
                    strokeScaleEnabled={false}
                    {...(opening.kind === "window" ? {} : { dash: [4, 3] })}
                    listening={false}
                  />,
                ];
              })}
              {tool === "select"
                ? (level?.rooms.find((room) => room.id === selected)?.polygon ?? []).map((p, corner) => (
                    <Circle
                      key={`${String(corner)}:${String(p.x)}:${String(p.y)}`}
                      x={p.x}
                      y={p.y}
                      radius={7 / view.scale}
                      fill={colours.accent}
                      draggable
                      onDragEnd={(e) => {
                        if (selected)
                          onCorner(selected, corner, { x: snap(e.target.x()), y: snap(e.target.y()) });
                      }}
                    />
                  ))
                : null}
              {drawing ? (
                <Rect
                  x={Math.min(drawing.from.x, drawing.to.x)}
                  y={Math.min(drawing.from.y, drawing.to.y)}
                  width={Math.abs(drawing.to.x - drawing.from.x)}
                  height={Math.abs(drawing.to.y - drawing.from.y)}
                  stroke={colours.accent}
                  strokeWidth={2}
                  strokeScaleEnabled={false}
                  dash={[6, 4]}
                  listening={false}
                />
              ) : null}
            </Layer>
            {/* Names and areas are written in pixels, on a layer of their own: a font sized in micrometres is no font. */}
            <Layer listening={false}>
              {(level?.rooms ?? []).map((room) => {
                const xs = room.polygon.map((p) => p.x);
                const ys = room.polygon.map((p) => p.y);
                const left = (Math.min(...xs) - view.x) * view.scale;
                const middle = ((Math.min(...ys) + Math.max(...ys)) / 2 - view.y) * view.scale;
                return (
                  <Text
                    key={room.id}
                    x={left}
                    y={middle - 16}
                    width={(Math.max(...xs) - Math.min(...xs)) * view.scale}
                    align="center"
                    text={`${room.name}\n${areas[room.id] ?? ""}`}
                    fontSize={13}
                    lineHeight={1.3}
                    fill={colours.ink}
                  />
                );
              })}
            </Layer>
          </Stage>
        ) : null}
      </div>
    </div>
  );
}
