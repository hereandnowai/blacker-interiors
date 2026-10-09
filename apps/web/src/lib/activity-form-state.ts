/** Shared by the activity form (client) and its server action. Error values are keys under `activities.errors`. */
export type ActivityField = "kind" | "when" | "summary" | "place" | "coordinates" | "assigneeUserId";

export type ActivityErrorKey =
  | "summaryRequired"
  | "whenRequired"
  | "whenInvalid"
  | "whenFuture"
  | "noteNotPlanned"
  | "assignForbidden"
  | "assigneeInvalid"
  | "coordinates"
  | "tooLong";

export interface ActivityFormState {
  errors: Partial<Record<ActivityField, ActivityErrorKey>> & { form?: "summary" | "generic" };
  /** What the user typed, so a rejected form comes back filled in. */
  values: Record<string, string>;
  /** Changes after every successful save, so the form starts empty again. */
  saved: number;
}

/** Kinds that can carry a place; the form shows the field for these only. */
export const KINDS_WITH_PLACE: readonly string[] = ["site_visit", "meeting"];
