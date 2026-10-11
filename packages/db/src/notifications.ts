import {
  NOTIFICATION_FALLBACK_PERMISSION,
  type ActivityKind,
  type NotificationKind,
  type Permission,
} from "@designos/config";
import { assertUuid, Prisma, type TenantTx } from "./client.js";
import { exactTime, pageAfter, type PageAfter } from "./paging.js";

/**
 * In-app notifications (PRD M15, Phase 1 S9). A row tells one person about one thing and keeps what they were told as
 * it was then (`subject`, `detail`). Row-level security scopes every query to the tenant; a person only ever reads and
 * changes their own rows, which every function here enforces through `userId`.
 */
export interface NotificationRow {
  id: string;
  kind: NotificationKind;
  /** The lead's or project's name at the time, or `<scope>:<key>` of an allowance. */
  subject: string;
  leadId: string | null;
  projectId: string | null;
  activityId: string | null;
  /** For a follow-up: what kind of work it is and when it is due. */
  activityKind: ActivityKind | null;
  dueAt: Date | null;
  /** For an allowance: how much of it is used. */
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
  /**
   * For a production order that was dispatched: the contract whose payment line is now to be invoiced, and the
   * order itself. The line's label is in `note`.
   */
  contractId: string | null;
  productionOrderId: string | null;
  /**
   * For a render that is done: the design it is of; how it went ("done" or "failed") is in `note`. For a design
   * a client answered: that design; the answer ("approved" or "changes_requested") is in `note`.
   */
  designId: string | null;
  readAt: Date | null;
  createdAt: Date;
  /** `createdAt` to the microsecond, as the database holds it: pass it back as `before.at` for the next page. */
  createdAtExact: string;
}

/** What a quote sent for approval came back as. */
export type QuoteDecision = "approved" | "returned";
/** Where an invoice stands against its due date when staff are reminded of it: three days ahead, on the day, after. */
export type InvoiceDueStage = "soon" | "today" | "overdue";
export const asDueStage = (stage: string | undefined): InvoiceDueStage | null =>
  stage === "soon" || stage === "today" || stage === "overdue" ? stage : null;

/** What a notification keeps next to its subject, by kind. */
export interface NotificationDetail {
  activityKind?: string;
  dueAt?: string;
  used?: number;
  cap?: number;
  quoteId?: string;
  versionNo?: number;
  discountPercent?: string;
  decision?: string;
  note?: string | null;
  invoiceId?: string;
  dueDate?: string;
  stage?: string;
  contractId?: string;
  productionOrderId?: string;
  designId?: string;
}

interface Raw {
  id: string;
  kind: string;
  subject: string;
  lead_id: string | null;
  project_id: string | null;
  activity_id: string | null;
  detail: NotificationDetail;
  read_at: Date | null;
  created_at: Date;
  created_at_exact: string;
}

// The page boundary is the exact creation time: a sweep writes many rows in the same instant (see paging.ts).
const COLUMNS = Prisma.sql`
  n.id, n.kind, n.subject, n.lead_id, n.project_id, n.activity_id, n.detail, n.read_at, n.created_at,
  ${exactTime(Prisma.sql`n.created_at`)} AS created_at_exact`;

const toRow = (r: Raw): NotificationRow => ({
  id: r.id,
  kind: r.kind as NotificationKind,
  subject: r.subject,
  leadId: r.lead_id,
  projectId: r.project_id,
  activityId: r.activity_id,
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
  readAt: r.read_at,
  createdAt: r.created_at,
  createdAtExact: r.created_at_exact,
});

/** One person's notifications, newest first. `before` continues after the last row of the previous page. */
export async function listNotifications(
  tx: TenantTx,
  filter: { userId: string; unreadOnly?: boolean; limit?: number; before?: PageAfter },
): Promise<NotificationRow[]> {
  assertUuid(filter.userId, "user id");
  const where: Prisma.Sql[] = [Prisma.sql`n.user_id = ${filter.userId}::uuid`];
  if (filter.unreadOnly) where.push(Prisma.sql`n.read_at IS NULL`);
  if (filter.before) {
    const { at, id } = pageAfter(filter.before);
    where.push(Prisma.sql`(n.created_at, n.id) < (${at}, ${id})`);
  }
  const limit = Math.min(Math.max(filter.limit ?? 50, 1), 100);
  const rows = await tx.$queryRaw<Raw[]>`
    SELECT ${COLUMNS}
      FROM app.notifications n
     WHERE ${Prisma.join(where, " AND ")}
     ORDER BY n.created_at DESC, n.id DESC
     LIMIT ${limit}`;
  return rows.map(toRow);
}

