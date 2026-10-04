/**
 * Consent purposes and the current text version of each (CLAUDE.md privacy rules, PRD 4.3 and 7.5).
 * A decision is only valid for the version it was recorded against: publishing new text means bumping the version,
 * which makes every earlier "granted" stale and asks users again.
 */
export const CONSENT_PURPOSES = ["privacy_notice", "marketing_email", "ai_free_tier_data_use"] as const;
export type ConsentPurpose = (typeof CONSENT_PURPOSES)[number];

export const CONSENT_DECISIONS = ["granted", "declined", "withdrawn"] as const;
export type ConsentDecision = (typeof CONSENT_DECISIONS)[number];

export const CONSENT_TEXT_VERSIONS: Record<ConsentPurpose, string> = {
  privacy_notice: "2026-10-draft1",
  marketing_email: "2026-10-draft1",
  ai_free_tier_data_use: "2026-10-draft1",
};

export const isConsentPurpose = (v: unknown): v is ConsentPurpose =>
  typeof v === "string" && (CONSENT_PURPOSES as readonly string[]).includes(v);

/** True when the latest decision for this purpose is a grant of the current text version. */
export function isConsentCurrent(
  purpose: ConsentPurpose,
  latest: { decision: string; textVersion: string } | undefined,
): boolean {
  return latest?.decision === "granted" && latest.textVersion === CONSENT_TEXT_VERSIONS[purpose];
}
