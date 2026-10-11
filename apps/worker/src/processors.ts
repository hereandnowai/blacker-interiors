import { createHash, randomUUID } from "node:crypto";
import { DESIGN_PICTURES_MAX, safeFileName } from "@designos/config";
import {
  addAttachment,
  addDesignPicture,
  attachmentKey,
  claimDesignRender,
  claimNotificationEmails,
  claimNotificationPushes,
  consumePoolQuota,
  consumeQuota,
  deleteAttachment,
  designRenderExists,
  documentKey,
  documentToPrint,
  expireQuoteVersions,
  failDocument,
  failQuoteDocument,
  finishDesignRender,
  finishDocument,
  getDocument,
  finishNotificationEmail,
  finishQuoteDocument,
  getQuoteDocument,
  quoteDocumentKey,
  quoteDocumentToPrint,
  raiseInvoiceReminders,
  finishNotificationPush,
  notifyQuotaWarning,
  notifyRenderDone,
  raiseReminders,
  runLeadImport,
  type Db,
  type DocumentKind,
  type LeadImportRun,
  type NotificationEmailJob,
  type NotificationPushJob,
  type TenantTx,
} from "@designos/db";
import { EmailError, type EmailRoute, type EmailRoutes } from "@designos/integrations-email";
import { PushError, type PushProvider } from "@designos/integrations-push";
import { RENDER_QUALITIES, RenderError, type RenderProvider } from "@designos/integrations-render";
import type { OcrProvider } from "@designos/integrations-redact";
import type { ObjectStore } from "@designos/integrations-storage";
import type { Locale } from "@designos/i18n/locales";
import {
  pageFooterHtml,
  renderChangeOrderHtml,
  renderContractHtml,
  renderInvoiceHtml,
  renderDeckHtml,
  renderHandoverHtml,
  renderIndicativeDeckHtml,
  renderPurchaseOrderHtml,
  renderQuoteHtml,
  renderReceiptHtml,
  type ChangeOrderDocumentInput,
  type ContractDocumentInput,
  type InvoiceDocumentInput,
  type DeckDocumentInput,
  type HandoverDocumentInput,
  type IndicativeDeckInput,
  type PurchaseOrderDocumentInput,
  type QuoteDocumentInput,
  type ReceiptDocumentInput,
} from "@designos/pdf-templates";
import type { JobData } from "./jobs.js";
import { countPdfPages, type PdfPrinter } from "./pdf-printer.js";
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
  /** The object store and the printer; without both no PDF can be made. */
  storage?: ObjectStore | null;
  pdf?: PdfPrinter | null;
  /** The painter of photo-like renders (Blender, or its stand-in); absent or null: this worker makes none. */
  render?: RenderProvider | null;
  /** The reader of a picture's text (Tesseract on this machine, or its stand-in); without it no plan is covered. */
  ocr?: OcrProvider | null;
  /** Things an operator should see, such as the shared allowance running low. */
  warn?: (details: Record<string, unknown>, message: string) => void;
}

/**
 * The API queues a job inside the transaction that writes what the job is about, so that a queue that cannot take
 * the job leaves nothing behind. A quick worker can therefore be here before that transaction is committed, and
 * find nothing to do. So what is not there yet is looked for once more after a moment; if it is still missing the
 * job fails and the queue tries it again, and only the last attempt takes it that nothing is coming.
 */
export class NotCommittedYetError extends Error {}
const COMMIT_WAIT_MS = 300;