export async function unreadNotifications(tx: TenantTx, userId: string): Promise<number> {
  assertUuid(userId, "user id");
  const rows = await tx.$queryRaw<{ n: number }[]>`
    SELECT count(*)::int AS n FROM app.notifications WHERE user_id = ${userId}::uuid AND read_at IS NULL`;
  return rows[0]?.n ?? 0;
}

/** Marks one of the person's notifications as read. Null when it is not theirs; reading twice keeps the first time. */
export async function markNotificationRead(
  tx: TenantTx,
  o: { userId: string; id: string },
): Promise<NotificationRow | null> {
  assertUuid(o.userId, "user id");
  assertUuid(o.id, "notification id");
  const rows = await tx.$queryRaw<Raw[]>`
    UPDATE app.notifications n SET read_at = coalesce(n.read_at, now())
     WHERE n.id = ${o.id}::uuid AND n.user_id = ${o.userId}::uuid
    RETURNING ${COLUMNS}`;
  return rows[0] ? toRow(rows[0]) : null;
}

/** Marks everything the person has not read yet as read; returns how many that was. */
export function markAllNotificationsRead(tx: TenantTx, userId: string): Promise<number> {
  assertUuid(userId, "user id");
  return tx.$executeRaw`
    UPDATE app.notifications SET read_at = now() WHERE user_id = ${userId}::uuid AND read_at IS NULL`;
}

/** Active members whose role includes the permission. */
const membersWith = (permission: Permission): Prisma.Sql => Prisma.sql`
  SELECT m.tenant_id, m.user_id
    FROM app.memberships m
    JOIN platform.users u ON u.id = m.user_id AND u.status = 'active'
   WHERE m.status = 'active'
     AND EXISTS (SELECT 1 FROM app.role_permissions p
                  WHERE p.tenant_id = m.tenant_id AND p.role_id = m.role_id AND p.permission = ${permission})`;

/**
 * Tells someone that a lead is now theirs. Nothing is written when they did it themselves, or when the lead has gone.
 * `byUserId` is null when the assignment rules chose them.
 */
export async function notifyLeadAssigned(
  tx: TenantTx,
  o: { leadId: string; userId: string; byUserId: string | null },
): Promise<boolean> {
  assertUuid(o.leadId, "lead id");
  assertUuid(o.userId, "user id");
  if (o.byUserId === o.userId) return false;
  if (o.byUserId) assertUuid(o.byUserId, "user id");
  const written = await tx.$executeRaw`
    INSERT INTO app.notifications(tenant_id, user_id, kind, lead_id, subject, created_by)
    SELECT l.tenant_id, ${o.userId}::uuid, 'lead_assigned', l.id, left(l.name, 300), ${o.byUserId}::uuid
      FROM app.leads l WHERE l.id = ${o.leadId}::uuid`;
  return written > 0;
}

/**
 * Tells the people who look after the workspace's settings that an allowance has reached 80% for its period. Call it
 * once per counter, when `consumeQuota` reports `crossed80`. Returns how many people were told.
 */
export function notifyQuotaWarning(
  tx: TenantTx,
  o: { scope: string; key: string; used: number; cap: number },
): Promise<number> {
  return tx.$executeRaw`
    INSERT INTO app.notifications(tenant_id, user_id, kind, subject, detail)
    SELECT r.tenant_id, r.user_id, 'quota_warning', ${`${o.scope}:${o.key}`},
           jsonb_build_object('used', ${o.used}::int, 'cap', ${o.cap}::int)
      FROM (${membersWith(NOTIFICATION_FALLBACK_PERMISSION.quota_warning)}) r`;
}

