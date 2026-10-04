import { z } from "zod";

/** Queue names. The Python ai-worker consumes `ai` with the same envelope (ADR-0012); this worker never touches it. */
export const QUEUES = { default: "default", ai: "ai" } as const;

const uuid = z.uuid();

/** Every tenant job carries its tenant explicitly; the worker re-establishes context before touching the database. */
export const tenantEnvelope = z.object({ tenantId: uuid, requestId: z.string().max(64).optional() });

export const jobSchemas = {
  noop: z.object({ tenantId: uuid.optional(), note: z.string().max(200).optional() }),
  "audit-export": tenantEnvelope.extend({
    from: z.iso.datetime().optional(),
    to: z.iso.datetime().optional(),
    limit: z.number().int().min(1).max(100_000).default(10_000),
  }),
} as const;

export type JobName = keyof typeof jobSchemas;
export type JobInput<N extends JobName> = z.input<(typeof jobSchemas)[N]>;
export type JobData<N extends JobName> = z.output<(typeof jobSchemas)[N]>;

export function isJobName(name: string): name is JobName {
  return Object.hasOwn(jobSchemas, name);
}
