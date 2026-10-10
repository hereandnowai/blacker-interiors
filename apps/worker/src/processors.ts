import { createHash } from "node:crypto";
import {
  claimNotificationEmails,
  claimNotificationPushes,
  consumePoolQuota,
  consumeQuota,
  expireQuoteVersions,
  finishNotificationEmail,
  finishNotificationPush,
  notifyQuotaWarning,
  raiseReminders,
  runLeadImport,
  type Db,
  type LeadImportRun,
  type NotificationEmailJob,
  type NotificationPushJob,
} from "@designos/db";
import { EmailError, type EmailRoute, type EmailRoutes } from "@designos/integrations-email";
import { PushError, type PushProvider } from "@designos/integrations-push";
import type { JobData } from "./jobs.js";
import { renderNotificationEmail, renderNotificationPush } from "./notification-email.js";

/** What web push needs: the provider and where the app lives (for the link a notification opens). */
export interface PushDeps {
  provider: PushProvider;
  publicUrl: string;
}

/** What sending e-mail needs: the routes, where the app lives (for links) and each workspace's daily allowance. */
export interface EmailDeps {
  routes: EmailRoutes;
  publicUrl: string;
  tenantDailyCap: number;
}

export interface Deps {
  db: Db;
  /** Absent or null: e-mail is off and nothing is sent. */
  email?: EmailDeps | null;
  /** Absent or null: web push is off and nothing is pushed. */
  push?: PushDeps | null;
  /** Things an operator should see, such as the shared allowance running low. */
  warn?: (details: Record<string, unknown>, message: string) => void;
}

export interface NoopResult {
  ok: true;
  note: string | null;
}

export interface AuditExportResult {
  tenantId: string;
  count: number;
  /** SHA-256 over `id|created_at|action` lines in id order, so exports are verifiable and repeatable. */
  checksum: string;
}

export function noop(data: JobData<"noop">): Promise<NoopResult> {
  return Promise.resolve({ ok: true, note: data.note ?? null });
}

/** Tenant context is re-established from the payload: `withTenant` pins RLS for this transaction only. */
export async function auditExport(deps: Deps, data: JobData<"audit-export">): Promise<AuditExportResult> {
  const rows = await deps.db.withTenant(data.tenantId, (tx) =>
    tx.audit_events.findMany({
      where: {
        ...(data.from || data.to
          ? {
              created_at: {
                ...(data.from ? { gte: new Date(data.from) } : {}),
                ...(data.to ? { lte: new Date(data.to) } : {}),
              },
            }
          : {}),
      },
      orderBy: { id: "asc" },
      take: data.limit,
      select: { id: true, created_at: true, action: true },
    }),
  );
  const hash = createHash("sha256");
  for (const r of rows) hash.update(`${r.id}|${r.created_at.toISOString()}|${r.action}\n`);
  return { tenantId: data.tenantId, count: rows.length, checksum: hash.digest("hex") };
}

export interface CrmRemindersResult {
  /** Workspaces looked at (trial and active ones). */
  tenants: number;
  followUps: number;
  firstResponses: number;
}

/**
 * One sweep over every live workspace. Each workspace is handled in its own tenant-scoped transaction, so a failure in
 * one does not undo or block the others; the job then fails as a whole and the retry picks up only what is left,
 * because a reminder that was raised is stamped and never raised twice.
 */
export async function crmReminders(deps: Deps, data: JobData<"crm-reminders">): Promise<CrmRemindersResult> {
  const tenants = await deps.db.asPlatform("crm reminders: list live workspaces", (tx) =>
    tx.tenants.findMany({ where: { status: { in: ["trial", "active"] } }, select: { id: true } }),
  );
  const result: CrmRemindersResult = { tenants: tenants.length, followUps: 0, firstResponses: 0 };
  const failed: string[] = [];
  for (const tenant of tenants) {
    try {
      const raised = await deps.db.withTenant(tenant.id, (tx) =>
        raiseReminders(tx, { followUpLeadMinutes: data.followUpLeadMinutes }),
      );
      result.followUps += raised.followUps;
      result.firstResponses += raised.firstResponses;
    } catch {
      failed.push(tenant.id);
    }
  }
  if (failed.length > 0) throw new Error(`crm-reminders failed for ${String(failed.length)} workspace(s)`);
  return result;
}

/**
 * Runs a CSV import. The work and its progress live in `@designos/db`; a retry continues where the last attempt
 * stopped, and the last attempt marks the import as failed so that the user is not left watching "running" for ever.
 */
export function leadImport(
  deps: Deps,
  data: JobData<"lead-import">,
  meta: { lastAttempt: boolean },
): Promise<LeadImportRun> {
  return runLeadImport(deps.db, {
    tenantId: data.tenantId,
    importId: data.importId,
    lastAttempt: meta.lastAttempt,
  });
}

