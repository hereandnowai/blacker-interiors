/** Shared by the client forms (client components) and their server actions. Error values are keys under `clients.errors`. */
export type ClientField = "name" | "phone" | "email" | "notes" | "ownerUserId";
export type ClientErrorKey =
  "nameRequired" | "phoneInvalid" | "emailInvalid" | "ownerInvalid" | "assignForbidden" | "tooLong";

export interface ClientFormState {
  errors: Partial<Record<ClientField, ClientErrorKey>> & { form?: "summary" | "generic" };
  values: Record<string, string>;
}

/** What a small inline form (a contact, a property) gets back when it could not be saved. */
export interface InlineFormState {
  error?: "nameRequired" | "phoneInvalid" | "emailInvalid" | "tooLong" | "propertyEmpty" | "generic";
}