export async function onceCommitted<T>(
  look: () => Promise<T>,
  missing: (found: T) => boolean,
  o: { lastAttempt: boolean; what: string },
): Promise<T> {
  const first = await look();
  if (!missing(first)) return first;
  await new Promise((resolve) => setTimeout(resolve, COMMIT_WAIT_MS));
  const second = await look();
  if (!missing(second) || o.lastAttempt) return second;
  throw new NotCommittedYetError(`${o.what} is not there (yet)`);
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
  // An import that is not queued (yet) is left alone by the run, so looking again is asking again.
  return onceCommitted(
    () =>
      runLeadImport(deps.db, {
        tenantId: data.tenantId,
        importId: data.importId,
        lastAttempt: meta.lastAttempt,
      }),
    (run) => run.status === "not_found" || run.status === "preview",
    { lastAttempt: meta.lastAttempt, what: "The queued import" },
  );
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

export interface InvoiceRemindersResult {
  tenants: number;
  /** Notifications written: one per invoice that is due and per person who bills. */
  reminded: number;
}

/**
 * Reminds staff of invoices that are about to fall due, fall due today, or are overdue (PRD M10, P4-Q12). Each
 * workspace is taken on its own day; one that fails does not hold up the others, and the job fails at the end so
 * that the queue tries again (an invoice is reminded of once a day, so trying again writes nothing twice).
 */
export async function invoiceReminders(deps: Deps): Promise<InvoiceRemindersResult> {
  const tenants = await deps.db.asPlatform("invoice reminders: list live workspaces", (tx) =>
    tx.tenants.findMany({
      where: { status: { in: ["trial", "active"] } },
      select: { id: true, timezone: true },
    }),
  );
  const result: InvoiceRemindersResult = { tenants: tenants.length, reminded: 0 };
  const failed: string[] = [];
  for (const tenant of tenants) {
    try {
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: tenant.timezone }).format(new Date());
      result.reminded += await deps.db.withTenant(tenant.id, (tx) => raiseInvoiceReminders(tx, today));
    } catch {
      failed.push(tenant.id);
    }
  }
  if (failed.length > 0)
    throw new Error(`invoice-reminders failed for ${String(failed.length)} workspace(s)`);
  return result;
}

export interface QuotePdfResult {
  /** `printed`: stored and recorded. `skipped`: not waiting any more. `failed`: given up, and recorded as such. */
  status: "printed" | "skipped" | "failed";
  bytes?: number;
  pages?: number;
}

/** Where the logo a document was put together with is kept, with its checksum. */
interface LogoRef {
  key: string;
  sha256: string;
  contentType: string;
}

/** What the API kept with a quote's document: the page's content, and where the logo is. */
interface StoredDocumentInput {
  document: QuoteDocumentInput;
  logo: LogoRef | null;
}

/** The same for a contract's document, and for an invoice's. */
interface StoredContractInput {
  document: ContractDocumentInput;
  logo: LogoRef | null;
}
interface StoredInvoiceInput {
  document: InvoiceDocumentInput;
  logo: LogoRef | null;
}

/** A document laid out: the page, the language of its page numbers, and whether it has page numbers at all. */
interface LaidOut {
  html: string;
  locale: Locale;
  /** A deck of full sheets has no foot to number. */
  unnumbered?: boolean;
}
/** The longer side, in pixels, of a picture on a sheet of a deck: about 240 to the inch across the sheet. */
const DECK_PICTURE_SIDE = 2400;

/**
 * How each kind of document is laid out, once the logo is known, and the pictures it shows (each a `data:` URI,
 * or null for one that is not in the store any more, in the order the API named them).
 */
const PAGES: Record<
  DocumentKind,
  (input: unknown, logo: string | null, pictures: (string | null)[]) => LaidOut
