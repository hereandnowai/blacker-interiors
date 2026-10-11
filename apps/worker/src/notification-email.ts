import type { NotificationDelivery } from "@designos/db";
import { directionOf, INTL_TAG, isLocale, loadMessages, type Locale } from "@designos/i18n";

/**
 * Turns a notification into an e-mail or a push message (PRD M15, Phase 1 S9): the same words as the inbox, in the
 * reader's own language (the one they chose, else the workspace's), with times on the workspace's clock and a link to
 * what it is about. Pure: no database, no network.
 */
export interface RenderedEmail {
  subject: string;
  /** The one sentence that says what happened; also the text of a push message. */
  body: string;
  text: string;
  html: string;
  /** Where the message leads. */
  url: string;
  locale: Locale;
}

export interface RenderedPush {
  title: string;
  body: string;
  url: string;
  /** One notification, one entry on the device: a second push for the same notification replaces the first. */
  tag: string;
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

const fill = (template: string, values: Record<string, string>): string =>
  template.replace(/\{(\w+)\}/g, (whole, key: string) => values[key] ?? whole);

const escapeHtml = (text: string): string =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

/** Line breaks would end a header early; a subject is one line. */
const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

/**
 * Where the notification leads: the quote, the invoice or the contract it is about, else the project when it has
 * one, else the lead, else the inbox.
 */
export function notificationUrl(publicUrl: string, job: NotificationDelivery): string {
  const base = `${publicUrl.replace(/\/+$/, "")}/t/${encodeURIComponent(job.workspace.slug)}`;
  if (job.quoteId) return `${base}/quotes/${job.quoteId}`;
  if (job.invoiceId) return `${base}/invoices/${job.invoiceId}`;
  // A render leads to its design, where the picture is among the design's pictures.
  if (job.designId && job.projectId) return `${base}/projects/${job.projectId}/designs/${job.designId}`;
  // A dispatch leads to the contract, where the invoice for its payment line is raised.
  if (job.contractId) return `${base}/contracts/${job.contractId}`;
  if (job.projectId) return `${base}/projects/${job.projectId}`;
  if (job.leadId) return `${base}/leads/${job.leadId}`;
  return `${base}/notifications`;
}

export function renderNotificationEmail(job: NotificationDelivery, o: { publicUrl: string }): RenderedEmail {
  const locale: Locale = isLocale(job.to.locale)
    ? job.to.locale
    : isLocale(job.workspace.locale)
      ? job.workspace.locale
      : "en";
  const m = loadMessages(locale).notifications;
  const kinds = loadMessages(locale).activities.kinds;
  const when = job.dueAt
    ? new Intl.DateTimeFormat(INTL_TAG[locale], {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: job.workspace.timezone,
      }).format(job.dueAt)
    : "";
  const name = oneLine(job.subject);
  const what = job.activityKind ? `${kinds[job.activityKind]}: ${name}` : name;
  const values = { name, what, when, workspace: oneLine(job.workspace.name) };

  let body: string;
  if (job.kind === "quota_warning") {
    const key = (QUOTA_TEXT as Record<string, keyof typeof m.quota | undefined>)[job.subject] ?? "other";
    body = fill(m.quota[key], { used: String(job.used ?? 0), cap: String(job.cap ?? 0) });
  } else if (job.kind === "invoice_due") {
    // The due date is a day of the calendar, written the reader's way.
    const date = job.dueDate
      ? new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium", timeZone: "UTC" }).format(
          new Date(`${job.dueDate}T00:00:00Z`),
        )
      : "";
    body = fill(m.invoiceDue[job.stage ?? "today"], { ...values, date });
  } else if (job.kind === "dispatch_payment_due") {
    body = fill(m.dispatchPaymentDue, { ...values, line: oneLine(job.note ?? "") });
  } else if (job.kind === "milestone_payment_due") {
    body = fill(m.milestonePaymentDue, { ...values, line: oneLine(job.note ?? "") });
  } else if (job.kind === "render_done") {
    body = fill(m.renderDone[job.note === "failed" ? "failed" : "done"], values);
  } else if (job.kind === "design_answered") {
    body = fill(m.designAnswered[job.note === "approved" ? "approved" : "changes_requested"], values);
  } else if (job.kind === "quote_decided") {
    const note = job.note ? ` ${fill(m.quoteDecision.note, { note: oneLine(job.note) })}` : "";
    body = `${fill(m.quoteDecision[job.decision === "returned" ? "returned" : "approved"], values)}${note}`;
  } else {
    body = fill(m.email.body[job.kind], values);
  }
  const subject = oneLine(fill(m.email.subject[job.kind], values)).slice(0, 300);
  const hello = fill(m.email.hello, { name: oneLine(job.to.name ?? "") || job.to.address });
  const open = fill(m.email.open, values);
  const footer = fill(m.email.footer, values);
  const url = notificationUrl(o.publicUrl, job);

  const text = [hello, "", body, "", open, url, "", "-- ", footer].join("\n");
  const html = [
    `<!doctype html>`,
    `<html lang="${locale}" dir="${directionOf(locale)}">`,
    `<body style="font-family:system-ui,sans-serif;line-height:1.5;color:#1f2933">`,
    `<p>${escapeHtml(hello)}</p>`,
    `<p>${escapeHtml(body)}</p>`,
    `<p>${escapeHtml(open)}<br><a href="${escapeHtml(url)}">${escapeHtml(url)}</a></p>`,
    `<p style="color:#667085;font-size:0.875em">${escapeHtml(footer)}</p>`,
    `</body>`,
    `</html>`,
  ].join("\n");
  return { subject, body, text, html, url, locale };
}

/** The same notification for a device's notification tray: the subject line as its title, the sentence as its text. */
export function renderNotificationPush(job: NotificationDelivery, o: { publicUrl: string }): RenderedPush {
  const mail = renderNotificationEmail(job, o);
  return { title: mail.subject, body: mail.body, url: mail.url, tag: job.id };
}
