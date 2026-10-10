import { INTL_TAG, type Locale } from "@designos/i18n";
import {
  Badge,
  buttonClass,
  Card,
  Field,
  focusRing,
  inputClass,
  PageHeader,
  Table,
  Td,
  Th,
} from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import { PhotoPicker } from "@/components/photo-picker";
import { apiFetch, getMe } from "@/lib/api";
import { addSitePhotos, removeSitePhoto, saveAttendance, saveSiteLog } from "@/lib/site-actions";
import { ATTENDANCE_SPARE_ROWS, ATTENDANCE_STATUSES, type SiteDay, type SiteDays } from "@/lib/site";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("site"))("title") };
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ERRORS = ["workDone", "worker_twice", "rate", "day_in_future", "generic"] as const;
const PHOTO_PROBLEMS = [
  "none",
  "too_large",
  "no_log",
  "file_kind",
  "file_missing",
  "too_many_files",
  "storage_unavailable",
  "day_in_future",
  "generic",
] as const;
const TONE = { present: "good", half_day: "warn", absent: "bad" } as const;
/** A row of the attendance sheet as its form has it: without a mark until someone is marked. */
interface Row {
  name: string;
  trade: string | null;
  status: string;
  dailyRate: string | null;
  note: string | null;
}

/**
 * A project's site, day by day (PRD M13): what was done, with photos, and who worked. Whoever is on site writes
 * the day's log and the attendance sheet; everyone on the project reads them. Writing a day again changes it.
 */
