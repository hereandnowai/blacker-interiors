import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BLENDER_SCRIPT,
  createBlenderRenderer,
  createMockRenderer,
  createRenderProvider,
  isPng,
  RENDER_QUALITIES,
  RenderError,
  type RenderJob,
} from "../src/index.js";

const job: RenderJob = {
  scene: { version: 1, height: 3, floors: [], walls: [], modules: [], cameras: [] },
  camera: { from: { x: 0, y: 0, z: 1.5 }, to: { x: 2, y: 2, z: 1 }, fovDeg: 70 },
  ...RENDER_QUALITIES.draft,
};
const PIXEL =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

/**
 * A program that stands in for Blender in these tests: it is started the way Blender is, and does what its name
 * says with the job file and the place for the picture that it is handed after "--". What it was told is kept in
 * a folder of its own, because the folder it is handed is removed afterwards.
 */
function pretendBlender(behaviour: "paints" | "fails" | "hangs" | "paints nothing" | "leaves"): {
  bin: string;
  seen: () => { flags: string[]; job: RenderJob & { threads: number } };
} {
  const folder = mkdtempSync(join(tmpdir(), "pretend-blender-"));
  const bin = join(folder, "blender.mjs");
  const seen = join(folder, "seen.json");
  writeFileSync(
    bin,
    `#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
const cut = process.argv.indexOf("--");
const args = process.argv.slice(cut + 1);
const how = ${JSON.stringify(behaviour)};
writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ flags: process.argv.slice(2, cut), job: JSON.parse(readFileSync(args[0], "utf8")) }));
if (how === "fails") { console.error("line one\\nTraceback\\nKeyError: 'scene'"); process.exit(1); }
if (how === "hangs") setInterval(() => undefined, 1000);
if (how === "paints") writeFileSync(args[1], Buffer.from(${JSON.stringify(PIXEL)}, "base64"));
if (how === "paints nothing") writeFileSync(args[1], "not a picture");
`,
  );
  chmodSync(bin, 0o755);
  return {
    bin,
    seen: () =>
      JSON.parse(readFileSync(seen, "utf8")) as { flags: string[]; job: RenderJob & { threads: number } },
  };
}
const working = (): string[] => readdirSync(tmpdir()).filter((name) => name.startsWith("designos-render-"));

describe("the stand-in painter", () => {
  it("answers at once with a picture and remembers what it was asked for", async () => {
    const mock = createMockRenderer();
    const made = await mock.render(job);
    expect(isPng(made.png)).toBe(true);
    expect(mock.jobs).toEqual([job]);
    expect(mock.name).toBe("mock");
  });
});

describe("Blender as a separate program", () => {
  it("is handed a job file and our script, and its picture is read back; nothing is left behind", async () => {
    const before = new Set(working());
    const pretend = pretendBlender("paints");
    const painter = createBlenderRenderer({ bin: pretend.bin, threads: 3 });
    const made = await painter.render(job);
    expect(isPng(made.png)).toBe(true);
    expect(made.ms).toBeGreaterThanOrEqual(0);
    expect(painter.name).toBe("blender");
    // In the background, without anyone's own settings, and so that an error in the script is an error.
    expect(pretend.seen().flags).toEqual([
      "--background",
      "--factory-startup",
      "--python-exit-code",
      "1",
      "--python",
      BLENDER_SCRIPT,
    ]);
    expect(pretend.seen().job).toMatchObject({ width: 1280, height: 960, samples: 32, threads: 3 });
    expect(pretend.seen().job.camera).toEqual(job.camera);
    expect(existsSync(BLENDER_SCRIPT)).toBe(true);
    // The folder it worked in is gone.
    expect(working().filter((name) => !before.has(name))).toEqual([]);
  });

  it("says what Blender said when it gives up, and that a picture is missing when there is none", async () => {
    await expect(
      createBlenderRenderer({ bin: pretendBlender("fails").bin }).render(job),
    ).rejects.toMatchObject({
      name: "RenderError",
      code: "failed",
      message: expect.stringContaining("KeyError: 'scene'") as unknown,
    });
    await expect(
      createBlenderRenderer({ bin: pretendBlender("paints nothing").bin }).render(job),
    ).rejects.toThrow("Blender left no picture");
    // It ended well and left no file at all.
    await expect(createBlenderRenderer({ bin: pretendBlender("leaves").bin }).render(job)).rejects.toThrow(
      "Blender left no picture",
    );
    await expect(
      createBlenderRenderer({ bin: join(tmpdir(), "no-such-blender") }).render(job),
    ).rejects.toThrow("Blender could not be started");
  });

  it("stops a render that runs over its time, and leaves nothing behind then either", async () => {
    const before = new Set(working());
    const slow = createBlenderRenderer({ bin: pretendBlender("hangs").bin, timeoutMs: 400 });
    const failed: unknown = await slow.render(job).catch((err: unknown) => err);
    expect(failed).toBeInstanceOf(RenderError);
    expect((failed as RenderError).code).toBe("timeout");
    expect(working().filter((name) => !before.has(name))).toEqual([]);
  });
});

describe("the painter the settings ask for", () => {
  it("is none when rendering is off, the stand-in, or Blender with its program named", () => {
    expect(createRenderProvider({ provider: "off" })).toBeNull();
    expect(createRenderProvider({ provider: "mock" })?.name).toBe("mock");
    expect(
      createRenderProvider({ provider: "blender", blenderBin: "/x/blender", timeoutMs: 1000, threads: 2 })
        ?.name,
    ).toBe("blender");
    expect(
      createRenderProvider({ provider: "blender", blenderBin: "/x/blender", script: "/x/s.py" })?.name,
    ).toBe("blender");
    expect(() => createRenderProvider({ provider: "blender" })).toThrow("BLENDER_BIN is required");
  });
});
