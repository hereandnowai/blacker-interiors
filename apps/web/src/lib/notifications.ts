import "server-only";
import { cache } from "react";
import type { ActivityKind } from "@/lib/activities";
import { rawApi } from "@/lib/api";

export const NOTIFICATION_KINDS = [
  "follow_up_due",
  "first_response_overdue",
  "lead_assigned",
  "quota_warning",
  "quote_approval_requested",
  "quote_decided",
  "invoice_due",
  "dispatch_payment_due",
  "milestone_payment_due",
  "render_done",
  "design_answered",
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export interface Notification {
  id: string;
  kind: NotificationKind;
  /** The lead's or project's name as it was then, or `<scope>:<key>` of an allowance. */
  subject: string;
  leadId: string | null;
  projectId: string | null;
  activityId: string | null;
  activityKind: ActivityKind | null;
  dueAt: string | null;
  used: number | null;
  cap: number | null;
  quoteId: string | null;
  decision: "approved" | "returned" | null;
  note: string | null;
  invoiceId: string | null;
  dueDate: string | null;
  stage: "soon" | "today" | "overdue" | null;
  contractId: string | null;
  productionOrderId: string | null;
  /** For a render that is done: the design it is of; `note` is "done" or "failed". */
  designId: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationList {
  items: Notification[];
  unread: number;
  nextCursor: string | null;
  timezone: string;
}

export interface NotificationPreferences {
  items: { kind: NotificationKind; email: boolean; push: boolean }[];
  /** False while e-mail is switched off for the whole installation. */
  emailAvailable: boolean;
  /** Web push: whether the installation has it, the key a browser subscribes with, and the person's browsers. */
  push: { available: boolean; publicKey: string | null; devices: number };
}

/** The kinds a person can ever be sent, given what they may do: nobody is asked about news they cannot get. */
export const kindsFor = (permissions: readonly string[]): NotificationKind[] =>
  NOTIFICATION_KINDS.filter((kind) =>
    kind === "follow_up_due"
      ? true
      : kind === "quota_warning"
        ? permissions.includes("tenant.settings.update")
        : kind === "quote_approval_requested"
          ? permissions.includes("quotes.approve")
          : kind === "quote_decided"
            ? permissions.includes("quotes.write")
            : kind === "invoice_due" || kind === "dispatch_payment_due" || kind === "milestone_payment_due"
              ? permissions.includes("invoices.write")
              : kind === "render_done"
                ? permissions.includes("designs.write")
                : kind === "design_answered"
                  ? permissions.includes("designs.write") || permissions.includes("designs.review")
                  : permissions.includes("leads.read"),
  );

/**
 * Where a notification leads: the quote, the invoice or the contract it is about, else the project when it has
 * one, else the lead; an allowance has no page of its own.
 */
export const notificationHref = (
  slug: string,
  n: Pick<Notification, "leadId" | "projectId" | "quoteId" | "invoiceId" | "contractId" | "designId">,
): string | null =>
  n.designId && n.projectId
    ? `/t/${slug}/projects/${n.projectId}/designs/${n.designId}`
    : n.quoteId
      ? `/t/${slug}/quotes/${n.quoteId}`
      : n.invoiceId
        ? `/t/${slug}/invoices/${n.invoiceId}`
        : n.contractId
          ? `/t/${slug}/contracts/${n.contractId}`
          : n.projectId
            ? `/t/${slug}/projects/${n.projectId}`
            : n.leadId
              ? `/t/${slug}/leads/${n.leadId}`
              : null;

/** The number on the bell. A failure shows no number; it never breaks the page around it. */
export const unreadNotifications = cache(async (slug: string): Promise<number> => {
  const r = await rawApi<{ unread: number }>("/notifications/unread-count", slug);
  return r?.status === 200 ? (r.body as { unread: number }).unread : 0;
});
