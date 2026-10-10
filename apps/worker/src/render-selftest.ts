import { createBlenderRenderer, isPng } from "@designos/integrations-render";

/**
 * Proves that this installation can render: hands a small room to the Blender that `BLENDER_BIN` names and
 * checks that a picture of the size asked for comes back. It needs no database, no queue and no network, so it
 * can be run in a freshly built render image (`node --import tsx src/render-selftest.ts`), under the same
 * restrictions the render worker runs with in production. Exits with 1 and the reason when anything is missing
 * (the program, a system library).
 */
const bin = process.env.BLENDER_BIN;
if (!bin) {
  console.error("render selftest: BLENDER_BIN is not set");
  process.exit(1);
}
const box = (x: number, y: number, length: number, thickness: number, angleDeg: number) => ({
  centre: { x, y, z: 1.5 },
  size: { length, thickness, height: 3 },
  angleDeg,
});
// A room of 3 m by 3 m with a cupboard against its back wall, seen from a corner.
const scene = {
  version: 1,
  height: 3,
  floors: [
    {
      roomId: "r1",
      name: "Room",
      type: "other",
      points: [
        [0, 0],
        [3, 0],
        [3, 3],
        [0, 3],
      ],
    },
  ],
  walls: [
    box(1.5, 0, 3, 0.15, 0),
    box(3, 1.5, 3, 0.15, 90),
    box(1.5, 3, 3, 0.15, 0),
    box(0, 1.5, 3, 0.15, 90),
  ].map((wall, i) => ({ ...wall, wallId: `w${String(i)}`, part: "wall" })),
  modules: [
    {
      key: "1.1",
      roomId: "r1",
      kind: "box",
      finish: "#8a5a3c",
      parts: [
        {
          role: "carcass",
          centre: { x: 1.5, y: 0.4, z: 1 },
          size: { length: 1.2, thickness: 0.6, height: 2 },
          angleDeg: 0,
        },
      ],
    },
  ],
  cameras: [],
};
try {
  const started = Date.now();
  const made = await createBlenderRenderer({ bin, timeoutMs: 240_000, threads: 2 }).render({
    scene,
    camera: { from: { x: 2.6, y: 2.6, z: 1.5 }, to: { x: 1.5, y: 1, z: 1.1 }, fovDeg: 70 },
    width: 320,
    height: 240,
    samples: 8,
  });
  const png = Buffer.from(made.png);
  const size = [png.readUInt32BE(16), png.readUInt32BE(20)];
  if (!isPng(made.png) || size[0] !== 320 || size[1] !== 240)
    throw new Error(`unexpected picture ${size.join("x")}`);
  console.log(
    `render selftest ok: ${String(size[0])}x${String(size[1])}, ${String(png.length)} bytes, ${String(Math.round((Date.now() - started) / 1000))} s`,
  );
} catch (err) {
  console.error(`render selftest failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