export interface NotificationEmailsResult {
  tenants: number;
  sent: number;
  /** Not sent and not tried again: an allowance was used up. */
  skipped: number;
  /** Put back for a later attempt (the mail server could not be reached). */
  retried: number;
  /** Refused for good by the mail server, or not a message that can be sent. */
  failed: number;
}

type Outcome = "sent" | "skipped" | "retried" | "failed";

/**
 * One route's share of the installation-wide daily allowance. The counter belongs to no workspace, so it is opened
 * with the platform role. An attempt costs a unit whether or not the server takes the message.
 */
async function takeFromPool(deps: Deps, route: EmailRoute, period: string): Promise<boolean> {
  const quota = await deps.db.asPlatform("notification e-mails: shared daily allowance", (tx) =>
    consumePoolQuota(tx, { scope: "email", key: route.provider.name, period, cap: route.dailyCap }),
  );
  if (quota.crossed80) {
    deps.warn?.(
      { route: route.provider.name, used: quota.used, cap: quota.cap },
      "e-mail allowance for the whole installation is at 80% for today",
    );
  }
  return quota.allowed;
}

/** Sends one claimed notification and records how it ended. Never throws for a problem with a single message. */
async function sendOne(
  deps: Deps,
  email: EmailDeps,
  tenantId: string,
  job: NotificationEmailJob,
  period: string,
): Promise<Outcome> {
  const finish = (outcome: "sent" | "skipped" | "failed" | "retry", note: string): Promise<void> =>
    deps.db.withTenant(tenantId, (tx) => finishNotificationEmail(tx, { id: job.id, outcome, note }));

  // The workspace's own allowance first: it is the cheaper check and keeps one workspace from using up everyone's.
  const own = await deps.db.withTenant(tenantId, async (tx) => {
    const quota = await consumeQuota(tx, {
      tenantId,
      scope: "email",
      key: "send",
      period,
      cap: email.tenantDailyCap,
    });
    if (quota.crossed80) {
      await tx.audit_events.create({
        data: {
          tenant_id: tenantId,
          actor_kind: "system",
          action: "system.quota.80_percent",
          entity_type: "quota",
          entity_id: `email:send:${period}`,
          after: { used: quota.used, cap: quota.cap },
        },
      });
      await notifyQuotaWarning(tx, { scope: "email", key: "send", used: quota.used, cap: quota.cap });
    }
    return quota;
  });
  if (!own.allowed) {
    await finish("skipped", "workspace_allowance");
    return "skipped";
  }

  const rendered = renderNotificationEmail(job, { publicUrl: email.publicUrl });
  const routes = [email.routes.primary, ...(email.routes.fallback ? [email.routes.fallback] : [])];
  let lastProblem: EmailError | null = null;
  for (const route of routes) {
    if (!(await takeFromPool(deps, route, period))) continue;
    try {
      await route.provider.send({
        from: { address: route.from, name: job.workspace.name },
        to: { address: job.to.address, ...(job.to.name ? { name: job.to.name } : {}) },
        subject: rendered.subject,
        text: rendered.text,
        html: rendered.html,
      });
      await finish("sent", route.provider.name);
      return "sent";
    } catch (err) {
      if (!(err instanceof EmailError)) throw err;
      if (err.reason !== "unavailable") {
        await finish("failed", err.reason);
        return "failed";
      }
      lastProblem = err; // this route is down: the next one may work
    }
  }
  if (lastProblem) {
    await finish("retry", "unavailable");
    return "retried";
  }
  await finish("skipped", "allowance"); // every route has used up its day
  return "skipped";
}

/**
 * One sweep over every live workspace: claims the notifications that are waiting to go out by e-mail and sends them.
 * A claim is committed before anything is sent, so a message is never sent by two workers; a worker that dies
 * mid-send leaves the row to be taken up again later. A failure in one workspace does not stop the others; the job
 * then fails as a whole so that it shows, and the next run carries on.
 */
export async function notificationEmails(
  deps: Deps,
  data: JobData<"notification-emails">,
): Promise<NotificationEmailsResult> {
  const result: NotificationEmailsResult = { tenants: 0, sent: 0, skipped: 0, retried: 0, failed: 0 };
  const email = deps.email;
  if (!email) return result;
  const tenants = await deps.db.asPlatform("notification e-mails: list live workspaces", (tx) =>
    tx.tenants.findMany({ where: { status: { in: ["trial", "active"] } }, select: { id: true } }),
  );
  result.tenants = tenants.length;
  const period = new Date().toISOString().slice(0, 10);
  const broken: string[] = [];
  for (const tenant of tenants) {
    try {
      const jobs = await deps.db.withTenant(tenant.id, (tx) =>
        claimNotificationEmails(tx, { limit: data.batch }),
      );
      for (const job of jobs) result[await sendOne(deps, email, tenant.id, job, period)] += 1;
    } catch {
      broken.push(tenant.id);
    }
  }
  if (broken.length > 0)
    throw new Error(`notification-emails failed for ${String(broken.length)} workspace(s)`);
  return result;
}

