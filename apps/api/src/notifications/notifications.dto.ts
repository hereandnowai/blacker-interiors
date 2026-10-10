import { ACTIVITY_KINDS, NOTIFICATION_KINDS } from "@designos/config";
import { z } from "zod";

export const notificationQuery = z.object({
  /** `unread`: only what has not been read yet. `all`: everything, newest first. */
  show: z.enum(["unread", "all"]).default("all"),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  /** Continues after the last item of the previous page (`nextCursor`). */
  cursor: z.string().max(200).optional(),
});

export const notificationResponse = z.object({
  id: z.uuid(),
  kind: z.enum(NOTIFICATION_KINDS),
  /** The lead's or project's name as it was when the notification was written, or `<scope>:<key>` of an allowance. */
  subject: z.string(),
  leadId: z.uuid().nullable(),
  projectId: z.uuid().nullable(),
  activityId: z.uuid().nullable(),
  /** For a follow-up: the kind of work and when it is due. For an unanswered lead: when the answer was due. */
  activityKind: z.enum(ACTIVITY_KINDS).nullable(),
  dueAt: z.iso.datetime().nullable(),
  /** For an allowance: how much of it is used. */
  used: z.number().int().nullable(),
  cap: z.number().int().nullable(),
  /** For a quote: which one; for a decision on it, what was decided and the note that came with it. */
  quoteId: z.uuid().nullable(),
  decision: z.enum(["approved", "returned"]).nullable(),
  note: z.string().nullable(),
  /** For an invoice that is due: which one, its due date, and whether that is ahead, today or past. */
  invoiceId: z.uuid().nullable(),
  dueDate: z.iso.date().nullable(),
  stage: z.enum(["soon", "today", "overdue"]).nullable(),
  /**
   * For a production order that was dispatched: the contract whose payment line is now to be invoiced (its label
   * is in `note`), and the order.
   */
  contractId: z.uuid().nullable(),
  productionOrderId: z.uuid().nullable(),
  /** For a render that is done: the design it is of; `note` is "done" or "failed". */
  designId: z.uuid().nullable(),
  readAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});

export const notificationList = z.object({
  items: z.array(notificationResponse),
  /** How many the caller has not read yet, whatever the filter. */
  unread: z.number().int(),
  nextCursor: z.string().nullable(),
  /** IANA time zone of the workspace, for showing times on its clock. */
  timezone: z.string(),
});

export const unreadCount = z.object({ unread: z.number().int() });
export const readAllResponse = z.object({ marked: z.number().int() });

const preference = z.object({ kind: z.enum(NOTIFICATION_KINDS), email: z.boolean(), push: z.boolean() });

/** The caller's choice for every kind. The in-app inbox has no switch. */
export const preferencesResponse = z.object({
  items: z.array(preference),
  /** False while e-mail is switched off for the whole installation: choices are kept, nothing is sent. */
  emailAvailable: z.boolean(),
  /** Web push: whether the installation has it, the key a browser subscribes with, and the caller's browsers. */
  push: z.object({
    available: z.boolean(),
    publicKey: z.string().nullable(),
    devices: z.number().int(),
  }),
});

/** What a browser hands over when it subscribes (`PushSubscription.toJSON()`, flattened). */
export const pushSubscriptionBody = z
  .object({
    endpoint: z.url().max(2000),
    p256dh: z.string().min(80).max(100),
    auth: z.string().min(16).max(32),
  })
  .strict();
export const pushUnsubscribeBody = z.object({ endpoint: z.url().max(2000) }).strict();
export const pushSubscriptionResponse = z.object({ id: z.uuid(), devices: z.number().int() });
export const pushUnsubscribeResponse = z.object({ removed: z.boolean(), devices: z.number().int() });

/** Only the kinds and channels given are changed. */
export const preferencesBody = z
  .object({
    items: z
      .array(
        z
          .object({
            kind: z.enum(NOTIFICATION_KINDS),
            email: z.boolean().optional(),
            push: z.boolean().optional(),
          })
          .strict()
          .refine((i) => i.email !== undefined || i.push !== undefined, { message: "Nothing to change" }),
      )
      .min(1)
      .max(NOTIFICATION_KINDS.length)
      .refine((items) => new Set(items.map((i) => i.kind)).size === items.length, {
        message: "Each kind may be given once",
      }),
  })
  .strict();

export type PreferencesBody = z.infer<typeof preferencesBody>;
export type PushSubscriptionBody = z.infer<typeof pushSubscriptionBody>;
export type NotificationQuery = z.infer<typeof notificationQuery>;
export type NotificationResponse = z.infer<typeof notificationResponse>;
