import { DEFAULT_SCORING, scoringSchema, type ScoringSettings } from "@designos/config";
import { assertUuid, Prisma, type TenantTx } from "./client.js";

/**
 * Rule-based lead score (PRD M1, P1-Q2). The weights are a tenant setting; the score itself is worked out in SQL every
 * time leads are read, so it is never stale and lists can be sorted by it. Nothing about a lead's score is stored.
 */
export const SCORING_KEY = "crm.scoring";

/** A stored value that no longer passes validation is ignored in favour of the default weights. */
export async function scoringSettings(tx: TenantTx): Promise<ScoringSettings> {
  const row = await tx.tenant_settings.findFirst({ where: { key: SCORING_KEY }, select: { value: true } });
  const parsed = scoringSchema.safeParse(row?.value);
  return parsed.success ? parsed.data : DEFAULT_SCORING;
}

export async function saveScoring(
  tx: TenantTx,
  o: { tenantId: string; settings: ScoringSettings; userId: string | null },
): Promise<void> {
  assertUuid(o.tenantId);
  const parsed = scoringSchema.parse(o.settings);
  const value = { ...parsed, budgetBands: [...parsed.budgetBands].sort((a, b) => a.fromMinor - b.fromMinor) };
  await tx.tenant_settings.upsert({
    where: { tenant_id_key: { tenant_id: o.tenantId, key: SCORING_KEY } },
    update: { value },
    create: { tenant_id: o.tenantId, key: SCORING_KEY, value, created_by: o.userId },
    select: { id: true },
  });
}

/**
 * The score of the lead aliased `l`, as an SQL expression: points of the highest budget band reached, plus the points
 * of its source, plus points for a first response given in time and for a site visit that took place; at most 100.
 */
export function scoreSql(settings: ScoringSettings): Prisma.Sql {
  const bands = JSON.stringify(settings.budgetBands);
  const sources = JSON.stringify(settings.sources);
  return Prisma.sql`LEAST(100,
      coalesce((SELECT (b->>'points')::int
                  FROM jsonb_array_elements(${bands}::jsonb) b
                 WHERE coalesce(l.budget_max_minor, l.budget_min_minor) >= (b->>'fromMinor')::bigint
                 ORDER BY (b->>'fromMinor')::bigint DESC LIMIT 1), 0)
      + coalesce((${sources}::jsonb ->> l.source)::int, 0)
      + CASE WHEN l.first_response_at <= l.first_response_due_at THEN ${settings.respondedInTime}::int ELSE 0 END
      + CASE WHEN EXISTS (SELECT 1 FROM app.activities v
                           WHERE v.tenant_id = l.tenant_id AND v.lead_id = l.id
                             AND v.kind = 'site_visit' AND v.done_at IS NOT NULL)
             THEN ${settings.siteVisitDone}::int ELSE 0 END)::int`;
}
