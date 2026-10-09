/** Shared by the working-hours form (client) and its server action. Error values are keys under `workingHours.errors`. */
export type WorkingHoursField = "days" | "start" | "end" | "minutes" | "holidays";
export type WorkingHoursErrorKey = "daysRequired" | "order" | "time" | "minutes" | "holidays";

export interface WorkingHoursState {
  errors: Partial<Record<WorkingHoursField, WorkingHoursErrorKey>> & { form?: "summary" | "generic" };
  /** The first holiday line that is not a date, for the message. */
  badLine?: number;
  /** What the user chose and typed, so a rejected form comes back filled in. */
  values: { days: number[]; start: string; end: string; minutes: string; holidays: string };
  saved: boolean;
}
