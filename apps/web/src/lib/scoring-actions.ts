"use server";

import { LEAD_SOURCES, scoringSchema } from "@designos/config";
import { parseMoneyToMinor } from "@designos/i18n";
import { revalidatePath } from "next/cache";
import { forbidden, notFound, redirect } from "next/navigation";
import { rawApi } from "@/lib/api";

import { BAND_ROWS } from "@/lib/scoring-form";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

const read = (formData: FormData, key: string): string => {
  const v = formData.get(key);
  return typeof v === "string" ? v.trim() : "";
};
const points = (text: string): number | null =>
  /^\d{1,3}$/.test(text) && Number(text) <= 100 ? Number(text) : null;

/**
 * Saves the weights of the lead score. Amounts are typed in the workspace's currency and stored in minor units; a
 * budget row left empty is dropped. The API validates the whole of it again.
 */
export async function saveScoring(formData: FormData): Promise<void> {
  const slug = read(formData, "slug");
  if (!SLUG.test(slug)) notFound();
  const page = `/t/${slug}/settings/lead-score`;
  const login = `/auth/login?returnTo=${encodeURIComponent(page)}`;
  const tenant = await rawApi<{ baseCurrency: string }>("/tenant", slug);
  if (!tenant || tenant.status === 401) redirect(login);
  if (tenant.status !== 200) forbidden();
  const currency = (tenant.body as { baseCurrency: string }).baseCurrency;

  const sources: Record<string, number> = {};
  for (const source of LEAD_SOURCES) {
    const value = points(read(formData, `source.${source}`));
    if (value === null) redirect(`${page}?error=points`);
    sources[source] = value;
  }
  const respondedInTime = points(read(formData, "respondedInTime"));
  const siteVisitDone = points(read(formData, "siteVisitDone"));
  if (respondedInTime === null || siteVisitDone === null) redirect(`${page}?error=points`);

  const budgetBands: { fromMinor: number; points: number }[] = [];
  for (let row = 0; row < BAND_ROWS; row += 1) {
    const amount = read(formData, `band.${String(row)}.from`);
    const worth = read(formData, `band.${String(row)}.points`);
    if (amount === "" && worth === "") continue;
    const fromMinor = parseMoneyToMinor(amount, currency);
    if (fromMinor === null) redirect(`${page}?error=amount`);
    const value = points(worth);
    if (value === null) redirect(`${page}?error=points`);
    if (budgetBands.some((b) => b.fromMinor === fromMinor)) redirect(`${page}?error=duplicate`);
    budgetBands.push({ fromMinor, points: value });
  }
  const body = scoringSchema.safeParse({ budgetBands, sources, respondedInTime, siteVisitDone });
  if (!body.success) redirect(`${page}?error=generic`);

  const result = await rawApi<unknown>("/crm/scoring", slug, { method: "PUT", body: body.data });
  if (!result || result.status === 401) redirect(login);
  if (result.status === 403) forbidden();
  if (result.status !== 200) redirect(`${page}?error=generic`);
  revalidatePath(`/t/${slug}`, "layout");
  redirect(`${page}?saved=1`);
}

/** Saves what each lead source costs per month. An empty field means "not known" and is left out. */
export async function saveSourceCosts(formData: FormData): Promise<void> {
  const slug = read(formData, "slug");
  const month = read(formData, "month");
  if (!SLUG.test(slug) || !/^(\d{4}-\d{2})?$/.test(month)) notFound();
  const page = `/t/${slug}/leads/sources`;
  const back = (extra: string): string => `${page}?${month ? `month=${month}&` : ""}${extra}`;
  const login = `/auth/login?returnTo=${encodeURIComponent(page)}`;
  const tenant = await rawApi<{ baseCurrency: string }>("/tenant", slug);
  if (!tenant || tenant.status === 401) redirect(login);
  if (tenant.status !== 200) forbidden();
  const currency = (tenant.body as { baseCurrency: string }).baseCurrency;
  const costs: Record<string, number> = {};
  for (const source of LEAD_SOURCES) {
    const text = read(formData, `cost.${source}`);
    if (text === "") continue;
    const minor = parseMoneyToMinor(text, currency);
    if (minor === null) redirect(back("error=amount"));
    costs[source] = minor;
  }
  const result = await rawApi<unknown>("/crm/source-costs", slug, { method: "PUT", body: { costs } });
  if (!result || result.status === 401) redirect(login);
  if (result.status === 403) forbidden();
  if (result.status !== 200) redirect(back("error=generic"));
  revalidatePath(page);
  redirect(back("saved=1"));
}