/**
 * Tells everyone who may approve quotes, except the person asking, that a quote waits for approval. Returns how many
 * people were told. The subject is the quote's number and title as they are now.
 */
export function notifyQuoteApprovalRequested(
  tx: TenantTx,
  o: { quoteId: string; versionNo: number; byUserId: string | null; discountPercent: string },
): Promise<number> {
  assertUuid(o.quoteId, "quote id");
  if (o.byUserId) assertUuid(o.byUserId, "user id");
  return tx.$executeRaw`
    INSERT INTO app.notifications(tenant_id, user_id, kind, project_id, subject, detail, created_by)
    SELECT q.tenant_id, r.user_id, 'quote_approval_requested', q.project_id,
           left(concat_ws(': ', q.number, q.title), 300),
           jsonb_build_object('quoteId', q.id, 'versionNo', ${o.versionNo}::int,
                              'discountPercent', ${o.discountPercent}::text),
           ${o.byUserId}::uuid
      FROM app.quotes q
      JOIN (${membersWith("quotes.approve")}) r ON r.tenant_id = q.tenant_id
     WHERE q.id = ${o.quoteId}::uuid AND r.user_id IS DISTINCT FROM ${o.byUserId}::uuid`;
}

/**
 * Tells the person who sent a quote for approval what was decided. Nothing is written when they decided it
 * themselves (took it back), or when they are no longer a member.
 */
export async function notifyQuoteDecided(
  tx: TenantTx,
  o: {
    quoteId: string;
    versionNo: number;
    toUserId: string;
    byUserId: string | null;
    decision: QuoteDecision;
    note: string | null;
  },
): Promise<boolean> {
  assertUuid(o.quoteId, "quote id");
  assertUuid(o.toUserId, "user id");
  if (o.byUserId === o.toUserId) return false;
  if (o.byUserId) assertUuid(o.byUserId, "user id");
  const written = await tx.$executeRaw`
    INSERT INTO app.notifications(tenant_id, user_id, kind, project_id, subject, detail, created_by)
    SELECT q.tenant_id, m.user_id, 'quote_decided', q.project_id,
           left(concat_ws(': ', q.number, q.title), 300),
           jsonb_build_object('quoteId', q.id, 'versionNo', ${o.versionNo}::int, 'decision', ${o.decision}::text,
                              'note', ${o.note}::text),
           ${o.byUserId}::uuid
      FROM app.quotes q
      JOIN app.memberships m ON m.tenant_id = q.tenant_id AND m.user_id = ${o.toUserId}::uuid
     WHERE q.id = ${o.quoteId}::uuid AND m.status = 'active'`;
  return written > 0;
}

/**
 * Tells everyone who bills that a production order was dispatched and that the line of its contract's payment
 * schedule it names is now to be invoiced (P5-Q9). The invoice is not raised by itself. Nothing is written for
 * an order that names no payment line. Returns how many people were told.
 */
export function notifyDispatchPaymentDue(
  tx: TenantTx,
  o: { productionOrderId: string; byUserId: string | null },
): Promise<number> {
  assertUuid(o.productionOrderId, "production order id");
  if (o.byUserId) assertUuid(o.byUserId, "user id");
  return tx.$executeRaw`
    INSERT INTO app.notifications(tenant_id, user_id, kind, project_id, subject, detail, created_by)
    SELECT o.tenant_id, r.user_id, 'dispatch_payment_due', o.project_id,
           left(concat_ws(': ', o.number, coalesce(cl.name, p.name)), 300),
           jsonb_build_object('contractId', o.contract_id, 'productionOrderId', o.id,
                              'note', left(coalesce(o.payment_label, c.number), 200)),
           ${o.byUserId}::uuid
      FROM app.production_orders o
      JOIN app.projects p ON p.tenant_id = o.tenant_id AND p.id = o.project_id
      LEFT JOIN app.clients cl ON cl.tenant_id = p.tenant_id AND cl.id = p.client_id
      JOIN app.contracts c ON c.tenant_id = o.tenant_id AND c.id = o.contract_id
      JOIN (${membersWith("invoices.write")}) r ON r.tenant_id = o.tenant_id
     WHERE o.id = ${o.productionOrderId}::uuid AND o.payment_line IS NOT NULL`;
}

