import { INTL_TAG, type Locale } from "@designos/i18n";
import { focusRing, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { WorkingHoursForm } from "@/components/working-hours-form";
import { apiFetch, getMe } from "@/lib/api";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("workingHours"))("title") };
}

interface CrmSettings {
  calendar: { days: number[]; start: string; end: string; holidays: string[] };
  firstResponseMinutes: number;
  timezone: string;
}

/** The workspace's working calendar and the time allowed to answer a new lead (PRD 2, M1 "SLA timers"). */
export default async function WorkingHoursPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const returnTo = `/t/${slug}/settings/working-hours`;
  const t = await getTranslations("workingHours");
  const tp = await getTranslations("pipeline");
  const locale = (await getLocale()) as Locale;
  const me = await getMe(slug, returnTo);
  const settings = await apiFetch<CrmSettings>("/crm/settings", { tenant: slug, returnTo });
  // 1 January 2024 was a Monday.
  const weekday = new Intl.DateTimeFormat(INTL_TAG[locale], { weekday: "long", timeZone: "UTC" });
  const weekdays = Array.from({ length: 7 }, (_, i) => weekday.format(new Date(Date.UTC(2024, 0, 1 + i))));
  return (
    <>
      <Link
        href={`/t/${slug}/settings`}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {tp("back")}
      </Link>
      <PageHeader title={t("title")} description={t("subtitle")} />
      <WorkingHoursForm
        slug={slug}
        timezone={settings.timezone}
        weekdays={weekdays}
        canEdit={me.permissions.includes("tenant.settings.update")}
        initial={{
          days: settings.calendar.days,
          start: settings.calendar.start,
          end: settings.calendar.end,
          minutes: String(settings.firstResponseMinutes),
          holidays: settings.calendar.holidays.join("\n"),
        }}
      />
    </>
  );
}
