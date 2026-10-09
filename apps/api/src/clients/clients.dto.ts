import { CLIENT_KINDS, LEAD_PROPERTY_TYPES } from "@designos/config";
import { z } from "zod";

const text = (max: number) => z.string().trim().min(1).max(max);
/** Optional field that can be cleared: omitted leaves it alone on update, `null` or an empty string clears it. */
const clearable = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), schema.nullable()).optional();

const clientFields = {
  kind: z.enum(CLIENT_KINDS),
  name: text(200),
  /** As typed; the API stores it in E.164 using the workspace's country. */
  phone: clearable(z.string().trim().max(32)),
  email: clearable(z.email().max(254)),
  notes: clearable(text(5000)),
  ownerUserId: clearable(z.uuid()),
};
export const createClientBody = z
  .object({ ...clientFields, kind: clientFields.kind.default("individual") })
  .strict();
export const updateClientBody = z
  .object({ ...clientFields, kind: clientFields.kind.optional(), name: clientFields.name.optional() })
  .strict()
  .refine((b) => Object.keys(b).length > 0, { message: "Nothing to change" });

const contactFields = {
  name: text(200),
  role: clearable(text(80)),
  phone: clearable(z.string().trim().max(32)),
  email: clearable(z.email().max(254)),
  /** The client's main contact. Setting it takes the mark away from whoever had it. */
  isPrimary: z.boolean().optional(),
};
export const createContactBody = z.object(contactFields).strict();
export const updateContactBody = z
  .object({ ...contactFields, name: contactFields.name.optional() })
  .strict()
  .refine((b) => Object.keys(b).length > 0, { message: "Nothing to change" });

const propertyFields = {
  label: clearable(text(120)),
  propertyType: clearable(z.enum(LEAD_PROPERTY_TYPES)),
  configuration: clearable(text(60)),
  addressLine1: clearable(text(200)),
  addressLine2: clearable(text(200)),
  locality: clearable(text(120)),
  city: clearable(text(120)),
  region: clearable(text(120)),
  postalCode: clearable(text(20)),
  /** ISO 3166-1 alpha-2; defaults to the workspace's country when an address is given. */
  country: clearable(z.string().regex(/^[A-Za-z]{2}$/)),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  notes: clearable(text(2000)),
};
const pairedCoordinates = (b: {
  latitude?: number | null | undefined;
  longitude?: number | null | undefined;
}) => (b.latitude == null) === (b.longitude == null);
export const createPropertyBody = z
  .object(propertyFields)
  .strict()
  .refine(pairedCoordinates, { message: "Give both coordinates or neither", path: ["latitude"] })
  .refine((b) => Boolean(b.label ?? b.addressLine1 ?? b.locality ?? b.city), {
    message: "Give the property a name, an address, a locality or a city",
    path: ["label"],
  });
export const updatePropertyBody = z
  .object(propertyFields)
  .strict()
  .refine((b) => Object.keys(b).length > 0, { message: "Nothing to change" })
  .refine(pairedCoordinates, { message: "Give both coordinates or neither", path: ["latitude"] });

export const clientListQuery = z.object({
  q: z.string().trim().max(200).optional(),
  kind: z.enum(CLIENT_KINDS).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().max(200).optional(),
});

const person = z.object({ userId: z.uuid(), name: z.string().nullable(), email: z.string() });
export const clientResponse = z.object({
  id: z.uuid(),
  kind: z.enum(CLIENT_KINDS),
  name: z.string(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  notes: z.string().nullable(),
  owner: person.nullable(),
  sourceLeadId: z.uuid().nullable(),
  contacts: z.number().int(),
  properties: z.number().int(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export const contactResponse = z.object({
  id: z.uuid(),
  clientId: z.uuid(),
  name: z.string(),
  role: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  isPrimary: z.boolean(),
});
export const propertyResponse = z.object({
  id: z.uuid(),
  clientId: z.uuid(),
  label: z.string().nullable(),
  propertyType: z.enum(LEAD_PROPERTY_TYPES).nullable(),
  configuration: z.string().nullable(),
  addressLine1: z.string().nullable(),
  addressLine2: z.string().nullable(),
  locality: z.string().nullable(),
  city: z.string().nullable(),
  region: z.string().nullable(),
  postalCode: z.string().nullable(),
  country: z.string().nullable(),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  notes: z.string().nullable(),
});
export const clientPage = z.object({ items: z.array(clientResponse), nextCursor: z.string().nullable() });
export const clientDetail = clientResponse.extend({
  contactList: z.array(contactResponse),
  propertyList: z.array(propertyResponse),
});

export type CreateClientBody = z.infer<typeof createClientBody>;
export type UpdateClientBody = z.infer<typeof updateClientBody>;
export type CreateContactBody = z.infer<typeof createContactBody>;
export type UpdateContactBody = z.infer<typeof updateContactBody>;
export type CreatePropertyBody = z.infer<typeof createPropertyBody>;
export type UpdatePropertyBody = z.infer<typeof updatePropertyBody>;
export type ClientListQuery = z.infer<typeof clientListQuery>;
export type ClientResponse = z.infer<typeof clientResponse>;
export type ClientDetail = z.infer<typeof clientDetail>;
