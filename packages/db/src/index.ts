export {
  createDb,
  assertUuid,
  type Db,
  type DbOptions,
  type ResolvedTenant,
  type TenantTx,
} from "./client.js";
export { exactTime, isExactTime, pageAfter, type PageAfter } from "./paging.js";
export { findAuditEvents, type AuditEventRow } from "./audit.js";
export { migrate } from "./migrate.js";
export { syncSystemRoles } from "./sync-roles.js";
export { seed, SEED_TENANTS } from "./seed.js";
export { createMagicLinkStore, type MagicLinkRow } from "./magic-link-store.js";
export { findLeads, toPrefixQuery, type LeadFilter, type LeadRow } from "./leads.js";
export {
  findActivities,
  openFollowUps,
  type ActivityRow,
  type FollowUpBucket,
  type FollowUpRow,
  type Reach,
} from "./activities.js";
export {
  getPipeline,
  leadStageHistory,
  moveLead,
  type LostReason,
  type MoveResult,
  type Stage,
  type StageEvent,
} from "./pipeline.js";
export {
  awaitingFirstResponse,
  crmSettings,
  firstResponseDue,
  raiseReminders,
  saveCrmSettings,
  FIRST_RESPONSE_KEY,
  WORKING_CALENDAR_KEY,
  type AwaitingResponse,
  type CrmSettings,
  type RemindersRaised,
} from "./sla.js";
export { consumeQuota, type QuotaResult } from "./quota.js";
export { findDuplicateLeads, mergeLeads, type DuplicateLead, type MergeResult } from "./duplicates.js";
export {
  assignLead,
  assignmentSettings,
  leadTakers,
  saveAssignment,
  ASSIGNMENT_KEY,
  type LeadTaker,
} from "./assignment.js";
export { saveScoring, scoringSettings, SCORING_KEY } from "./scoring.js";
export {
  leadsBySource,
  saveSourceCosts,
  sourceCosts,
  SOURCE_COSTS_KEY,
  type SourceCount,
} from "./sources.js";
export { captchaKey, captureSettings, saveCaptureSettings, CAPTURE_KEY } from "./capture.js";
export {
  createLeadImport,
  leadImportRows,
  listLeadImports,
  queueLeadImport,
  runLeadImport,
  type ImportedLead,
  type LeadImportRow,
  type LeadImportRun,
  type LeadImportStatus,
  type LeadImportSummary,
} from "./lead-imports.js";
export {
  clientContacts,
  clientProperties,
  findClients,
  setPrimaryContact,
  type ClientFilter,
  type ClientRow,
  type ContactRow,
  type PropertyRow,
} from "./clients.js";
export {
  findProjects,
  isProjectMember,
  projectMembers,
  setProjectAreas,
  type ProjectFilter,
  type ProjectMember,
  type ProjectRow,
} from "./projects.js";
export { convertLead, type ConversionResult } from "./conversion.js";
export {
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  notifyLeadAssigned,
  notifyQuotaWarning,
  unreadNotifications,
  type NotificationRow,
} from "./notifications.js";