> = {
  contract: (input, logo) => {
    const { document } = input as StoredContractInput;
    return {
      html: renderContractHtml({ ...document, letterhead: { ...document.letterhead, logo } }),
      locale: document.locale,
    };
  },
  invoice: (input, logo) => {
    const { document } = input as StoredInvoiceInput;
    return {
      html: renderInvoiceHtml({ ...document, letterhead: { ...document.letterhead, logo } }),
      locale: document.locale,
    };
  },
  // A credit note is laid out as the invoice it takes back is, under its own heading.
  credit_note: (input, logo) => {
    const { document } = input as StoredInvoiceInput;
    return {
      html: renderInvoiceHtml({ ...document, letterhead: { ...document.letterhead, logo } }),
      locale: document.locale,
    };
  },
  change_order: (input, logo) => {
    const { document } = input as { document: ChangeOrderDocumentInput };
    return {
      html: renderChangeOrderHtml({ ...document, letterhead: { ...document.letterhead, logo } }),
      locale: document.locale,
    };
  },
  design_deck: (input, logo, pictures) => {
    const { document } = input as { document: DeckDocumentInput };
    // The drawing as it was received comes first when the deck has one, then a picture for each sheet.
    const [received, ...rest] = document.planPicture ? pictures : [null, ...pictures];
    return {
      html: renderDeckHtml({
        ...document,
        letterhead: { ...document.letterhead, logo },
        planPicture: document.planPicture ? { src: received ?? null } : null,
        pictures: document.pictures.map((picture, i) => ({ ...picture, src: rest[i] ?? null })),
      }),
      locale: document.locale,
      unnumbered: true,
    };
  },
  indicative_deck: (input, logo) => {
    const { document } = input as { document: IndicativeDeckInput };
    return {
      html: renderIndicativeDeckHtml({ ...document, letterhead: { ...document.letterhead, logo } }),
      locale: document.locale,
      unnumbered: true,
    };
  },
  handover_pack: (input, logo) => {
    const { document } = input as { document: HandoverDocumentInput };
    return {
      html: renderHandoverHtml({ ...document, letterhead: { ...document.letterhead, logo } }),
      locale: document.locale,
    };
  },
  purchase_order: (input, logo) => {
    const { document } = input as { document: PurchaseOrderDocumentInput };
    return {
      html: renderPurchaseOrderHtml({ ...document, letterhead: { ...document.letterhead, logo } }),
      locale: document.locale,
    };
  },
  receipt: (input, logo) => {
    const { document } = input as { document: ReceiptDocumentInput };
    return {
      html: renderReceiptHtml({ ...document, letterhead: { ...document.letterhead, logo } }),
      locale: document.locale,
    };
  },
};

/**
 * Prints a page that the API has put together, stores the file and records its checksum, size and page count.
 * While retries remain a failure is left to the queue; the last attempt records it, so that nobody is left
 * watching "preparing" for ever. `what` names the document in the log.
 */
async function printStored(
  deps: Deps,
  o: {
    tenantId: string;
    documentId: string;
    lastAttempt: boolean;
    what: string;
    logo: LogoRef | null;
    /** The pictures the document shows, where each is kept; a document without pictures names none. */
    pictures?: LogoRef[];
    /** The page as HTML, once the logo and the pictures are known (each a `data:` URI, or null). */
    page: (logo: string | null, pictures: (string | null)[]) => LaidOut;
    /** Where the file is kept. */
    key: string;
    finish: (
      tx: TenantTx,
      file: { objectKey: string; sha256: string; bytes: number; pages: number },
    ) => Promise<{ done: boolean; stale: string[] }>;
    fail: (tx: TenantTx, error: string) => Promise<boolean>;
  },
): Promise<QuotePdfResult> {
  try {
    const { storage, pdf } = deps;
    if (!storage || !pdf) throw new Error("The worker has no object store or no printer");
    let logo: string | null = null;
    if (o.logo) {
      const file = await storage.get(o.logo.key);
      const intact = file && createHash("sha256").update(file.body).digest("hex") === o.logo.sha256;
      if (file && intact) {
        logo = `data:${o.logo.contentType};base64,${Buffer.from(file.body).toString("base64")}`;
      } else {
        // The logo was replaced or removed since: the name is set in type instead, as without a logo.
        deps.warn?.({ documentId: o.documentId, key: o.logo.key }, `${o.what}: the logo is not in the store`);
      }
    }
    const pictures: (string | null)[] = [];
    for (const ref of o.pictures ?? []) {
      const file = await storage.get(ref.key);
      const intact = file && createHash("sha256").update(file.body).digest("hex") === ref.sha256;
      if (file && intact) {
        pictures.push(await pdf.picture(file.body, ref.contentType, DECK_PICTURE_SIDE));
      } else {
        // Removed or replaced since the document was asked for: it is printed without that sheet.
        pictures.push(null);
        deps.warn?.({ documentId: o.documentId, key: ref.key }, `${o.what}: a picture is not in the store`);
      }
    }
    const { html, locale, unnumbered } = o.page(logo, pictures);
    const bytes = await pdf.print(html, unnumbered ? {} : { footerHtml: pageFooterHtml(locale) });
    const pages = countPdfPages(bytes);
    if (bytes.length === 0 || pages === 0) throw new Error("The printer returned no pages");
    await storage.put(o.key, bytes, "application/pdf");
    const finished = await deps.db.withTenant(o.tenantId, (tx) =>
      o.finish(tx, {
        objectKey: o.key,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        bytes: bytes.length,
        pages,
      }),
    );
    // Not waiting any more (what it is of was removed meanwhile): the file has no document, so it goes.
    const unused = finished.done ? finished.stale : [o.key];
    await Promise.all(unused.map((stale) => storage.delete(stale).catch(() => undefined)));
    return finished.done ? { status: "printed", bytes: bytes.length, pages } : { status: "skipped" };
  } catch (err) {
    if (!o.lastAttempt) throw err;
    const message = err instanceof Error ? err.message : String(err);
    await deps.db.withTenant(o.tenantId, (tx) => o.fail(tx, message));
    deps.warn?.({ documentId: o.documentId, err: message }, `${o.what}: given up`);
    return { status: "failed" };
  }
}

