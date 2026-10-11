import { z } from "zod";

/** Queue names. The Python ai-worker consumes `ai` with the same envelope (ADR-0012); this worker never touches it. */
export const QUEUES = { default: "default", ai: "ai", render: "render" } as const;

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
  /**
   * Raises follow-up reminders and "first response overdue" alerts for every workspace (Phase 1 S4). Runs on a
   * schedule and carries no tenant: the processor walks the workspaces and pins each one in turn.
   */
  "crm-reminders": z.object({ followUpLeadMinutes: z.number().int().min(0).max(1_440).default(15) }),
  /**
   * Sends the notifications that are waiting to go out by e-mail, a batch per workspace (Phase 1 S9). Runs on a
   * schedule and carries no tenant; with e-mail switched off it does nothing.
   */
  "notification-emails": z.object({ batch: z.number().int().min(1).max(200).default(25) }),
  /**
   * Pushes the notifications that are waiting to the browsers of their readers, a batch per workspace (Phase 1 S9).
   * Runs on a schedule and carries no tenant; with web push switched off it does nothing.
   */
  "notification-pushes": z.object({ batch: z.number().int().min(1).max(200).default(50) }),
  /**
   * Marks issued quotes whose validity has ended as expired, in every workspace (Phase 2 S7). Runs on a schedule and
   * carries no tenant; each workspace's "today" is its own.
   */
  "quote-expiry": z.object({}),
  /**
   * Reminds those who bill of invoices that fall due in three days, today, or have been due for another week, in
   * every workspace (Phase 4 S7). Runs on a schedule and carries no tenant; each workspace's "today" is its own.
   */
  "invoice-reminders": z.object({}),
  /**
   * Removes the visits to the public plan page that were never finished and can no longer be picked up, with the
   * plans that were sent, in every workspace (Phase 3 S14). Runs on a schedule and carries no tenant.
   */
  "intake-sweep": z.object({}),
  /** Prints a quote's PDF that the API has put together and queued, and stores it (Phase 2 S8). */
  "quote-pdf": tenantEnvelope.extend({ documentId: uuid }),
  /** Prints a document other than a quote (a contract) that the API has put together and queued (Phase 4 S3). */
  "document-pdf": tenantEnvelope.extend({ documentId: uuid }),
  /**
   * Makes a photo-like render that the API has recorded and queued (Phase 3 V5, ADR-0013). It travels on the
   * `render` queue, which only a worker with Blender beside it takes work from.
   */
  "design-render": tenantEnvelope.extend({ renderId: uuid }),
  /**
   * Finds what is personal on a floor plan's picture and makes the covered copy, on this machine (Phase 3 S12,
   * ADR-0011). It runs again after a person has said what to cover.
   */
  "plan-redact": tenantEnvelope.extend({ readingId: uuid }),
  /** Creates the leads of a CSV import that the API has checked and queued (Phase 1 S6). */
  "lead-import": tenantEnvelope.extend({ importId: uuid }),
} as const;

/** Jobs the worker schedules for itself: name, how often, and the payload. */
export const RECURRING_JOBS = [
  { name: "crm-reminders", everyMs: 60_000, data: {} },
  { name: "notification-emails", everyMs: 60_000, data: {} },
  { name: "notification-pushes", everyMs: 60_000, data: {} },
  { name: "quote-expiry", everyMs: 900_000, data: {} },
  { name: "invoice-reminders", everyMs: 900_000, data: {} },
  { name: "intake-sweep", everyMs: 21_600_000, data: {} },
] as const satisfies readonly {
  name: keyof typeof jobSchemas;
  everyMs: number;
  data: Record<string, unknown>;
}[];

export type JobName = keyof typeof jobSchemas;
export type JobInput<N extends JobName> = z.input<(typeof jobSchemas)[N]>;
export type JobData<N extends JobName> = z.output<(typeof jobSchemas)[N]>;

export function isJobName(name: string): name is JobName {
  return Object.hasOwn(jobSchemas, name);
}
