import { z } from "zod";

export const settingKey = z
  .string()
  .regex(/^[a-z0-9_.-]{1,64}$/, "lowercase letters, digits, dot, dash and underscore");
export const putSettingBody = z.object({ value: z.json() }).strict();

export const auditQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().max(200).optional(),
  entityType: z.string().max(64).optional(),
  action: z.string().max(128).optional(),
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
});

export const tenantResponse = z.object({
  id: z.uuid(),
  slug: z.string(),
  name: z.string(),
  region: z.string().length(2),
  baseCurrency: z.string().length(3),
  defaultLocale: z.enum(["en", "ta", "hi", "ar"]),
  locales: z.array(z.string()),
  lengthUnit: z.string(),
  areaUnit: z.string(),
  timezone: z.string(),
  taxProfile: z.record(z.string(), z.unknown()),
  aiEnabled: z.boolean(),
  aiPolicy: z.enum(["on", "groq_only", "off", "local_only"]),
});

export const meResponse = z.object({
  userId: z.uuid(),
  email: z.string(),
  tenant: z.object({ id: z.uuid(), slug: z.string(), source: z.enum(["host", "path"]) }),
  role: z.string(),
  permissions: z.array(z.string()),
});

export const membersResponse = z.object({
  items: z.array(
    z.object({ userId: z.uuid(), name: z.string().nullable(), email: z.string(), role: z.string() }),
  ),
});

export const auditPage = z.object({
  items: z.array(
    z.object({
      id: z.uuid(),
      createdAt: z.iso.datetime(),
      actorUserId: z.uuid().nullable(),
      actorKind: z.string(),
      action: z.string(),
      entityType: z.string(),
      entityId: z.string().nullable(),
      requestId: z.string().nullable(),
    }),
  ),
  nextCursor: z.string().nullable(),
});

export type AuditQuery = z.infer<typeof auditQuery>;
