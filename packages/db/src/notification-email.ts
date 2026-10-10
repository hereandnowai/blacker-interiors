import { NOTIFICATION_KINDS, type ActivityKind, type NotificationKind } from "@designos/config";
import { assertUuid, type TenantTx } from "./client.js";
import {
  asDueStage,
  type InvoiceDueStage,
  type NotificationDetail,
  type QuoteDecision,
} from "./notifications.js";

/**
 * Notifications by e-mail and each person's preferences (PRD M15, Phase 1 S9 part 2). The notifications table is the
 * queue: the worker claims rows, sends them outside the transaction and records how each ended. Row-level security
 * scopes every query to the tenant.
 */
export interface NotificationPreference {
  kind: NotificationKind;
  email: boolean;
  push: boolean;
}

/** Every kind with the person's choice; a kind they never touched is on for every channel. */
export async function notificationPreferences(
  tx: TenantTx,
  userId: string,
): Promise<NotificationPreference[]> {
  assertUuid(userId, "user id");
  const rows = await tx.notification_preferences.findMany({
    where: { user_id: userId },
    select: { kind: true, email: true, push: true },
  });
  return NOTIFICATION_KINDS.map((kind) => {
    const row = rows.find((r) => r.kind === kind);
    return { kind, email: row?.email ?? true, push: row?.push ?? true };
  });
}

/** Saves the choices given; kinds that are left out keep what they had. */
export async function saveNotificationPreferences(
  tx: TenantTx,
  o: {
    tenantId: string;
    userId: string;
    items: { kind: NotificationKind; email?: boolean; push?: boolean }[];
  },
): Promise<NotificationPreference[]> {
  assertUuid(o.tenantId);
  assertUuid(o.userId, "user id");
  for (const item of o.items) {
    if (!NOTIFICATION_KINDS.includes(item.kind)) throw new Error("Unknown notification kind");
    const set = {
      ...(item.email !== undefined ? { email: item.email } : {}),
      ...(item.push !== undefined ? { push: item.push } : {}),
    };
    await tx.notification_preferences.upsert({
      where: { tenant_id_user_id_kind: { tenant_id: o.tenantId, user_id: o.userId, kind: item.kind } },
      update: set,
      create: { tenant_id: o.tenantId, user_id: o.userId, kind: item.kind, ...set, created_by: o.userId },
      select: { id: true },
    });
  }
  return notificationPreferences(tx, o.userId);
}

/** A notification on its way to a person, with everything a message about it needs. */
export interface NotificationDelivery {
  id: string;
  kind: NotificationKind;
  subject: string;
  leadId: string | null;
  projectId: string | null;
  activityKind: ActivityKind | null;
  dueAt: Date | null;
  used: number | null;
  cap: number | null;
  /** For a quote: which one, and for a decision what it was and the note that came with it. */
  quoteId: string | null;
  decision: QuoteDecision | null;
  note: string | null;
  /** For an invoice that is due: which one, its due date, and whether that is ahead, today or past. */
  invoiceId: string | null;
  dueDate: string | null;
  stage: InvoiceDueStage | null;
  /** For a production order that was dispatched: the contract to invoice from, and the order. */
  contractId: string | null;
  productionOrderId: string | null;
  /** For a render that is done: the design it is of. */
  designId: string | null;
  to: { address: string; name: string | null; locale: string | null };
  workspace: { name: string; slug: string; timezone: string; locale: string };
}

/** A notification the worker has claimed for sending by e-mail. */
export interface NotificationEmailJob extends NotificationDelivery {
  /** How many times sending has been tried, this one included. */
  attempt: number;
}

/** A claimed notification as the queries here and in notification-push.ts return it. */
export interface DeliveryRow {
  id: string;
  kind: string;
  subject: string;
  lead_id: string | null;
  project_id: string | null;
  detail: NotificationDetail;
  email: string;
  display_name: string | null;
  preferred_locale: string | null;
  tenant_name: string;
  tenant_slug: string;
  timezone: string;
  default_locale: string;
}

export const toDelivery = (r: DeliveryRow): NotificationDelivery => ({
  id: r.id,
  kind: r.kind as NotificationKind,
  subject: r.subject,
  leadId: r.lead_id,
  projectId: r.project_id,
  activityKind: (r.detail.activityKind as ActivityKind | undefined) ?? null,
  dueAt: r.detail.dueAt ? new Date(r.detail.dueAt) : null,
  used: r.detail.used ?? null,
  cap: r.detail.cap ?? null,
  quoteId: r.detail.quoteId ?? null,
  decision: r.detail.decision === "approved" || r.detail.decision === "returned" ? r.detail.decision : null,
  note: r.detail.note ?? null,
  invoiceId: r.detail.invoiceId ?? null,
  dueDate: r.detail.dueDate ?? null,
  stage: asDueStage(r.detail.stage),
  contractId: r.detail.contractId ?? null,
  productionOrderId: r.detail.productionOrderId ?? null,
  designId: r.detail.designId ?? null,
  to: { address: r.email, name: r.display_name, locale: r.preferred_locale },
  workspace: { name: r.tenant_name, slug: r.tenant_slug, timezone: r.timezone, locale: r.default_locale },
});

