import { INTL_TAG, type Locale } from "@designos/i18n";
import { Badge, buttonClass, Card, focusRing, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { PushToggle } from "@/components/push-toggle";
import { apiFetch, getMe } from "@/lib/api";
import {
  markAllNotificationsRead,
  openNotification,
  saveNotificationPreferences,
} from "@/lib/notification-actions";
import {
  kindsFor,
  notificationHref,
  type Notification,
  type NotificationList,
  type NotificationPreferences,
} from "@/lib/notifications";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("notifications"))("title") };
}

const QUOTA_TEXT = {
  "maps:tiles": "maps_tiles",
  "email:send": "email_send",
  "render:draft": "render_draft",
  "render:final": "render_final",
  "ai:text.generate": "ai_text",
  "ai:floorplan.read": "ai_floorplan",
  "ai:moderation.check": "ai_moderation",
} as const;

/**
 * The signed-in person's notifications (PRD M15): follow-ups that are due, leads waiting for an answer, leads given
 * to them and allowances running low. Opening one marks it as read and goes to the lead or project it is about.
 */
export default async function NotificationsPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ show?: string; cursor?: string; saved?: string; error?: string }>;
}) {
  const { slug } = await params;
  const q = await searchParams;
  const show = q.show === "unread" ? "unread" : "all";
  const base = `/t/${slug}/notifications`;
  const query = new URLSearchParams({ show });
  if (q.cursor) query.set("cursor", q.cursor);
  const t = await getTranslations("notifications");
  const ta = await getTranslations("activities");
  const locale = (await getLocale()) as Locale;
  const returnTo = show === "unread" ? `${base}?show=unread` : base;
  const [list, preferences, me] = await Promise.all([
    apiFetch<NotificationList>(`/notifications?${query.toString()}`, { tenant: slug, returnTo }),
    apiFetch<NotificationPreferences>("/notifications/preferences", { tenant: slug, returnTo }),
    getMe(slug, returnTo),
  ]);
  const kinds = kindsFor(me.permissions);
  const when = new Intl.DateTimeFormat(INTL_TAG[locale], {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: list.timezone,
  });
  const at = (iso: string): string => when.format(new Date(iso));

  /** The line under the title: who or what it is about, in words. */
  const about = (n: Notification): string => {
    if (n.kind === "quota_warning") {
      const key = QUOTA_TEXT[n.subject as keyof typeof QUOTA_TEXT] as string | undefined;
      return t(`quota.${key ?? "other"}`, { used: n.used ?? 0, cap: n.cap ?? 0 });
    }
    if (n.kind === "quote_decided") {
      const said = t(`quoteDecision.${n.decision === "returned" ? "returned" : "approved"}`, {
        name: n.subject,
      });
      return n.note ? `${said} ${t("quoteDecision.note", { note: n.note })}` : said;
    }
    if (n.kind === "invoice_due") {
      const date = n.dueDate
        ? new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium", timeZone: "UTC" }).format(
            new Date(`${n.dueDate}T00:00:00Z`),
          )
        : "";
      return t(`invoiceDue.${n.stage ?? "today"}`, { name: n.subject, date });
    }
    if (n.kind === "dispatch_payment_due")
      return t("dispatchPaymentDue", { name: n.subject, line: n.note ?? "" });
    if (n.kind === "milestone_payment_due")
      return t("milestonePaymentDue", { name: n.subject, line: n.note ?? "" });
    if (n.kind === "render_done")
      return t(`renderDone.${n.note === "failed" ? "failed" : "done"}`, { name: n.subject });
    if (n.kind === "design_answered")
      return t(`designAnswered.${n.note === "approved" ? "approved" : "changes_requested"}`, {
        name: n.subject,
      });
    return n.kind === "follow_up_due" && n.activityKind
      ? `${ta(`kinds.${n.activityKind}`)}: ${n.subject}`
      : n.subject;
  };
  const views = [
    { key: "all", href: base, label: t("showAll") },
    { key: "unread", href: `${base}?show=unread`, label: t("showUnread") },
  ] as const;

  return (
    <>
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          <>
            <nav
              aria-label={t("show")}
              className="flex rounded-lg border border-line-strong bg-surface p-0.5"
            >
              {views.map((view) => (
                <Link
                  key={view.key}
                  href={view.href}
                  aria-current={view.key === show ? "page" : undefined}
                  className={`inline-flex min-h-10 items-center rounded-md px-3.5 text-sm ${focusRing} ${
                    view.key === show
                      ? "bg-tint font-semibold text-ink"
                      : "font-medium text-ink-soft hover:bg-tint"
                  }`}
                >
                  {view.label}
                </Link>
              ))}
            </nav>
            {list.unread > 0 ? (
              <form action={markAllNotificationsRead}>
                <input type="hidden" name="slug" value={slug} />
                <input type="hidden" name="show" value={show} />
                <button type="submit" className={buttonClass("secondary")}>
                  {t("markAllRead")}
                </button>
              </form>
            ) : null}
          </>
        }
      />
      <Card>
        {list.items.length === 0 ? (
          <p className="text-muted">{t(show === "unread" ? "emptyUnread" : "empty")}</p>
        ) : (
          <ul className="flex flex-col">
            {list.items.map((n) => {
              const href = notificationHref(slug, n);
              const unread = n.readAt === null;
              const name = about(n);
              return (
                <li
                  key={n.id}
                  className="flex flex-wrap items-center gap-3 border-t border-line py-3 first:border-t-0"
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <p className="flex flex-wrap items-center gap-2">
                      <span className={unread ? "font-semibold text-ink" : "font-medium text-ink-soft"}>
                        {t(`kinds.${n.kind}`)}
                      </span>
                      {unread ? <Badge tone="warn">{t("new")}</Badge> : null}
                    </p>
                    <p className="text-ink-soft">{name}</p>
                    <p className="text-sm text-muted">
                      {n.dueAt ? (
                        <>
                          <time dateTime={n.dueAt}>
                            {t(n.kind === "first_response_overdue" ? "answerDue" : "dueAt", {
                              when: at(n.dueAt),
                            })}
                          </time>
                          {" · "}
                        </>
                      ) : null}
                      <time dateTime={n.createdAt}>{t("received", { when: at(n.createdAt) })}</time>
                    </p>
                  </div>
                  {href && unread ? (
                    <form action={openNotification}>
                      <input type="hidden" name="slug" value={slug} />
                      <input type="hidden" name="id" value={n.id} />
                      <button
                        type="submit"
                        aria-label={t("openLabel", { subject: name })}
                        className={buttonClass("secondary")}
                      >
                        {t("open")}
                      </button>
                    </form>
                  ) : href ? (
                    <Link
                      href={href}
                      aria-label={t("openLabel", { subject: name })}
                      className={buttonClass("ghost")}
                    >
                      {t("open")}
                    </Link>
                  ) : null}
                  {unread ? (
                    <form action={openNotification}>
                      <input type="hidden" name="slug" value={slug} />
                      <input type="hidden" name="id" value={n.id} />
                      <input type="hidden" name="show" value={show} />
                      <input type="hidden" name="stay" value="1" />
                      <button
                        type="submit"
                        aria-label={t("markReadLabel", { subject: name })}
                        className={buttonClass("ghost")}
                      >
                        {t("markRead")}
                      </button>
                    </form>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
        {list.nextCursor ? (
          <p className="mt-4">
            <Link
              href={`${base}?${new URLSearchParams({ show, cursor: list.nextCursor }).toString()}`}
              className={buttonClass("secondary")}
            >
              {t("older")}
            </Link>
          </p>
        ) : null}
      </Card>

      <Card aria-labelledby="how-you-are-told" className="mt-7">
        <h2 id="how-you-are-told" className="text-lg font-bold text-ink">
          {t("preferences.title")}
        </h2>
        <p className="mt-1 max-w-prose text-muted">{t("preferences.intro")}</p>
        {preferences.emailAvailable ? null : (
          <p className="mt-3 max-w-prose rounded-lg bg-warn-tint p-3 text-warn">
            {t("preferences.emailOff")}
          </p>
        )}
        {q.error ? (
          <p role="alert" className="mt-3 max-w-prose rounded-lg bg-bad-tint p-3 font-semibold text-bad">
            {t("preferences.error")}
          </p>
        ) : q.saved ? (
          <p role="status" className="mt-3 max-w-prose rounded-lg bg-good-tint p-3 font-semibold text-good">
            {t("preferences.saved")}
          </p>
        ) : null}
        <form action={saveNotificationPreferences} className="mt-3 flex flex-col gap-1">
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="channels" value={preferences.push.available ? "email,push" : "email"} />
          {kinds.map((kind) => (
            <input key={kind} type="hidden" name="kinds" value={kind} />
          ))}
          <div className="flex flex-wrap gap-x-10 gap-y-3">
            {(preferences.push.available ? (["email", "push"] as const) : (["email"] as const)).map(
              (channel) => (
                <fieldset key={channel} className="flex flex-col">
                  <legend className="mb-1 font-semibold text-ink">
                    {t(channel === "email" ? "preferences.email" : "push.label")}
                  </legend>
                  {kinds.map((kind) => (
                    <label key={kind} className="flex min-h-11 items-center gap-2 text-ink">
                      <input
                        type="checkbox"
                        name={`${channel}:${kind}`}
                        defaultChecked={preferences.items.find((p) => p.kind === kind)?.[channel] ?? true}
                        className={`size-4 accent-accent ${focusRing}`}
                      />
                      {t(`kinds.${kind}`)}
                    </label>
                  ))}
                </fieldset>
              ),
            )}
          </div>
          <button type="submit" className={`${buttonClass("primary")} mt-2 self-start`}>
            {t("preferences.save")}
          </button>
        </form>

        <section aria-labelledby="push-here" className="mt-6 border-t border-line pt-4">
          <h3 id="push-here" className="font-bold text-ink">
            {t("push.title")}
          </h3>
          {preferences.push.available ? (
            <>
              <p className="mt-1 mb-2 max-w-prose text-sm text-muted">{t("push.intro")}</p>
              {preferences.push.publicKey ? (
                <PushToggle
                  slug={slug}
                  publicKey={preferences.push.publicKey}
                  labels={{
                    enable: t("push.enable"),
                    disable: t("push.disable"),
                    on: t("push.on"),
                    off: t("push.off"),
                    unsupported: t("push.unsupported"),
                    denied: t("push.denied"),
                    failed: t("push.failed"),
                    working: t("push.working"),
                  }}
                />
              ) : null}
              <p className="mt-2 text-sm text-muted">
                {t("push.devices", { count: preferences.push.devices })}
              </p>
            </>
          ) : (
            <p className="mt-1 max-w-prose text-muted">{t("push.unavailable")}</p>
          )}
        </section>
      </Card>
    </>
  );
}
