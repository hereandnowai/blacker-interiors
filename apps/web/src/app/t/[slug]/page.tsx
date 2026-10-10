import { INTL_TAG, type Locale } from "@designos/i18n";
import { Badge, buttonClass, Card, focusRing, PageHeader } from "@designos/ui";
import { ScrollText, SlidersHorizontal, UserPlus, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { PrivacyConsentBanner } from "@/components/consent-banner";
import { completeActivity } from "@/lib/activity-actions";
import type { FollowUp, FollowUpList } from "@/lib/activities";
import { apiFetch, getMe } from "@/lib/api";
import type { AwaitingResponse } from "@/lib/leads";
import { getSession } from "@/lib/session";

function QuickLink({
  icon: Icon,
  title,
  description,
  href,
  action,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  href: string;
  action: string;
}) {
  return (
    <Card className="flex h-full flex-col gap-3">
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-tint text-accent"
        >
          <Icon className="size-5" />
        </span>
        <div>
          <h3 className="font-semibold text-ink">{title}</h3>
          <p className="mt-0.5 text-sm text-muted">{description}</p>
        </div>
      </div>
      <Link href={href} className={`${buttonClass("secondary")} mt-auto self-start`}>
        {action}
      </Link>
    </Card>
  );
}

/**
 * The signed-in person's follow-ups: what is overdue and what is due today, soonest first, each with a way to mark it
 * done. Later ones are only counted; they show on their lead.
 */
async function MyDay({
  slug,
  canWriteLeads,
  seesLeads,
}: {
  slug: string;
  canWriteLeads: boolean;
  seesLeads: boolean;
}) {
  const t = await getTranslations("activities");
  const locale = (await getLocale()) as Locale;
  const tl = await getTranslations("leads");
  const returnTo = `/t/${slug}`;
  // Leads waiting for a first answer only concern people who work on leads.
  const [list, waiting] = await Promise.all([
    apiFetch<FollowUpList>("/follow-ups", { tenant: slug, returnTo }),
    seesLeads
      ? apiFetch<{ items: AwaitingResponse[] }>("/leads/awaiting-response", { tenant: slug, returnTo })
      : Promise.resolve({ items: [] as AwaitingResponse[] }),
  ]);
  const when = new Intl.DateTimeFormat(INTL_TAG[locale], {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: list.timezone,
  });
  const now = list.items.filter((f) => f.bucket !== "later");
  const later = list.items.length - now.length;
  const item = (f: FollowUp) => {
    const due = when.format(new Date(f.dueAt));
    // A follow-up on a project (also one inherited from the lead it came from) is opened and named as the project.
    const about = f.project
      ? { name: f.project.name, href: `/t/${slug}/projects/${f.project.id}` }
      : { name: f.lead?.name ?? "", href: `/t/${slug}/leads/${f.lead?.id ?? ""}` };
    const canWrite = f.project !== null || canWriteLeads;
    return (
      <li key={f.id} className="flex flex-wrap items-center gap-3 border-t border-line py-3 first:border-t-0">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <p className="flex flex-wrap items-center gap-2">
            <Link
              href={about.href}
              className={`rounded font-semibold text-ink underline-offset-4 hover:underline ${focusRing}`}
            >
              {about.name}
            </Link>
            <Badge tone={f.bucket === "overdue" ? "bad" : "neutral"}>
              {t(f.bucket === "overdue" ? "overdue" : "today")}
            </Badge>
          </p>
          <p className="text-ink-soft">
            {t(`kinds.${f.kind}`)}
            {f.summary ? `: ${f.summary}` : ""}
          </p>
          <p className="text-sm text-muted">
            <time dateTime={f.dueAt}>{t("due", { when: due })}</time>
          </p>
        </div>
        {canWrite ? (
          <form action={completeActivity}>
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="id" value={f.id} />
            <button
              type="submit"
              aria-label={t("markDoneLabel", { what: `${about.name}, ${t(`kinds.${f.kind}`)}` })}
              className={buttonClass("secondary")}
            >
              {t("markDone")}
            </button>
          </form>
        ) : null}
      </li>
    );
  };
  return (
    <Card aria-labelledby="my-day" className="mb-7">
      <h2 id="my-day" className="mb-1 text-lg font-bold text-ink">
        {t("myDay.title")}
      </h2>
      {now.length > 0 ? (
        <ul className="flex flex-col">{now.map(item)}</ul>
      ) : waiting.items.length === 0 ? (
        <p className="text-muted">{t("myDay.empty")}</p>
      ) : null}
      {later > 0 ? <p className="mt-2 text-sm text-muted">{t("myDay.later", { count: later })}</p> : null}
      {waiting.items.length > 0 ? (
        <section aria-labelledby="my-day-waiting" className="mt-5">
          <h3 id="my-day-waiting" className="mb-1 font-bold text-ink">
            {t("myDay.waiting")}
          </h3>
          <ul className="flex flex-col">
            {waiting.items.map((w) => (
              <li
                key={w.lead.id}
                className="flex flex-col gap-0.5 border-t border-line py-3 first:border-t-0"
              >
                <p className="flex flex-wrap items-center gap-2">
                  <Link
                    href={`/t/${slug}/leads/${w.lead.id}`}
                    className={`rounded font-semibold text-ink underline-offset-4 hover:underline ${focusRing}`}
                  >
                    {w.lead.name}
                  </Link>
                  {w.overdue ? <Badge tone="bad">{t("overdue")}</Badge> : null}
                  {w.owner ? null : <Badge>{tl("unassigned")}</Badge>}
                </p>
                <p className="text-sm text-muted">
                  <time dateTime={w.dueAt}>
                    {t("myDay.answerBy", { when: when.format(new Date(w.dueAt)) })}
                  </time>
                </p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </Card>
  );
}

export default async function Dashboard({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const t = await getTranslations();
  const me = await getMe(slug, `/t/${slug}`);
  const session = await getSession();
  const roleLabel = t.has(`roles.${me.role}`) ? t(`roles.${me.role}`) : me.role;
  return (
    <>
      <PageHeader
        title={t("dashboard.welcome", {
          name: session?.name && session.name.length > 0 ? session.name : me.email,
        })}
        description={t("dashboard.yourRole", { role: roleLabel })}
      />
      <PrivacyConsentBanner slug={slug} />
      {me.permissions.includes("leads.read") || me.permissions.includes("projects.read") ? (
        <MyDay
          slug={slug}
          canWriteLeads={me.permissions.includes("leads.write")}
          seesLeads={me.permissions.includes("leads.read")}
        />
      ) : null}
      <h2 className="mb-3 text-lg font-bold text-ink">{t("dashboard.quickLinks")}</h2>
      <ul className="grid gap-4 sm:grid-cols-2">
        {me.permissions.includes("leads.read") ? (
          <li>
            <QuickLink
              icon={UserPlus}
              title={t("dashboard.leads")}
              description={t("leads.subtitle")}
              href={`/t/${slug}/leads`}
              action={t("common.open")}
            />
          </li>
        ) : null}
        {me.permissions.includes("tenant.settings.read") ? (
          <li>
            <QuickLink
              icon={SlidersHorizontal}
              title={t("dashboard.settings")}
              description={t("settings.subtitle")}
              href={`/t/${slug}/settings`}
              action={t("common.open")}
            />
          </li>
        ) : null}
        {me.permissions.includes("audit.read") ? (
          <li>
            <QuickLink
              icon={ScrollText}
              title={t("dashboard.audit")}
              description={t("audit.subtitle")}
              href={`/t/${slug}/audit`}
              action={t("common.open")}
            />
          </li>
        ) : null}
      </ul>
    </>
  );
}
