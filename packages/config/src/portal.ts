import { z } from "zod";
import type { QuoteStatus } from "./quotes.js";

/**
 * The client portal (PRD M6; Phase 3 S9; ADR-0002). A client signs in with a link that is good once. How long
 * the link is good depends on who made it: one the client asked for by e-mail is used at once, one that staff
 * send (by WhatsApp, usually) is opened when the client next looks at their phone.
 */
export const PORTAL_LINK_PURPOSE = "portal_login";
export const PORTAL_LINK_MINUTES_REQUESTED = 15;
export const PORTAL_LINK_HOURS_INVITED = 72;
/** How long a client stays signed in on a device. */
export const PORTAL_SESSION_DAYS = 30;

/** Whom a link signs in: a client of the workspace. */
export const portalSubject = (clientId: string): string => `client:${clientId}`;
const SUBJECT = /^client:([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/;
/** The client a link's subject names, or null when it names something else. */
export const clientOfSubject = (subject: string): string | null => SUBJECT.exec(subject)?.[1] ?? null;

/** What the sign-in page sends: the secret from the link. */
export const portalSignInSchema = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).strict();
export type PortalSignInInput = z.infer<typeof portalSignInSchema>;

/**
 * The states in which a quote's version is the client's to see: it went out to them. A draft, one waiting for
 * approval inside the firm, and one that a later version replaced are not shown.
 */
export const PORTAL_QUOTE_STATUSES: readonly QuoteStatus[] = ["issued", "accepted", "declined", "expired"];

/** A client's answer to a design that was shown to them. Asking for changes says what should change. */
export const DESIGN_CLIENT_DECISIONS = ["approved", "changes_requested"] as const;
export const designClientDecisionSchema = z
  .object({
    decision: z.enum(DESIGN_CLIENT_DECISIONS),
    note: z.preprocess(
      (v) => (typeof v === "string" && v.trim() === "" ? null : v),
      z.string().trim().min(1).max(1000).nullable().default(null),
    ),
  })
  .strict()
  .refine((v) => v.decision === "approved" || v.note !== null, {
    message: "Say what should change",
    path: ["note"],
  });
export type DesignClientDecisionInput = z.infer<typeof designClientDecisionSchema>;
