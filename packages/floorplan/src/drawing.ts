import type { FloorPlan } from "./generated/floorplan.js";
import { pointAlong } from "./walls.js";

/**
 * A plan as lines to draw, in millimetres (a plan's own micrometres make needlessly long numbers on a page):
 * each room's outline, each wall as a stretch with its thickness, and each door or window as the stretch of its
 * wall that it opens. Whatever draws it (the page, the deck) gets the same picture from the same measurements.
 */
export interface PlanDrawingData {
  /** The box around everything that is drawn, with a margin. */
  box: { x: number; y: number; width: number; height: number };
  rooms: { id: string; name: string; points: [number, number][]; middle: [number, number]; width: number }[];
  walls: { x1: number; y1: number; x2: number; y2: number; thickness: number }[];
  gaps: { x1: number; y1: number; x2: number; y2: number; thickness: number }[];
}

const mm = (um: number): number => Math.round(um) / 1000;

/** What to draw of a plan; null for a plan without rooms, which has nothing to show. */
export function drawingOf(plan: FloorPlan, marginUm = 200_000): PlanDrawingData | null {
  const level = plan.levels[0];
  if (!level || level.rooms.length === 0) return null;
  const points = [
    ...level.rooms.flatMap((room) => room.polygon),
    ...level.walls.flatMap((wall) => [wall.start, wall.end]),
  ];
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const x = Math.min(...xs) - marginUm;
  const y = Math.min(...ys) - marginUm;
  return {
    box: {
      x: mm(x),
      y: mm(y),
      width: mm(Math.max(...xs) + marginUm - x),
      height: mm(Math.max(...ys) + marginUm - y),
    },
    rooms: level.rooms.map((room) => {
      const rx = room.polygon.map((p) => p.x);
      const ry = room.polygon.map((p) => p.y);
      return {
        id: room.id,
        name: room.name,
        points: room.polygon.map((p): [number, number] => [mm(p.x), mm(p.y)]),
        middle: [mm((Math.min(...rx) + Math.max(...rx)) / 2), mm((Math.min(...ry) + Math.max(...ry)) / 2)],
        width: mm(Math.max(...rx) - Math.min(...rx)),
      };
    }),
    walls: level.walls.map((wall) => ({
      x1: mm(wall.start.x),
      y1: mm(wall.start.y),
      x2: mm(wall.end.x),
      y2: mm(wall.end.y),
      thickness: mm(wall.thicknessUm),
    })),
    gaps: level.openings.flatMap((opening) => {
      const wall = level.walls.find((w) => w.id === opening.wallId);
      if (!wall) return [];
      const from = pointAlong(wall, opening.offsetUm);
      const to = pointAlong(wall, opening.offsetUm + opening.widthUm);
      return [
        { x1: mm(from.x), y1: mm(from.y), x2: mm(to.x), y2: mm(to.y), thickness: mm(wall.thicknessUm) },
      ];
    }),
  };
}
