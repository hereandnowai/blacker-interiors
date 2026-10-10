import {
  CLIENT_KINDS,
  LEAD_PROPERTY_TYPES,
  PROJECT_MEMBER_ROLES,
  PROJECT_STATUSES,
  STYLE_KEYS,
} from "@designos/config";
import { z } from "zod";

const text = (max: number) => z.string().trim().min(1).max(max);
/** Optional field that can be cleared: omitted leaves it alone on update, `null` or an empty string clears it. */
const clearable = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), schema.nullable()).optional();
const minor = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
/** An area as decimal text in the workspace's area unit, e.g. "1250.5". Never a float. */
const area = z
  .string()
  .trim()
  .regex(/^\d{1,9}(\.\d{1,3})?$/, "A number with at most three decimals");

const fields = {
  name: text(200),
  clientId: z.uuid(),
  /** One of the client's properties. */
  propertyId: clearable(z.uuid()),
  status: z.enum(PROJECT_STATUSES),
  carpetArea: clearable(area),
  builtUpArea: clearable(area),
  /** Budget band in minor units of the workspace's base currency. */
  budgetMinMinor: clearable(minor),
  budgetMaxMinor: clearable(minor),
  stylePreferences: z
    .array(z.enum(STYLE_KEYS))
    .max(STYLE_KEYS.length)
    .refine((list) => new Set(list).size === list.length, { message: "A style is listed twice" }),
  scope: clearable(text(5000)),
};
const budgetInOrder = (b: {
  budgetMinMinor?: number | null | undefined;
  budgetMaxMinor?: number | null | undefined;
}) => b.budgetMinMinor == null || b.budgetMaxMinor == null || b.budgetMinMinor <= b.budgetMaxMinor;

export const createProjectBody = z
  .object({
    ...fields,
    status: fields.status.default("planning"),
    stylePreferences: fields.stylePreferences.default([]),
  })
  .strict()
  .refine(budgetInOrder, {
    message: "The minimum budget must not be above the maximum",
    path: ["budgetMinMinor"],
  });

/** The client of a project cannot be changed: a different client is a different project. */
export const updateProjectBody = z
  .object({
    name: fields.name.optional(),
    propertyId: fields.propertyId,
    status: fields.status.optional(),
    carpetArea: fields.carpetArea,
    builtUpArea: fields.builtUpArea,
    budgetMinMinor: fields.budgetMinMinor,
    budgetMaxMinor: fields.budgetMaxMinor,
    stylePreferences: fields.stylePreferences.optional(),
    scope: fields.scope,
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, { message: "Nothing to change" });

export const memberBody = z
  .object({ userId: z.uuid(), role: z.enum(PROJECT_MEMBER_ROLES).default("member") })
  .strict();

export const projectListQuery = z.object({
  q: z.string().trim().max(200).optional(),
  status: z.enum(PROJECT_STATUSES).optional(),
  clientId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().max(200).optional(),
});

export const projectResponse = z.object({
  id: z.uuid(),
  name: z.string(),
  status: z.enum(PROJECT_STATUSES),
  client: z.object({
    id: z.uuid(),
    name: z.string(),
    kind: z.enum(CLIENT_KINDS),
    phone: z.string().nullable(),
    email: z.string().nullable(),
  }),
  property: z
    .object({
      id: z.uuid(),
      label: z.string().nullable(),
      propertyType: z.enum(LEAD_PROPERTY_TYPES).nullable(),
      configuration: z.string().nullable(),
      addressLine1: z.string().nullable(),
      addressLine2: z.string().nullable(),
      locality: z.string().nullable(),
      city: z.string().nullable(),
      region: z.string().nullable(),
      postalCode: z.string().nullable(),
      latitude: z.number().nullable(),
      longitude: z.number().nullable(),
    })
    .nullable(),
  /** Decimal text in `areaUnit` (sqft or sqm). */
  carpetArea: z.string().nullable(),
  builtUpArea: z.string().nullable(),
  areaUnit: z.string(),
  budgetMinMinor: z.number().int().nullable(),
  budgetMaxMinor: z.number().int().nullable(),
  budgetCurrency: z.string().length(3).nullable(),
  stylePreferences: z.array(z.enum(STYLE_KEYS)),
  scope: z.string().nullable(),
  sourceLeadId: z.uuid().nullable(),
  members: z.number().int(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export const projectPage = z.object({ items: z.array(projectResponse), nextCursor: z.string().nullable() });
export const projectDetail = projectResponse.extend({
  team: z.array(
    z.object({
      userId: z.uuid(),
      name: z.string().nullable(),
      email: z.string(),
      role: z.enum(PROJECT_MEMBER_ROLES),
    }),
  ),
});

export type CreateProjectBody = z.infer<typeof createProjectBody>;
export type UpdateProjectBody = z.infer<typeof updateProjectBody>;
export type MemberBody = z.infer<typeof memberBody>;
export type ProjectListQuery = z.infer<typeof projectListQuery>;
export type ProjectResponse = z.infer<typeof projectResponse>;
export type ProjectDetail = z.infer<typeof projectDetail>;