/**
 * Prints a quote's PDF (PRD M8, ADR-0003, Phase 2 S8). The API has already put together what the document says and
 * kept it with the row, so this only lays it out, prints it, stores the file and records its checksum, size and
 * page count. Documents of the same version and language that were asked for earlier are removed with their files.
 * While retries remain a failure is left to the queue; the last attempt marks the document as failed.
 */
export async function quotePdf(
  deps: Deps,
  data: JobData<"quote-pdf">,
  meta: { lastAttempt: boolean },
): Promise<QuotePdfResult> {
  // A document that is there but not waiting was printed already; one that is not there at all may be on its way.
  // Whether it is there is asked first: each question sees what is committed at that moment, so asking the other
  // way round could find "not waiting" and then, the row having arrived in between, "there", and skip it for good.
  const { waiting } = await onceCommitted(
    () =>
      deps.db.withTenant(data.tenantId, async (tx) => {
        const known = (await getQuoteDocument(tx, data.documentId)) !== null;
        return { known, waiting: known ? await quoteDocumentToPrint(tx, data.documentId) : null };
      }),
    (found) => !found.known,
    { lastAttempt: meta.lastAttempt, what: "The document to print" },
  );
  if (!waiting) return { status: "skipped" };
  const input = waiting.input as unknown as StoredDocumentInput;
  return printStored(deps, {
    tenantId: data.tenantId,
    documentId: waiting.id,
    lastAttempt: meta.lastAttempt,
    what: "quote pdf",
    logo: input.logo,
    page: (logo) => ({
      html: renderQuoteHtml({ ...input.document, letterhead: { ...input.document.letterhead, logo } }),
      locale: input.document.locale,
    }),
    key: quoteDocumentKey(data.tenantId, waiting.quoteId, waiting.id),
    finish: (tx, file) => finishQuoteDocument(tx, { id: waiting.id, ...file }),
    fail: (tx, error) => failQuoteDocument(tx, { id: waiting.id, error }),
  });
}

/** The pictures a stored document names: the drawing as it was received first, when there is one. */
function picturesOf(input: unknown): LogoRef[] {
  const named = input as { planPicture?: LogoRef | null; pictures?: LogoRef[] };
  return [...(named.planPicture ? [named.planPicture] : []), ...(named.pictures ?? [])];
}

/**
 * Prints a document other than a quote (a contract, an invoice) in the same way: what it says was put together
 * by the API and kept with the row; its kind says which page it is laid out as.
 */
export async function documentPdf(
  deps: Deps,
  data: JobData<"document-pdf">,
  meta: { lastAttempt: boolean },
): Promise<QuotePdfResult> {
  // Whether it is there is asked before whether it is waiting, as for a quote's document.
  const { waiting } = await onceCommitted(
    () =>
      deps.db.withTenant(data.tenantId, async (tx) => {
        const known = (await getDocument(tx, data.documentId)) !== null;
        return { known, waiting: known ? await documentToPrint(tx, data.documentId) : null };
      }),
    (found) => !found.known,
    { lastAttempt: meta.lastAttempt, what: "The document to print" },
  );
  if (!waiting) return { status: "skipped" };
  return printStored(deps, {
    tenantId: data.tenantId,
    documentId: waiting.id,
    lastAttempt: meta.lastAttempt,
    what: `${waiting.kind} pdf`,
    logo: (waiting.input as { logo?: LogoRef | null }).logo ?? null,
    pictures: picturesOf(waiting.input),
    page: (logo, pictures) => PAGES[waiting.kind](waiting.input, logo, pictures),
    key: documentKey(data.tenantId, waiting.kind, waiting.entityId, waiting.id),
    finish: (tx, file) => finishDocument(tx, { id: waiting.id, ...file }),
    fail: (tx, error) => failDocument(tx, { id: waiting.id, error }),
  });
}

