import { CLIENT_KINDS, LEAD_PROPERTY_TYPES, LEAD_SOURCES, LEAD_STATUSES } from "@designos/config";
import { z } from "zod";

const text = (max: number) => z.string().trim().min(1).max(max);
/** Optional field that can be cleared: omitted leaves it alone on update, `null` or an empty string clears it. */
const clearable = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), schema.nullable()).optional();
const minor = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

const fields = {
  name: text(200),
  /** As typed; the API stores it in E.164 using the workspace's country. */
  phone: clearable(z.string().trim().max(32)),
  email: clearable(z.email().max(254)),
  source: z.enum(LEAD_SOURCES),
  propertyType: clearable(z.enum(LEAD_PROPERTY_TYPES)),
  configuration: clearable(text(60)),
  locality: clearable(text(120)),
  city: clearable(text(120)),
  /** Budget band in minor units of the workspace's base currency (paise, fils). Never a float. */
  budgetMinMinor: clearable(minor),
  budgetMaxMinor: clearable(minor),
  notes: clearable(text(5000)),
  ownerUserId: clearable(z.uuid()),
};

export const createLeadBody = z
  .object({ ...fields, source: fields.source.default("other") })
  .strict()
  .refine(
    (b) => b.budgetMinMinor == null || b.budgetMaxMinor == null || b.budgetMinMinor <= b.budgetMaxMinor,
    {
      message: "The minimum budget must not be above the maximum",
      path: ["budgetMinMinor"],
    },
  );

export const updateLeadBody = z
  .object({ ...fields, name: fields.name.optional(), source: fields.source.optional() })
  .strict()
  .refine((b) => Object.keys(b).length > 0, { message: "Nothing to change" });

/** Moving a lead along the pipeline. A lost stage needs one of the workspace's active lost reasons. */
export const moveLeadBody = z
  .object({ stageId: z.uuid(), lostReasonId: z.uuid().nullable().optional() })
  .strict();

export const leadListQuery = z.object({
  q: z.string().trim().max(200).optional(),
  status: z.enum(LEAD_STATUSES).optional(),
  stageId: z.uuid().optional(),
  source: z.enum(LEAD_SOURCES).optional(),
  owner: z.union([z.literal("me"), z.literal("unassigned"), z.uuid()]).optional(),
  /** Newest first, or the highest score first. A cursor only continues the order it was made with. */
  sort: z.enum(["newest", "score"]).default("newest"),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().max(200).optional(),
});

export const leadResponse = z.object({
  id: z.uuid(),
  name: z.string(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  source: z.enum(LEAD_SOURCES),
  propertyType: z.enum(LEAD_PROPERTY_TYPES).nullable(),
  configuration: z.string().nullable(),
  locality: z.string().nullable(),
  city: z.string().nullable(),
  budgetMinMinor: z.number().int().nullable(),
  budgetMaxMinor: z.number().int().nullable(),
  budgetCurrency: z.string().length(3).nullable(),
  notes: z.string().nullable(),
  status: z.enum(LEAD_STATUSES),
  stage: z.object({
    id: z.uuid(),
    key: z.string().nullable(),
    name: z.string().nullable(),
    kind: z.enum(LEAD_STATUSES),
  }),
  lostReason: z.object({ id: z.uuid(), key: z.string().nullable(), name: z.string().nullable() }).nullable(),
  owner: z.object({ userId: z.uuid(), name: z.string().nullable(), email: z.string() }).nullable(),
  /** First-response timer: answer by `firstResponseDueAt` (working time); `firstResponseAt` once someone did. */
  firstResponseDueAt: z.iso.datetime().nullable(),
  firstResponseAt: z.iso.datetime().nullable(),
  /** Rule-based score, 0 to 100, from the workspace's weights (budget, source, response in time, site visit). */
  score: z.number().int().min(0).max(100),
  /** The project this lead became, once converted. */
  project: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

const label = z.object({ key: z.string().nullable(), name: z.string().nullable() });
export const leadHistory = z.object({
  items: z.array(
    z.object({
      id: z.uuid(),
      at: z.iso.datetime(),
      from: label.nullable(),
      to: label,
      lostReason: label.nullable(),
      by: z.object({ name: z.string().nullable(), email: z.string() }).nullable(),
    }),
  ),
});

/** Open leads nobody has answered yet, most urgent first. */
export const awaitingResponseList = z.object({
  items: z.array(
    z.object({
      lead: z.object({ id: z.uuid(), name: z.string() }),
      dueAt: z.iso.datetime(),
      overdue: z.boolean(),
      owner: z.object({ userId: z.uuid(), name: z.string().nullable(), email: z.string() }).nullable(),
    }),
  ),
  timezone: z.string(),
});

/**
 * Other leads with the same phone or e-mail. One the caller may not open still appears, so that two people do not chase
 * the same enquiry, but without its id: the caller sees whose it is and can ask them.
 */
export const duplicateList = z.object({
  items: z.array(
    z.object({
      id: z.uuid().nullable(),
      name: z.string(),
      matchedOn: z.enum(["phone", "email", "both"]),
      stage: z.object({
        key: z.string().nullable(),
        name: z.string().nullable(),
        kind: z.enum(LEAD_STATUSES),
      }),
      owner: z.object({ userId: z.uuid(), name: z.string().nullable(), email: z.string() }).nullable(),
      createdAt: z.iso.datetime(),
    }),
  ),
});

/** Merges the lead named here into the lead in the address, and removes it. */
export const mergeLeadBody = z.object({ sourceId: z.uuid() }).strict();

/**
 * Turns a won lead into a client, a property and a project. Either an existing client is named, or a new one is made
 * from the lead.
 */
export const convertLeadBody = z
  .object({
    projectName: z.string().trim().min(1).max(200),
    /** An existing client to put the project under, instead of making a new one. */
    clientId: z.uuid().optional(),
    /** For a new client: a person (the default) or a company. */
    clientKind: z.enum(CLIENT_KINDS).optional(),
  })
  .strict()
  .refine((b) => !(b.clientId && b.clientKind), {
    message: "An existing client already has its kind",
    path: ["clientKind"],
  });
export const convertLeadResponse = z.object({
  /** The lead that was converted. */
  id: z.uuid(),
  projectId: z.uuid(),
  clientId: z.uuid(),
  propertyId: z.uuid().nullable(),
});
/** Clients that may be this lead's person already: same phone or e-mail, among those the caller can see. */
export const matchingClients = z.object({
  items: z.array(z.object({ id: z.uuid(), name: z.string(), kind: z.enum(CLIENT_KINDS) })),
});

export const leadPage = z.object({ items: z.array(leadResponse), nextCursor: z.string().nullable() });

export type CreateLeadBody = z.infer<typeof createLeadBody>;
export type MoveLeadBody = z.infer<typeof moveLeadBody>;
export type ConvertLeadBody = z.infer<typeof convertLeadBody>;
export type MergeLeadBody = z.infer<typeof mergeLeadBody>;
export type UpdateLeadBody = z.infer<typeof updateLeadBody>;
export type LeadListQuery = z.infer<typeof leadListQuery>;
export type LeadResponse = z.infer<typeof leadResponse>;
