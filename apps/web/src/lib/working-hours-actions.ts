"use server";

import { firstResponseMinutesSchema, workingCalendarSchema } from "@designos/config";
import { revalidatePath } from "next/cache";
import { forbidden, notFound, redirect } from "next/navigation";
import { rawApi } from "@/lib/api";
import type { WorkingHoursState } from "@/lib/working-hours-state";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
const HOLIDAY = /^(\d{4}-)?(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

const read = (formData: FormData, key: string): string => {
  const v = formData.get(key);
  return typeof v === "string" ? v.trim() : "";
};

/**
 * Saves the working days, hours, holidays and the time allowed for a first response. Each field is checked here so the
 * form can say what to fix; the API validates the whole calendar again with the same rules.
 */
export async function saveWorkingHours(
  _previous: WorkingHoursState,
  formData: FormData,
): Promise<WorkingHoursState> {
  const slug = read(formData, "slug");
  if (!SLUG.test(slug)) notFound();
  const page = `/t/${slug}/settings/working-hours`;
  const values: WorkingHoursState["values"] = {
    days: formData
      .getAll("days")
      .map((d) => Number(d))
      .filter((d) => Number.isInteger(d) && d >= 1 && d <= 7),
    start: read(formData, "start"),
    end: read(formData, "end"),
    minutes: read(formData, "minutes"),
    holidays: read(formData, "holidays"),
  };
  const errors: WorkingHoursState["errors"] = {};
  if (values.days.length === 0) errors.days = "daysRequired";
  if (!CLOCK.test(values.start)) errors.start = "time";
  if (!CLOCK.test(values.end)) errors.end = "time";
  else if (!errors.start && values.start >= values.end) errors.end = "order";
  const minutes = /^\d{1,6}$/.test(values.minutes) ? Number(values.minutes) : Number.NaN;
  if (!firstResponseMinutesSchema.safeParse(minutes).success) errors.minutes = "minutes";
  const lines = values.holidays.split(/\r?\n/).map((line) => line.trim());
  const badLine = lines.findIndex((line) => line !== "" && !HOLIDAY.test(line));
  if (badLine >= 0) errors.holidays = "holidays";
  const fail = (e: WorkingHoursState["errors"]): WorkingHoursState => ({
    errors: { ...e, form: "summary" },
    ...(badLine >= 0 ? { badLine: badLine + 1 } : {}),
    values,
    saved: false,
  });
  if (Object.keys(errors).length > 0) return fail(errors);

  const calendar = workingCalendarSchema.safeParse({
    days: [...new Set(values.days)],
    start: values.start,
    end: values.end,
    holidays: [...new Set(lines.filter((line) => line !== ""))],
  });
  if (!calendar.success) return { errors: { form: "generic" }, values, saved: false };
  const result = await rawApi<{ timezone: string }>("/crm/settings", slug, {
    method: "PUT",
    body: { calendar: calendar.data, firstResponseMinutes: minutes },
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status !== 200) return { errors: { form: "generic" }, values, saved: false };
  revalidatePath(page);
  return { errors: {}, values, saved: true };
}
