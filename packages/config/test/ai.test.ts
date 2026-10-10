import { describe, expect, it } from "vitest";
import {
  AI_JOB_STATUSES,
  AI_REFUSALS,
  AI_OUTCOMES,
  AI_TASKS,
  PROMPT_VERSION,
  aiCallSchema,
  finishAiJobSchema,
  releaseAiJobSchema,
  takeAiPoolSchema,
} from "../src/ai.js";
import { loadAllowlist, repoAllowlistPath } from "../src/ai-allowlist.js";

const TENANT = "0b0f3c1e-6f0f-4f5e-9a55-0d6a3f1f2a10";
// Model names are never written in a test: they are read from the approved file (Rule 3).
// The approved file is found from where this package is, not from where the test was started.
const approved = loadAllowlist(repoAllowlistPath());
const model = approved.providers.groq.models[0] ?? "";

describe("AI job rules", () => {
  it("has a chain in the approved file for every task a job may name", () => {
    for (const task of AI_TASKS) expect(approved.chains[task]).toBeDefined();
    expect(AI_JOB_STATUSES).toContain("final");
    expect(AI_OUTCOMES).toContain("cached");
  });

  it("names a prompt by a file name and a version", () => {
    expect(PROMPT_VERSION.test("floorplan-read.v1")).toBe(true);
    expect(PROMPT_VERSION.test("floorplan-read")).toBe(false);
    expect(PROMPT_VERSION.test("Floorplan.v1")).toBe(false);
  });

  it("takes a call as the worker's metering saw it, with nothing counted when nothing is said", () => {
    expect(aiCallSchema.parse({ provider: "groq", model, outcome: "rate_limited" })).toEqual({
      provider: "groq",
      model,
      outcome: "rate_limited",
      inputTokens: 0,
      outputTokens: 0,
      latencyMs: 0,
    });
    expect(aiCallSchema.safeParse({ provider: "elsewhere", model, outcome: "ok" }).success).toBe(false);
    expect(aiCallSchema.safeParse({ provider: "groq", model, outcome: "Rate limited" }).success).toBe(false);
    expect(aiCallSchema.safeParse({ provider: "groq", model, outcome: "ok", key: "x" }).success).toBe(false);
  });

  it("wants an answer and who gave it when a job was answered", () => {
    const answered = { tenantId: TENANT, outcome: "ok", result: { text: "Hello" }, provider: "groq", model };
    expect(finishAiJobSchema.parse(answered)).toMatchObject({ regionExcluded: false, calls: [] });
    const without = (field: "result" | "provider" | "model"): Record<string, unknown> =>
      Object.fromEntries(Object.entries(answered).filter(([key]) => key !== field));
    for (const field of ["result", "provider", "model"] as const) {
      const parsed = finishAiJobSchema.safeParse(without(field));
      expect(parsed.success).toBe(false);
      expect(parsed.error?.issues[0]?.path).toEqual([field]);
    }
  });

  it("wants what the person is offered instead when nobody answered", () => {
    const final = { tenantId: TENANT, outcome: "final", finalPath: "manual", reason: "no_provider" };
    expect(finishAiJobSchema.parse(final)).toMatchObject({ finalPath: "manual", reason: "no_provider" });
    expect(finishAiJobSchema.safeParse({ tenantId: TENANT, outcome: "final" }).success).toBe(false);
    expect(finishAiJobSchema.safeParse({ ...final, finalPath: "Do it by hand" }).success).toBe(false);
  });

  it("counts a call against one of the two providers only", () => {
    expect(takeAiPoolSchema.parse({ provider: "groq" })).toEqual({ provider: "groq" });
    expect(takeAiPoolSchema.safeParse({ provider: "elsewhere" }).success).toBe(false);
    expect(takeAiPoolSchema.safeParse({ provider: "groq", units: 5 }).success).toBe(false);
    expect(AI_REFUSALS).toContain("allowance_used");
  });

  it("takes a short note of what broke when a job is handed back", () => {
    expect(releaseAiJobSchema.parse({ tenantId: TENANT, error: "boom" }).error).toBe("boom");
    expect(releaseAiJobSchema.safeParse({ tenantId: TENANT, error: "" }).success).toBe(false);
  });
});