/**
 * Tells the person who asked for a render that it is ready, or that it could not be made. Nobody else is told:
 * the picture is theirs to look at. Nothing is written for a render that nobody is on record as asking for.
 * Returns how many people were told (one, or none).
 */
export function notifyRenderDone(tx: TenantTx, o: { renderId: string; failed: boolean }): Promise<number> {
  assertUuid(o.renderId, "render id");
  return tx.$executeRaw`
    INSERT INTO app.notifications(tenant_id, user_id, kind, project_id, subject, detail, created_by)
    SELECT r.tenant_id, r.created_by, 'render_done', d.project_id, left(concat_ws(': ', r.title, d.name), 300),
           jsonb_build_object('designId', d.id, 'note', ${o.failed ? "failed" : "done"}::text), r.created_by
      FROM app.design_renders r
      JOIN app.designs d ON d.tenant_id = r.tenant_id AND d.id = r.design_id
     WHERE r.id = ${o.renderId}::uuid AND r.created_by IS NOT NULL`;
}

/**
 * Tells the firm that a client answered a design: the person who showed it to the client and the designer who
 * sent it for review (once, if they are the same), as long as they still work here. The answer is in `note`.
 * Nothing is written for a design that has no answer. Returns how many people were told.
 */
export function notifyDesignAnswered(tx: TenantTx, o: { designId: string }): Promise<number> {
  assertUuid(o.designId, "design id");
  return tx.$executeRaw`
    INSERT INTO app.notifications(tenant_id, user_id, kind, project_id, subject, detail)
    SELECT d.tenant_id, m.user_id, 'design_answered', d.project_id, left(d.name, 300),
           jsonb_build_object('designId', d.id, 'note', d.client_decision)
      FROM app.designs d
      JOIN app.memberships m ON m.tenant_id = d.tenant_id AND m.status = 'active'
                            AND m.user_id IN (d.client_shared_by, d.submitted_by)
      JOIN platform.users u ON u.id = m.user_id AND u.status = 'active'
     WHERE d.id = ${o.designId}::uuid AND d.client_decision IS NOT NULL`;
}

/**
 * Tells everyone who bills that a task of a project's schedule was finished and that the line of a contract's
 * payment schedule it names is now to be invoiced. The invoice is not raised by itself. Nothing is written for a
 * task that names no payment line. Returns how many people were told.
 */
export function notifyMilestonePaymentDue(
  tx: TenantTx,
  o: { taskId: string; byUserId: string | null },
): Promise<number> {
  assertUuid(o.taskId, "task id");
  if (o.byUserId) assertUuid(o.byUserId, "user id");
  return tx.$executeRaw`
    INSERT INTO app.notifications(tenant_id, user_id, kind, project_id, subject, detail, created_by)
    SELECT t.tenant_id, r.user_id, 'milestone_payment_due', t.project_id,
           left(concat_ws(': ', t.name, coalesce(cl.name, p.name)), 300),
           jsonb_build_object('contractId', t.contract_id, 'taskId', t.id,
                              'note', left(coalesce(t.payment_label, c.number), 200)),
           ${o.byUserId}::uuid
      FROM app.schedule_tasks t
      JOIN app.projects p ON p.tenant_id = t.tenant_id AND p.id = t.project_id
      LEFT JOIN app.clients cl ON cl.tenant_id = p.tenant_id AND cl.id = p.client_id
      JOIN app.contracts c ON c.tenant_id = t.tenant_id AND c.id = t.contract_id
      JOIN (${membersWith("invoices.write")}) r ON r.tenant_id = t.tenant_id
     WHERE t.id = ${o.taskId}::uuid AND t.payment_line IS NOT NULL`;
}

/**
 * The statements `raiseReminders` runs next to its stamps, so that a reminder and its notification are written
 * together or not at all. `due` and `late` are the rows that were just stamped.
 */
