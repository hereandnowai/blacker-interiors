/** Shared by the lead form (client) and its server action. Error values are keys under `leads.errors` in the messages. */
export type LeadField =
  | "name"
  | "phone"
  | "email"
  | "configuration"
  | "locality"
  | "city"
  | "notes"
  | "budgetMin"
  | "budgetMax"
  | "ownerUserId";

export type LeadErrorKey =
  | "nameRequired"
  | "phoneInvalid"
  | "emailInvalid"
  | "budgetInvalid"
  | "budgetOrder"
  | "ownerInvalid"
  | "assignForbidden"
  | "tooLong";

export interface LeadFormState {
  errors: Partial<Record<LeadField, LeadErrorKey>> & { form?: "summary" | "generic" };
  /** What the user typed, so a rejected form comes back filled in. */
  values: Record<string, string>;
}