export default async function SitePage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; id: string }>;
  searchParams: Promise<{ date?: string; saved?: string; photo?: string }>;
}) {
  const { slug, id } = await params;
  const asked = await searchParams;
  const back = `/t/${slug}/projects/${id}`;
  const base = `${back}/site`;
  const t = await getTranslations("site");
  const ti = await getTranslations("siteItems");
  const tn = await getTranslations("inspections");
  const tc = await getTranslations("changeRequests");
  const tv = await getTranslations("visits");
  const th = await getTranslations("handover");
  const tph = await getTranslations("sitePhone");
  const locale = (await getLocale()) as Locale;
  const me = await getMe(slug, base);
  if (!me.permissions.includes("site.read")) forbidden();
  const list = await apiFetch<SiteDays>(`/projects/${encodeURIComponent(id)}/site-days`, {
    tenant: slug,
    returnTo: base,
  });
  const date = DATE.test(asked.date ?? "") ? (asked.date ?? list.today) : list.today;
  const day = await apiFetch<SiteDay>(`/projects/${encodeURIComponent(id)}/site-days/${date}`, {
    tenant: slug,
    returnTo: `${base}?date=${date}`,
  });
  const canWrite = day.actions.includes("write");
  const messages: Record<string, string> = {};
  for (const key of ERRORS) messages[key] = t(`errors.${key}`);
  const long = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "full", timeZone: "UTC" });
  const short = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium", timeZone: "UTC" });
  const show = (iso: string, style = long): string => style.format(new Date(`${iso}T00:00:00Z`));
  const photoProblem = PHOTO_PROBLEMS.find((p) => p === asked.photo) ?? (asked.photo ? "generic" : null);
  const hidden = (
    <>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="projectId" value={day.project.id} />
      <input type="hidden" name="date" value={date} />
    </>
  );
  // Today's sheet starts from who is on it; then the workers of the last weeks, not marked yet; then empty rows.
  const rows = [
    ...day.attendance.map((w): Row => w),
    ...day.known.map((w): Row => ({ ...w, status: "", note: null })),
    ...Array.from({ length: ATTENDANCE_SPARE_ROWS }, (): Row => ({
      name: "",
      trade: null,
      status: "",
      dailyRate: null,
      note: null,
    })),
  ];
  const count = (status: string): number => day.attendance.filter((w) => w.status === status).length;
  const earlier = list.days.filter((d) => d.date !== date).slice(0, 30);

  return (
    <>
      <Link
        href={back}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {t("back")}
      </Link>
      <PageHeader
        title={t("title")}
        description={day.project.name}
        actions={
          <>
            <Link href={`${base}/items`} className={buttonClass("secondary")}>
              {ti("openFromSite")}
            </Link>
            <Link href={`${base}/inspections`} className={buttonClass("secondary")}>
              {tn("openFromSite")}
            </Link>
            <Link href={`${base}/changes`} className={buttonClass("secondary")}>
              {tc("openFromSite")}
            </Link>
            <Link href={`${base}/visits`} className={buttonClass("secondary")}>
              {tv("openFromSite")}
            </Link>
            <Link href={`${base}/handover`} className={buttonClass("secondary")}>
              {th("openFromSite")}
            </Link>
            <Link href={`/t/${slug}/site?project=${day.project.id}`} className={buttonClass("secondary")}>
              {tph("openFromSite")}
            </Link>
          </>
        }
      />
      <form key={date} method="get" className="mb-6 flex flex-wrap items-end gap-3">
        <Field label={t("day")} htmlFor="site-date">
          <input
            id="site-date"
            name="date"
            type="date"
            required
            max={list.today}
            defaultValue={date}
            className={inputClass}
          />
        </Field>
        <button type="submit" className={buttonClass("secondary")}>
          {t("showDay")}
        </button>
        {date === list.today ? null : (
          <Link href={base} className={buttonClass("ghost")}>
            {t("today")}
          </Link>
        )}
      </form>
      <div className="flex flex-col gap-6">
        <Card aria-labelledby="site-log" className="flex max-w-3xl flex-col gap-3">
          <h2 id="site-log" className="text-lg font-bold text-ink">
            {t("log.title", { date: show(date) })}
          </h2>
          {asked.saved === "log" ? (
            <p role="status" className="rounded-lg bg-good-tint p-3 font-semibold text-good">
              {t("log.saved")}
            </p>
          ) : null}
          {canWrite ? (
            <ActionForm
              // Starts afresh with what was saved; keeps what was typed when it was refused.
              key={`${date}|${day.log?.updatedAt ?? ""}`}
              action={saveSiteLog}
              messages={messages}
              className="flex flex-col gap-3"
            >
              {hidden}
              <Field label={t("log.workDone")} htmlFor="site-work-done">
                <textarea
                  id="site-work-done"
                  name="workDone"
                  required
                  rows={4}
                  maxLength={4000}
                  defaultValue={day.log?.workDone ?? ""}
                  className={inputClass}
                />
              </Field>
              <Field label={t("log.problems")} htmlFor="site-problems">
                <textarea
                  id="site-problems"
                  name="problems"
                  rows={2}
                  maxLength={2000}
                  defaultValue={day.log?.problems ?? ""}
                  className={inputClass}
                />
              </Field>
              <Field label={t("log.planNext")} htmlFor="site-plan-next">
                <textarea
                  id="site-plan-next"
                  name="planNext"
                  rows={2}
                  maxLength={2000}
                  defaultValue={day.log?.planNext ?? ""}
                  className={inputClass}
                />
              </Field>
              <div>
                <button type="submit" className={buttonClass("primary")}>
                  {t("log.save")}
                </button>
              </div>
            </ActionForm>
          ) : day.log ? (
            <dl className="flex flex-col gap-2 text-ink">
              {(
                [
                  [t("log.workDone"), day.log.workDone],
                  [t("log.problems"), day.log.problems],
                  [t("log.planNext"), day.log.planNext],
                ] as const
              )
                .filter((pair): pair is readonly [string, string] => pair[1] !== null)
                .map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-sm font-semibold text-ink-soft">{label}</dt>
                    <dd className="whitespace-pre-line">{value}</dd>
                  </div>
                ))}
            </dl>
          ) : (
            <p className="text-muted">{t("log.none")}</p>
          )}
          {day.log?.writtenBy ? (
            <p className="text-sm text-muted">{t("log.by", { name: day.log.writtenBy })}</p>
          ) : null}
        </Card>

        <section id="photos" aria-labelledby="site-photos" className="flex max-w-4xl flex-col gap-3">
          <h2 id="site-photos" className="text-lg font-bold text-ink">
            {t("photos.title")}
          </h2>
          {asked.saved === "photos" ? (
            <p role="status" className="max-w-3xl rounded-lg bg-good-tint p-3 font-semibold text-good">
              {t("photos.saved")}
            </p>
          ) : null}
          {photoProblem ? (
            <p role="alert" className="max-w-3xl rounded-lg bg-bad-tint p-3 text-sm font-semibold text-bad">
              {t(`photos.problems.${photoProblem}`)}
            </p>
          ) : null}
          {!day.log ? (
            <p className="text-muted">{t(canWrite ? "photos.logFirst" : "photos.none")}</p>
          ) : (
            <>
              {day.log.photos.length === 0 ? <p className="text-muted">{t("photos.none")}</p> : null}
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {day.log.photos.map((photo) => (
                  <li key={photo.id} className="flex flex-col gap-1">
                    <a
                      href={`${base}/photos/${date}/${photo.id}`}
                      className={`block overflow-hidden rounded-lg border border-line ${focusRing}`}
                    >
                      {/* A photo from our own address; its size is not known before it is loaded. */}
                      <img
                        src={`${base}/photos/${date}/${photo.id}`}
                        alt={t("photos.alt", { name: photo.fileName })}
                        loading="lazy"
                        className="aspect-square w-full object-cover"
                      />
                    </a>
                    {canWrite ? (
                      <form action={removeSitePhoto}>
                        {hidden}
                        <input type="hidden" name="photoId" value={photo.id} />
                        <button
                          type="submit"
                          aria-label={t("photos.removeNamed", { name: photo.fileName })}
                          className={buttonClass("ghost")}
                        >
                          {t("photos.remove")}
                        </button>
                      </form>
                    ) : null}
                  </li>
                ))}
              </ul>
              {canWrite ? (
                <form action={addSitePhotos} className="flex flex-col gap-2">
                  {hidden}
                  <PhotoPicker
                    id="site-photo-files"
                    name="photos"
                    label={t("photos.choose")}
                    submit={t("photos.add")}
                    working={t("photos.working")}
                  />
                  <p className="text-sm text-ink-soft">{t("photos.note")}</p>
                </form>
              ) : null}
            </>
          )}
        </section>

        <section id="attendance" aria-labelledby="site-attendance" className="flex max-w-5xl flex-col gap-3">
          <h2 id="site-attendance" className="text-lg font-bold text-ink">
            {t("attendance.title")}
          </h2>
          {asked.saved === "attendance" ? (
            <p role="status" className="max-w-3xl rounded-lg bg-good-tint p-3 font-semibold text-good">
              {t("attendance.saved")}
            </p>
          ) : null}
          {day.attendance.length > 0 ? (
            <p className="flex flex-wrap gap-2">
              {ATTENDANCE_STATUSES.map((status) => (
                <Badge key={status} tone={TONE[status]}>
                  {t(`attendance.counts.${status}`, { count: count(status) })}
                </Badge>
              ))}
            </p>
          ) : null}
          {canWrite ? (
            <ActionForm
              key={`${date}|${JSON.stringify(day.attendance)}`}
              action={saveAttendance}
              messages={messages}
              className="flex flex-col gap-2"
            >
              {hidden}
              <p className="text-sm text-ink-soft">{t("attendance.intro", { currency: day.currency })}</p>
              {rows.map((row, i) => (
                <div
                  key={i}
                  className="flex flex-wrap items-center gap-2 border-t border-line pt-2 first:border-t-0"
                >
                  <input
                    name="name"
                    maxLength={120}
                    defaultValue={row.name}
                    autoComplete="off"
                    aria-label={t("attendance.fields.name", { n: i + 1 })}
                    placeholder={t("attendance.name")}
                    className={`${inputClass} min-w-40 flex-1`}
                  />
                  <input
                    name="trade"
                    maxLength={60}
                    defaultValue={row.trade ?? ""}
                    autoComplete="off"
                    aria-label={t("attendance.fields.trade", { n: i + 1 })}
                    placeholder={t("attendance.trade")}
                    className={`${inputClass} w-40`}
                  />
                  <select
                    name="status"
                    defaultValue={row.status}
                    aria-label={t("attendance.fields.status", { n: i + 1 })}
                    className={`${inputClass} w-40`}
                  >
                    <option value="">{t("attendance.notListed")}</option>
                    {ATTENDANCE_STATUSES.map((status) => (
                      <option key={status} value={status}>
                        {t(`attendance.statuses.${status}`)}
                      </option>
                    ))}
                  </select>
                  <input
                    name="dailyRate"
                    inputMode="decimal"
                    maxLength={13}
                    defaultValue={row.dailyRate ?? ""}
                    autoComplete="off"
                    dir="ltr"
                    aria-label={t("attendance.fields.rate", { n: i + 1, currency: day.currency })}
                    placeholder={t("attendance.rate")}
                    className={`${inputClass} w-32`}
                  />
                  <input
                    name="note"
                    maxLength={300}
                    defaultValue={row.note ?? ""}
                    autoComplete="off"
                    aria-label={t("attendance.fields.note", { n: i + 1 })}
                    placeholder={t("attendance.note")}
                    className={`${inputClass} w-48`}
                  />
                </div>
              ))}
              <div className="mt-2">
                <button type="submit" className={buttonClass("secondary")}>
                  {t("attendance.save")}
                </button>
              </div>
            </ActionForm>
          ) : day.attendance.length === 0 ? (
            <p className="text-muted">{t("attendance.none")}</p>
          ) : (
            <Table caption={t("attendance.title")}>
              <thead>
                <tr>
                  <Th>{t("attendance.name")}</Th>
                  <Th>{t("attendance.trade")}</Th>
                  <Th>{t("attendance.status")}</Th>
                  <Th>{t("attendance.note")}</Th>
                </tr>
              </thead>
              <tbody>
                {day.attendance.map((w) => (
                  <tr key={w.name}>
                    <Td>
                      <span className="font-semibold text-ink">{w.name}</span>
                    </Td>
                    <Td>{w.trade ?? ""}</Td>
                    <Td>
                      <Badge tone={TONE[w.status]}>{t(`attendance.statuses.${w.status}`)}</Badge>
                    </Td>
                    <Td>{w.note ?? ""}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </section>

        <Card aria-labelledby="site-days" className="max-w-3xl">
          <h2 id="site-days" className="mb-2 text-lg font-bold text-ink">
            {t("days.title")}
          </h2>
          {earlier.length === 0 ? (
            <p className="text-muted">{t("days.none")}</p>
          ) : (
            <ul className="flex flex-col">
              {earlier.map((d) => (
                <li key={d.date} className="border-t border-line py-2 first:border-t-0">
                  <Link
                    href={`${base}?date=${d.date}`}
                    className={`rounded font-semibold text-ink underline underline-offset-4 ${focusRing}`}
                  >
                    {show(d.date, short)}
                  </Link>
                  <span className="block text-sm text-ink-soft">
                    {[
                      d.log?.workDone ?? null,
                      d.log && d.log.photos > 0 ? t("days.photos", { count: d.log.photos }) : null,
                      d.attendance
                        ? t("days.workers", { count: d.attendance.present + d.attendance.halfDay })
                        : null,
                    ]
                      .filter((part): part is string => part !== null)
                      .join(" · ")}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