export interface NotificationPushesResult {
  tenants: number;
  /** Notifications that reached at least one browser. */
  sent: number;
  /** Notifications that reached none of their reader's browsers. */
  failed: number;
  /** Subscriptions the push services reported as gone, now forgotten. */
  forgotten: number;
}

/** Pushes one claimed notification to every browser of its reader and records how it ended. */
async function pushOne(
  deps: Deps,
  push: PushDeps,
  tenantId: string,
  job: NotificationPushJob,
): Promise<{ sent: boolean; forgotten: number }> {
  const message = renderNotificationPush(job, { publicUrl: push.publicUrl });
  const delivered: string[] = [];
  const gone: string[] = [];
  let problem = "no_device";
  for (const device of job.devices) {
    try {
      await push.provider.send(device, message);
      delivered.push(device.id);
    } catch (err) {
      if (!(err instanceof PushError)) throw err;
      // A subscription that is gone, or that no push service would accept, is of no further use.
      if (err.reason === "gone" || err.reason === "invalid") gone.push(device.id);
      problem = err.reason;
    }
  }
  const sent = delivered.length > 0;
  await deps.db.withTenant(tenantId, (tx) =>
    finishNotificationPush(tx, {
      id: job.id,
      outcome: sent ? "sent" : "failed",
      ...(sent ? {} : { note: problem }),
      delivered,
      gone,
    }),
  );
  return { sent, forgotten: gone.length };
}

/**
 * One sweep over every live workspace: claims the notifications that are waiting to be pushed and posts each to the
 * browsers of its reader. A push is tried once: what a device cannot be told now is not worth telling it late, and
 * the notification is in the inbox either way. A failure in one workspace does not stop the others; the job then
 * fails as a whole so that it shows.
 */
export async function notificationPushes(
  deps: Deps,
  data: JobData<"notification-pushes">,
): Promise<NotificationPushesResult> {
  const result: NotificationPushesResult = { tenants: 0, sent: 0, failed: 0, forgotten: 0 };
  const push = deps.push;
  if (!push) return result;
  const tenants = await deps.db.asPlatform("notification pushes: list live workspaces", (tx) =>
    tx.tenants.findMany({ where: { status: { in: ["trial", "active"] } }, select: { id: true } }),
  );
  result.tenants = tenants.length;
  const broken: string[] = [];
  for (const tenant of tenants) {
    try {
      const jobs = await deps.db.withTenant(tenant.id, (tx) =>
        claimNotificationPushes(tx, { limit: data.batch }),
      );
      for (const job of jobs) {
        const outcome = await pushOne(deps, push, tenant.id, job);
        result[outcome.sent ? "sent" : "failed"] += 1;
        result.forgotten += outcome.forgotten;
      }
    } catch {
      broken.push(tenant.id);
    }
  }
  if (broken.length > 0)
    throw new Error(`notification-pushes failed for ${String(broken.length)} workspace(s)`);
  return result;
}

export interface QuoteExpiryResult {
  tenants: number;
  expired: number;
}

/**
 * Marks issued quotes as expired the day after their validity ends (Phase 2 S7). "Today" is each workspace's own
 * day. Every expiry is written to the workspace's audit log as the system's doing. Like the reminders, a failure in
 * one workspace does not stop the others; the job then fails and the retry finds only what is left.
 */
export async function quoteExpiry(deps: Deps): Promise<QuoteExpiryResult> {
  const tenants = await deps.db.asPlatform("quote expiry: list live workspaces", (tx) =>
    tx.tenants.findMany({
      where: { status: { in: ["trial", "active"] } },
      select: { id: true, timezone: true },
    }),
  );
  const result: QuoteExpiryResult = { tenants: tenants.length, expired: 0 };
  const failed: string[] = [];
  for (const tenant of tenants) {
    try {
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: tenant.timezone }).format(new Date());
      result.expired += await deps.db.withTenant(tenant.id, async (tx) => {
        const gone = await expireQuoteVersions(tx, today);
        for (const version of gone) {
          await tx.audit_events.create({
            data: {
              tenant_id: tenant.id,
              actor_kind: "system",
              action: "system.quote.expired",
              entity_type: "quote",
              entity_id: version.quoteId,
              after: { versionNo: version.versionNo, validUntil: version.validUntil },
            },
          });
        }
        return gone.length;
      });
    } catch {
      failed.push(tenant.id);
    }
  }
  if (failed.length > 0) throw new Error(`quote-expiry failed for ${String(failed.length)} workspace(s)`);
  return result;
}
