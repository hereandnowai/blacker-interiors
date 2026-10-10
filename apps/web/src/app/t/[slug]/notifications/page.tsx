import { INTL_TAG, type Locale } from "@designos/i18n";
import { Badge, buttonClass, Card, focusRing, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { apiFetch } from "@/lib/api";
import { markAllNotificationsRead, openNotification } from "@/lib/notification-actions";
import { notificationHref, type Notification, type NotificationList } from "@/lib/notifications";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("notifications"))("title") };
}

const QUOTA_TEXT = { "maps:tiles": "maps_tiles" } as const;

/**
 * The signed-in person's notifications (PRD M15): follow-ups that are due, leads waiting for an answer, leads given
 * to them and allowances running low. Opening one marks it as read and goes to the lead or project it is about.
 */
export default async function NotificationsPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ show?: string; cursor?: string }>;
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
  const list = await apiFetch<NotificationList>(`/notifications?${query.toString()}`, {
    tenant: slug,
    returnTo: show === "unread" ? `${base}?show=unread` : base,
  });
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
    </>
  );
}
