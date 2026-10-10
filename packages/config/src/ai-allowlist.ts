import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";

/**
 * Rule 2 and Rule 3 (docs/non-negotiables.md): config/ai-models.allowlist.json is the single source of model IDs.
 * Google AI Studio entries must be Gemma 4; visitor and client chains must contain Groq steps only.
 * This loader never discovers or switches models; it only validates and exposes the approved file.
 */
const groqModel = z.string().regex(/^(openai|qwen)\/[a-z0-9.-]+$/);
const gemma4 = z
  .string()
  .regex(/^gemma-4-[a-z0-9-]+$/, "Rule 2: only Gemma 4 model ids may be used from Google AI Studio");
const groqStep = z.string().regex(/^groq:/, "audience rule: visitors and clients get Groq steps only");

const chainSchema = z.object({
  staff: z.array(z.string()),
  visitor: z.array(groqStep),
  client: z.array(groqStep),
  final: z.string(),
  note: z.string().optional(),
});

export const allowlistSchema = z.object({
  $schema: z.string().optional(),
  version: z.number().int().positive(),
  approvedBy: z.literal("Ruthran Raghavan"),
  approvedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  changeLog: z.literal("docs/model-changes.md"),
  providers: z.object({
    groq: z.object({ models: z.array(groqModel).min(1) }),
    "google-ai-studio": z.object({ models: z.array(gemma4).min(1) }),
  }),
  chains: z.record(z.string(), chainSchema),
  notes: z.array(z.string()).optional(),
});

export type Allowlist = z.infer<typeof allowlistSchema>;
export type Provider = keyof Allowlist["providers"];
export type Audience = "staff" | "visitor" | "client";

export function parseAllowlist(raw: unknown): Allowlist {
  const list = allowlistSchema.parse(raw);
  const refs = new Set<string>();
  for (const [provider, { models }] of Object.entries(list.providers)) {
    for (const m of models) refs.add(`${provider}:${m}`);
  }
  for (const [task, chain] of Object.entries(list.chains)) {
    for (const audience of ["staff", "visitor", "client"] as const) {
      for (const step of chain[audience]) {
        if (!refs.has(step)) {
          throw new Error(
            `Rule 3: chain ${task}.${audience} references a model outside the allow-list: ${step}`,
          );
        }
      }
    }
  }
  return list;
}

/** Where the approved file is in this repository and in the images, whatever directory a program was started in. */
export const repoAllowlistPath = (): string =>
  fileURLToPath(new URL("../../../config/ai-models.allowlist.json", import.meta.url));

export function loadAllowlist(path = "config/ai-models.allowlist.json"): Allowlist {
  return parseAllowlist(JSON.parse(readFileSync(path, "utf8")));
}

export function approvedModelRefs(list: Allowlist): ReadonlySet<string> {
  const refs = new Set<string>();
  for (const [provider, { models }] of Object.entries(list.providers)) {
    for (const m of models) refs.add(`${provider}:${m}`);
  }
  return refs;
}

export function chainFor(list: Allowlist, task: string, audience: Audience): readonly string[] {
  const chain = list.chains[task];
  if (!chain) throw new Error(`No chain configured for task ${task}`);
  return chain[audience];
}
