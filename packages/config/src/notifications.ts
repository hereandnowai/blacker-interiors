/**
 * Notifications (PRD M15, Phase 1 S9). Pure data shared by the database module, the API, the worker and the web app.
 * The list must match the CHECK constraint of `app.notifications.kind` (a test compares them).
 */
export const NOTIFICATION_KINDS = [
  /** A follow-up given to this person is due soon, or already late. */
  "follow_up_due",
  /** A new lead was not answered within the workspace's first-response time. */
  "first_response_overdue",
  /** A lead was given to this person by someone else, or by the assignment rules. */
  "lead_assigned",
  /** A free-tier allowance of the workspace has reached 80% for its period. */
  "quota_warning",
  /** A quote with a discount above its author's limit waits for this person's approval. */
  "quote_approval_requested",
  /** A quote this person sent for approval was approved, or sent back to draft. */
  "quote_decided",
  /** An invoice is about to fall due, falls due today, or has been due for another week (to those who bill). */
  "invoice_due",
  /** A production order was dispatched, and a line of its contract's payment schedule is now to be invoiced. */
  "dispatch_payment_due",
  /** A task of a project's schedule was finished, and the payment line it names is now to be invoiced. */
  "milestone_payment_due",
  /** A photo-like render this person asked for is ready, or could not be made. */
  "render_done",
  /** A client answered a design that was shown to them: they approved it, or asked for changes. */
  "design_answered",
] as const;

export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

/** Who is told about an overdue first response when the lead has no owner, and about allowances running low. */
export const NOTIFICATION_FALLBACK_PERMISSION = {
  first_response_overdue: "leads.assign",
  quota_warning: "tenant.settings.update",
} as const;
