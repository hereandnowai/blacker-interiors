/** Shared by the public enquiry form (client) and its server action. Error values are keys under `enquiry.errors`. */
export type EnquiryField = "name" | "phone" | "email" | "city" | "locality" | "message";
export type EnquiryErrorKey =
  "nameRequired" | "contactRequired" | "phoneInvalid" | "emailInvalid" | "tooLong";

export interface EnquiryFormState {
  errors: Partial<Record<EnquiryField, EnquiryErrorKey>> & {
    form?: "summary" | "captcha" | "rateLimited" | "generic";
  };
  /** True once the enquiry has been accepted. */
  done: boolean;
  /** Counts submissions, so the form knows when to fetch a new captcha challenge. */
  attempt: number;
}
