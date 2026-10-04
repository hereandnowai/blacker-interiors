import { describe, expect, it } from "vitest";
import { approvedModelRefs, chainFor, loadAllowlist, parseAllowlist } from "../src/ai-allowlist.js";

const approved = loadAllowlist(new URL("../../../config/ai-models.allowlist.json", import.meta.url).pathname);

describe("AI model allow-list (Rules 2 and 3)", () => {
  it("loads the approved file and exposes provider:model refs", () => {
    const refs = approvedModelRefs(approved);
    expect(refs.has("groq:qwen/qwen3.8-27b")).toBe(true);
    expect(refs.has("google-ai-studio:gemma-4-26b-a4b-it")).toBe(true);
    expect(refs.size).toBe(3);
  });

  it("gives visitors and clients Groq-only chains and staff the full chain", () => {
    expect(chainFor(approved, "floorplan.read", "visitor")).toEqual(["groq:qwen/qwen3.8-27b"]);
    expect(chainFor(approved, "floorplan.read", "staff")).toEqual([
      "groq:qwen/qwen3.8-27b",
      "google-ai-studio:gemma-4-26b-a4b-it",
    ]);
    expect(chainFor(approved, "image.concept", "staff")).toEqual([]);
    expect(() => chainFor(approved, "nope", "staff")).toThrow(/No chain/);
  });

  it("rejects a non-Gemma-4 id on Google AI Studio (Rule 2)", () => {
    const bad = structuredClone(approved) as { providers: { "google-ai-studio": { models: string[] } } };
    bad.providers["google-ai-studio"].models.push(["gemini", "2.5-flash"].join("-"));
    expect(() => parseAllowlist(bad)).toThrow(/Rule 2/);
  });

  it("rejects a chain step outside the allow-list (Rule 3)", () => {
    const bad = structuredClone(approved) as { chains: Record<string, { staff: string[] }> };
    bad.chains["text.generate"]?.staff.push(["groq:openai", "unapproved"].join("/"));
    expect(() => parseAllowlist(bad)).toThrow(/Rule 3/);
  });

  it("rejects a non-Groq step for visitors (audience rule)", () => {
    const bad = structuredClone(approved) as { chains: Record<string, { visitor: string[] }> };
    bad.chains["moderation.check"]?.visitor.push("google-ai-studio:gemma-4-26b-a4b-it");
    expect(() => parseAllowlist(bad)).toThrow(/Groq steps only/);
  });
});
