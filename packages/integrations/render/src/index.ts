import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Photo-like pictures of a furnished flat (ADR-0013). The scene is the one `sceneOf` of `packages/floorplan`
 * makes; this package only hands it to a painter and takes a PNG back. The painter is Blender, started as a
 * separate program with a job file and the script in `../blender/` (which alone is under Blender's licence), or a
 * stand-in that answers at once with a small picture, for tests and development. Rendering is off unless a
 * provider is chosen.
 */

/** A point in the scene: metres, x right and y down the plan, z up. */
export interface ScenePoint {
  x: number;
  y: number;
  z: number;
}

/** One picture to make: the scene as it is, where the eye is and what it looks at, and how large and careful. */
export interface RenderJob {
  /** The scene as `sceneOf` made it; it is passed on as it is. */
  scene: unknown;
  camera: { from: ScenePoint; to: ScenePoint; fovDeg: number };
  width: number;
  height: number;
  /** Rays per pixel: more is cleaner and slower. */
  samples: number;
}

export interface RenderResult {
  png: Uint8Array;
  /** How long the painter took, in milliseconds. */
  ms: number;
}

/** Why a render failed, in a word the worker records: it took too long, or the painter gave up. */
export class RenderError extends Error {
  constructor(
    readonly code: "timeout" | "failed",
    message: string,
  ) {
    super(message);
    this.name = "RenderError";
  }
}

export interface RenderProvider {
  readonly name: "mock" | "blender";
  render(job: RenderJob): Promise<RenderResult>;
}

/** How a draft and a final picture are made (PV-Q2): four to three, as a sheet of the deck is. */
export const RENDER_QUALITIES = {
  draft: { width: 1280, height: 960, samples: 32 },
  final: { width: 1920, height: 1440, samples: 128 },
} as const;
export type RenderQuality = keyof typeof RENDER_QUALITIES;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
export const isPng = (bytes: Uint8Array): boolean => PNG_SIGNATURE.every((byte, i) => bytes[i] === byte);

/** One grey pixel: what the stand-in paints. */
const STAND_IN = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

/** The stand-in: answers at once with a picture of one pixel, and remembers what it was asked for. */
export function createMockRenderer(): RenderProvider & { jobs: RenderJob[] } {
  const jobs: RenderJob[] = [];
  return {
    name: "mock",
    jobs,
    render(job) {
      jobs.push(job);
      return Promise.resolve({ png: new Uint8Array(STAND_IN), ms: 0 });
    },
  };
}

/** The script that draws a scene inside Blender, as it lies beside this package. */
export const BLENDER_SCRIPT = fileURLToPath(new URL("../blender/render_scene.py", import.meta.url));

/**
 * Blender as a separate program: a job file and an empty place for the picture in a folder of their own, the
 * program started in the background with our script, the picture read back, the folder removed. A render that
 * runs over its time is stopped. Only the last lines of what Blender said are kept in an error.
 */
export function createBlenderRenderer(o: {
  /** The Blender to start. */
  bin: string;
  script?: string;
  /** How long a render may take; default ten minutes. */
  timeoutMs?: number;
  /** How many processor threads Blender may use; 0 leaves it to Blender. */
  threads?: number;
}): RenderProvider {
  const script = o.script ?? BLENDER_SCRIPT;
  const timeoutMs = o.timeoutMs ?? 600_000;
  return {
    name: "blender",
    async render(job) {
      const folder = await mkdtemp(join(tmpdir(), "designos-render-"));
      const started = Date.now();
      try {
        const jobFile = join(folder, "job.json");
        const outFile = join(folder, "out.png");
        await writeFile(jobFile, JSON.stringify({ ...job, threads: o.threads ?? 0 }));
        await new Promise<void>((resolve, reject) => {
          const child = spawn(
            o.bin,
            [
              "--background",
              "--factory-startup",
              "--python-exit-code",
              "1",
              "--python",
              script,
              "--",
              jobFile,
              outFile,
            ],
            { stdio: ["ignore", "ignore", "pipe"] },
          );
          let said = "";
          child.stderr.on("data", (chunk: Buffer) => {
            said = (said + chunk.toString("utf8")).slice(-2_000);
          });
          const timer = setTimeout(() => {
            child.kill("SIGKILL");
            reject(new RenderError("timeout", `The render took longer than ${String(timeoutMs / 1000)} s`));
          }, timeoutMs);
          child.on("error", (err) => {
            clearTimeout(timer);
            reject(new RenderError("failed", `Blender could not be started: ${err.message}`));
          });
          child.on("close", (code) => {
            clearTimeout(timer);
            if (code === 0) resolve();
            else
              reject(
                new RenderError(
                  "failed",
                  `Blender ended with ${String(code)}: ${said.trim().split("\n").slice(-3).join(" | ")}`,
                ),
              );
          });
        });
        const png = await readFile(outFile).catch(() => null);
        if (!png || !isPng(png)) throw new RenderError("failed", "Blender left no picture");
        return { png: new Uint8Array(png), ms: Date.now() - started };
      } finally {
        await rm(folder, { recursive: true, force: true }).catch(() => undefined);
      }
    },
  };
}

/** The painter the settings ask for; null when rendering is off. */
export function createRenderProvider(o: {
  provider: "off" | "mock" | "blender";
  blenderBin?: string | undefined;
  script?: string | undefined;
  timeoutMs?: number | undefined;
  threads?: number | undefined;
}): RenderProvider | null {
  if (o.provider === "off") return null;
  if (o.provider === "mock") return createMockRenderer();
  if (!o.blenderBin) throw new Error("BLENDER_BIN is required when RENDER_PROVIDER is blender");
  return createBlenderRenderer({
    bin: o.blenderBin,
    ...(o.script ? { script: o.script } : {}),
    ...(o.timeoutMs === undefined ? {} : { timeoutMs: o.timeoutMs }),
    ...(o.threads === undefined ? {} : { threads: o.threads }),
  });
}