/** Not worth sending any more once this old: a reminder that arrives a day late only confuses. */
export const EMAIL_MAX_AGE_HOURS = 24;
/** A send is tried this many times before the row is given up as failed. */
export const EMAIL_MAX_ATTEMPTS = 5;

/**
 * Settles what will not be sent (too old, switched off by its reader, reader no longer active) and claims up to
 * `limit` of the rest for sending, oldest first. A row that failed for a passing reason waits five minutes per
 * attempt so far; a row left in `sending` by a worker that died is taken up again after ten minutes. Rows claimed
 * here are locked against a second worker until this transaction ends, and marked `sending` afterwards.
 */
export async function claimNotificationEmails(
  tx: TenantTx,
  o: { limit: number },
): Promise<NotificationEmailJob[]> {
  if (!Number.isInteger(o.limit) || o.limit < 1 || o.limit > 200)
    throw new Error("claimNotificationEmails: the limit must be between 1 and 200");
  await tx.$executeRaw`
    UPDATE app.notifications SET email_state = 'skipped', email_note = 'expired'
     WHERE email_state IN ('pending','sending')
       AND created_at < now() - make_interval(hours => ${EMAIL_MAX_AGE_HOURS}::int)`;
  await tx.$executeRaw`
    UPDATE app.notifications n SET email_state = 'skipped', email_note = 'preference'
     WHERE n.email_state = 'pending'
       AND EXISTS (SELECT 1 FROM app.notification_preferences p
                    WHERE p.tenant_id = n.tenant_id AND p.user_id = n.user_id AND p.kind = n.kind AND NOT p.email)`;
  await tx.$executeRaw`
    UPDATE app.notifications n SET email_state = 'skipped', email_note = 'inactive'
     WHERE n.email_state = 'pending'
       AND NOT EXISTS (SELECT 1 FROM app.memberships m JOIN platform.users u ON u.id = m.user_id
                        WHERE m.tenant_id = n.tenant_id AND m.user_id = n.user_id
                          AND m.status = 'active' AND u.status = 'active')`;
  const rows = await tx.$queryRaw<(DeliveryRow & { attempt: number })[]>`
    WITH picked AS (
      SELECT n.id FROM app.notifications n
       WHERE (n.email_state = 'pending'
              AND (n.email_attempts = 0
                   OR n.email_claimed_at < now() - make_interval(mins => 5 * n.email_attempts)))
          OR (n.email_state = 'sending' AND n.email_claimed_at < now() - interval '10 minutes')
       ORDER BY n.created_at, n.id
       LIMIT ${o.limit}
         FOR UPDATE SKIP LOCKED),
    claimed AS (
      UPDATE app.notifications n
         SET email_state = 'sending', email_claimed_at = now(), email_attempts = n.email_attempts + 1
        FROM picked WHERE n.id = picked.id
      RETURNING n.id, n.tenant_id, n.user_id, n.kind, n.subject, n.lead_id, n.project_id, n.detail,
                n.email_attempts, n.created_at)
    SELECT c.id, c.kind, c.subject, c.lead_id, c.project_id, c.detail, c.email_attempts::int AS attempt,
           u.email, u.display_name, u.preferred_locale,
           t.name AS tenant_name, t.slug AS tenant_slug, t.timezone, t.default_locale
      FROM claimed c
      JOIN platform.users u ON u.id = c.user_id
      JOIN platform.tenants t ON t.id = c.tenant_id
     ORDER BY c.created_at, c.id`;
  return rows.map((r) => ({ ...toDelivery(r), attempt: r.attempt }));
}

/**
 * Records how a claimed send ended. `retry` puts the row back for a later attempt, unless it has been tried
 * `EMAIL_MAX_ATTEMPTS` times, in which case it is given up as failed. Only a row that is still `sending` changes.
 */
export async function finishNotificationEmail(
  tx: TenantTx,
  o: { id: string; outcome: "sent" | "skipped" | "failed" | "retry"; note?: string },
): Promise<void> {
  assertUuid(o.id, "notification id");
  const note = o.note ? o.note.slice(0, 200) : null;
  if (o.outcome === "sent") {
    await tx.$executeRaw`
      UPDATE app.notifications SET email_state = 'sent', emailed_at = now(), email_note = ${note}
       WHERE id = ${o.id}::uuid AND email_state = 'sending'`;
    return;
  }
  const state = o.outcome === "retry" ? null : o.outcome;
  await tx.$executeRaw`
    UPDATE app.notifications
       SET email_state = coalesce(${state}, CASE WHEN email_attempts >= ${EMAIL_MAX_ATTEMPTS}::int
                                                 THEN 'failed' ELSE 'pending' END),
           email_note = ${note}
     WHERE id = ${o.id}::uuid AND email_state = 'sending'`;
}