export const reminderNotifications = {
  /** A follow-up goes to whoever has to do it; one that sits on a project is filed under the project. */
  followUps: Prisma.sql`
    INSERT INTO app.notifications(tenant_id, user_id, kind, activity_id, lead_id, project_id, subject, detail)
    SELECT d.tenant_id, d.assignee_user_id, 'follow_up_due', d.id, d.lead_id, d.project_id,
           left(coalesce(p.name, l.name), 300),
           jsonb_build_object('activityKind', d.kind, 'dueAt', d.due_at)
      FROM due d
      LEFT JOIN app.leads l ON l.tenant_id = d.tenant_id AND l.id = d.lead_id
      LEFT JOIN app.projects p ON p.tenant_id = d.tenant_id AND p.id = d.project_id
     WHERE d.assignee_user_id IS NOT NULL
    RETURNING 1`,
  /** An unanswered lead goes to its owner; one without an owner to everyone who may hand out leads. */
  firstResponses: Prisma.sql`
    INSERT INTO app.notifications(tenant_id, user_id, kind, lead_id, subject, detail)
    SELECT late.tenant_id, r.user_id, 'first_response_overdue', late.id, left(late.name, 300),
           jsonb_build_object('dueAt', late.first_response_due_at)
      FROM late
      JOIN LATERAL (
        SELECT late.owner_user_id AS user_id WHERE late.owner_user_id IS NOT NULL
        UNION
        SELECT f.user_id FROM (${membersWith(NOTIFICATION_FALLBACK_PERMISSION.first_response_overdue)}) f
         WHERE late.owner_user_id IS NULL AND f.tenant_id = late.tenant_id
      ) r ON true
    RETURNING 1`,
};

/**
 * Reminds those who bill of the workspace's invoices that fall due in three days, fall due today, or have been
 * due for a whole number of weeks (P4-Q12), once per invoice and day. Only tax invoices with something due now:
 * one that is paid, or has only its retention left, is nobody's worry. `today` is the workspace's own day.
 * Returns how many notifications were written.
 */
export async function raiseInvoiceReminders(tx: TenantTx, today: string): Promise<number> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new Error("raiseInvoiceReminders: not a date");
  const written = await tx.$queryRaw<{ n: number }[]>`
    WITH due AS (
      UPDATE app.invoices i SET last_reminder_on = ${today}::date
       WHERE i.kind = 'tax_invoice' AND i.status IN ('issued','part_paid') AND i.due_date IS NOT NULL
         AND i.last_reminder_on IS DISTINCT FROM ${today}::date
         AND (i.due_date - ${today}::date = 3 OR i.due_date = ${today}::date
              OR (${today}::date > i.due_date AND (${today}::date - i.due_date) % 7 = 0))
         AND i.total_minor
             + coalesce((SELECT sum(n.total_minor) FROM app.credit_notes n
                          WHERE n.tenant_id = i.tenant_id AND n.invoice_id = i.id), 0)
             - coalesce((SELECT sum(p.amount_minor) FROM app.payments p
                          WHERE p.tenant_id = i.tenant_id AND p.invoice_id = i.id AND p.voided_at IS NULL), 0)
             > (SELECT CASE WHEN c.retention_released_at IS NULL THEN i.retention_minor ELSE 0 END
                  FROM app.contracts c WHERE c.tenant_id = i.tenant_id AND c.id = i.contract_id)
      RETURNING i.tenant_id, i.id, i.project_id, i.number, i.due_date
    ), told AS (
      INSERT INTO app.notifications(tenant_id, user_id, kind, project_id, subject, detail)
      SELECT d.tenant_id, r.user_id, 'invoice_due', d.project_id, left(concat_ws(': ', d.number, cl.name), 300),
             jsonb_build_object(
               'invoiceId', d.id, 'dueDate', d.due_date,
               'stage', CASE WHEN d.due_date > ${today}::date THEN 'soon'
                             WHEN d.due_date = ${today}::date THEN 'today' ELSE 'overdue' END)
        FROM due d
        JOIN app.projects p ON p.tenant_id = d.tenant_id AND p.id = d.project_id
        JOIN app.clients cl ON cl.tenant_id = p.tenant_id AND cl.id = p.client_id
        JOIN (${membersWith("invoices.write")}) r ON r.tenant_id = d.tenant_id
      RETURNING 1
    )
    SELECT count(*)::int AS n FROM told`;
  return written[0]?.n ?? 0;
}
