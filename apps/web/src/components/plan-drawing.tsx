import { FloorPlanError, pointAlong, readFloorPlan, type FloorPlan, type Room } from "@designos/floorplan";

/** Lengths in the drawing are millimetres: the plan's micrometres would make needlessly long numbers. */
const mm = (um: number): number => um / 1000;

function boxOf(plan: FloorPlan): { x: number; y: number; width: number; height: number } | null {
  const level = plan.levels[0];
  const points = [
    ...(level?.rooms.flatMap((room) => room.polygon) ?? []),
    ...(level?.walls.flatMap((wall) => [wall.start, wall.end]) ?? []),
  ];
  if (points.length === 0) return null;
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const pad = 200_000;
  const x = Math.min(...xs) - pad;
  const y = Math.min(...ys) - pad;
  return { x: mm(x), y: mm(y), width: mm(Math.max(...xs) + pad - x), height: mm(Math.max(...ys) + pad - y) };
}

const middle = (room: Room): { x: number; y: number; width: number } => {
  const xs = room.polygon.map((p) => p.x);
  const ys = room.polygon.map((p) => p.y);
  return {
    x: mm((Math.min(...xs) + Math.max(...xs)) / 2),
    y: mm((Math.min(...ys) + Math.max(...ys)) / 2),
    width: mm(Math.max(...xs) - Math.min(...xs)),
  };
};

/**
 * A floor plan drawn to scale from its own measurements (P3-Q3): rooms as their outlines, walls at their
 * thickness, each room with its name and its area. It is a picture of what the table beside it says, so it
 * carries one label for screen readers and its texts are hidden from them. A plan is not mirrored for a
 * right-to-left language. Nothing is drawn for a document that is not a plan, or for a plan without rooms.
 */
export function PlanDrawing({
  data,
  label,
  areas,
}: {
  /** The plan's document as the API gave it. */
  data: unknown;
  /** What the picture shows, for screen readers. */
  label: string;
  /** Each room's area as it is shown, by the room's id in the plan. */
  areas: Record<string, string>;
}) {
  let plan: FloorPlan;
  try {
    plan = readFloorPlan(data);
  } catch (err) {
    if (err instanceof FloorPlanError) return null;
    throw err;
  }
  const box = boxOf(plan);
  const level = plan.levels[0];
  if (!box || !level || level.rooms.length === 0) return null;
  const letter = Math.max(box.width, box.height) / 55;
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`${String(box.x)} ${String(box.y)} ${String(box.width)} ${String(box.height)}`}
      direction="ltr"
      className="h-auto w-full max-w-3xl rounded-xl border border-line bg-surface"
    >
      {level.rooms.map((room) => (
        <polygon
          key={room.id}
          points={room.polygon.map((p) => `${String(mm(p.x))},${String(mm(p.y))}`).join(" ")}
          className="fill-tint"
        />
      ))}
      {level.walls.map((wall) => (
        <line
          key={wall.id}
          x1={mm(wall.start.x)}
          y1={mm(wall.start.y)}
          x2={mm(wall.end.x)}
          y2={mm(wall.end.y)}
          strokeWidth={mm(wall.thicknessUm)}
          className="stroke-ink-soft"
        />
      ))}
      {level.openings.map((opening) => {
        const wall = level.walls.find((w) => w.id === opening.wallId);
        if (!wall) return null;
        const from = pointAlong(wall, opening.offsetUm);
        const to = pointAlong(wall, opening.offsetUm + opening.widthUm);
        // A door or a window is a gap in its wall.
        return (
          <line
            key={opening.id}
            x1={mm(from.x)}
            y1={mm(from.y)}
            x2={mm(to.x)}
            y2={mm(to.y)}
            strokeWidth={mm(wall.thicknessUm) * 0.8}
            className="stroke-surface"
          />
        );
      })}
      <g aria-hidden="true" textAnchor="middle" className="fill-ink">
        {level.rooms.map((room) => {
          const at = middle(room);
          // A long name is made smaller so that it stays inside its room.
          const size = Math.min(letter, (at.width / Math.max(4, room.name.length)) * 1.6);
          return (
            <text key={room.id} x={at.x} y={at.y} fontSize={size}>
              <tspan x={at.x} fontWeight="700">
                {room.name}
              </tspan>
              <tspan x={at.x} dy={size * 1.3}>
                {areas[room.id] ?? ""}
              </tspan>
            </text>
          );
        })}
      </g>
    </svg>
  );
}