export interface DesignRenderResult {
  status: "rendered" | "skipped" | "failed";
  seconds?: number;
}

/**
 * Makes a photo-like render (Phase 3 V5, ADR-0013): the scene and the view that were kept with the request go to
 * the painter, and the picture is kept with the design's other pictures, marked as a render. A request is taken
 * once, so a job that runs twice renders once. What goes wrong is written on the request and not tried again: a
 * render takes minutes, and the person can ask again. Only "the request is not there yet" is left to the queue.
 */
export async function designRender(
  deps: Deps,
  data: JobData<"design-render">,
  meta: { lastAttempt: boolean },
): Promise<DesignRenderResult> {
  const { claimed } = await onceCommitted(
    () =>
      deps.db.withTenant(data.tenantId, async (tx) => {
        const known = await designRenderExists(tx, data.renderId);
        return { known, claimed: known ? await claimDesignRender(tx, data.renderId) : null };
      }),
    (found) => !found.known,
    { lastAttempt: meta.lastAttempt, what: "The render to make" },
  );
  if (!claimed) return { status: "skipped" };
  const started = Date.now();
  const seconds = (): number => (Date.now() - started) / 1000;
  const fail = async (error: string): Promise<DesignRenderResult> => {
    await deps.db.withTenant(data.tenantId, async (tx) => {
      // Whoever asked is told that it did not work, once: only if this is what ended the render.
      if (await finishDesignRender(tx, { id: claimed.id, seconds: seconds(), error }))
        await notifyRenderDone(tx, { renderId: claimed.id, failed: true });
    });
    return { status: "failed", seconds: seconds() };
  };
  const { storage, render } = deps;
  if (!storage || !render) return fail("render_off");
  let png: Uint8Array;
  try {
    const made = await render.render({
      scene: claimed.scene,
      camera: claimed.camera as Parameters<RenderProvider["render"]>[0]["camera"],
      ...RENDER_QUALITIES[claimed.quality],
    });
    png = made.png;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    deps.warn?.({ renderId: claimed.id, err: message }, "design render: the painter gave up");
    return fail(err instanceof RenderError && err.code === "timeout" ? "render_timeout" : "render_failed");
  }
  const pictureId = randomUUID();
  const key = attachmentKey(data.tenantId, "design_picture", claimed.designId, pictureId, "image/png");
  // The file first, then the rows that point at it: a row never points at nothing.
  await storage.put(key, png, "image/png");
  const problem = await deps.db.withTenant(data.tenantId, async (tx) => {
    const file = await addAttachment(tx, {
      id: pictureId,
      tenantId: data.tenantId,
      userId: claimed.createdBy,
      kind: "design_picture",
      entityId: claimed.designId,
      fileName: safeFileName(`${claimed.title} render`, "image/png"),
      contentType: "image/png",
      bytes: png.length,
      sha256: createHash("sha256").update(png).digest("hex"),
      objectKey: key,
      max: DESIGN_PICTURES_MAX,
    });
    if (!file) return "too_many_pictures";
    const added = await addDesignPicture(tx, {
      id: pictureId,
      tenantId: data.tenantId,
      userId: claimed.createdBy,
      designId: claimed.designId,
      title: claimed.title,
      source: "render",
    });
    if (!added) {
      // The design went to review, or was removed, while the picture was being made: its pictures do not change.
      await deleteAttachment(tx, { kind: "design_picture", entityId: claimed.designId, id: pictureId });
      return "design_moved_on";
    }
    await finishDesignRender(tx, { id: claimed.id, seconds: seconds(), pictureId });
    // A render takes minutes: whoever asked has likely left the page, and is told that the picture is there.
    await notifyRenderDone(tx, { renderId: claimed.id, failed: false });
    return null;
  });
  if (problem) {
    await storage.delete(key).catch(() => undefined);
    return fail(problem);
  }
  return { status: "rendered", seconds: seconds() };
}
