import { drawingOf, FloorPlanError, readFloorPlan, type FloorPlan } from "@designos/floorplan";

/**
 * A floor plan drawn to scale from its own measurements (P3-Q3): rooms as their outlines, walls at their
 * thickness, doors and windows as gaps in their walls, each room with its name and its area. The lines come
 * from `drawingOf`, the same function the design deck prints from. It is a picture of what the table beside it
 * says, so it carries one label for screen readers and its texts are hidden from them. A plan is not mirrored
 * for a right-to-left language. Nothing is drawn for a document that is not a plan, or for a plan without rooms.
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
  const drawing = drawingOf(plan);
  if (!drawing) return null;
  const { box } = drawing;
  const letter = Math.max(box.width, box.height) / 55;
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`${String(box.x)} ${String(box.y)} ${String(box.width)} ${String(box.height)}`}
      direction="ltr"
      className="h-auto w-full max-w-3xl rounded-xl border border-line bg-surface"
    >
      {drawing.rooms.map((room) => (
        <polygon
          key={room.id}
          points={room.points.map((p) => `${String(p[0])},${String(p[1])}`).join(" ")}
          className="fill-tint"
        />
      ))}
      {drawing.walls.map((wall, i) => (
        <line
          key={i}
          x1={wall.x1}
          y1={wall.y1}
          x2={wall.x2}
          y2={wall.y2}
          strokeWidth={wall.thickness}
          className="stroke-ink-soft"
        />
      ))}
      {drawing.gaps.map((gap, i) => (
        <line
          key={i}
          x1={gap.x1}
          y1={gap.y1}
          x2={gap.x2}
          y2={gap.y2}
          strokeWidth={gap.thickness * 0.8}
          className="stroke-surface"
        />
      ))}
      <g aria-hidden="true" textAnchor="middle" className="fill-ink">
        {drawing.rooms.map((room) => {
          // A long name is made smaller so that it stays inside its room.
          const size = Math.min(letter, (room.width / Math.max(4, room.name.length)) * 1.6);
          return (
            <text key={room.id} x={room.middle[0]} y={room.middle[1]} fontSize={size}>
              <tspan x={room.middle[0]} fontWeight="700">
                {room.name}
              </tspan>
              <tspan x={room.middle[0]} dy={size * 1.3}>
                {areas[room.id] ?? ""}
              </tspan>
            </text>
          );
        })}
      </g>
    </svg>
  );
}
