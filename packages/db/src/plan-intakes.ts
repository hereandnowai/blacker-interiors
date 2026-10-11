import {
  DEFAULT_INTAKE,
  intakeSettingsSchema,
  type IntakeRoomSource,
  type IntakeSettings,
} from "@designos/config";
import { assertUuid, type TenantTx } from "./client.js";

/**
 * A visitor's go at "upload a plan, get an indicative deck" (Phase 3 S14), and the workspace's settings for it.
 * Row-level security scopes every query to the tenant; the visitor's secret is only ever compared as a hash.
 */
export const INTAKE_KEY = "intake";

/** A stored value that no longer passes validation is ignored in favour of "off". */
export async function intakeSettings(tx: TenantTx): Promise<IntakeSettings> {
  const row = await tx.tenant_settings.findFirst({ where: { key: INTAKE_KEY }, select: { value: true } });
  const parsed = intakeSettingsSchema.safeParse(row?.value);
  return parsed.success ? parsed.data : DEFAULT_INTAKE;
}

export async function saveIntakeSettings(
  tx: TenantTx,
  o: { tenantId: string; settings: IntakeSettings; userId: string | null },
): Promise<void> {
  assertUuid(o.tenantId);
  const value = intakeSettingsSchema.parse(o.settings);
  await tx.tenant_settings.upsert({
    where: { tenant_id_key: { tenant_id: o.tenantId, key: INTAKE_KEY } },
    update: { value },
    create: { tenant_id: o.tenantId, key: INTAKE_KEY, value, created_by: o.userId },
    select: { id: true },
  });
}

export interface IntakeRoomRow {
  name: string;
  type: string;
  width: string;
  length: string;
}

export interface PlanIntakeRow {
  id: string;
  locale: string;
  consent: "granted" | "declined";
  actorCountry: string | null;
  readingId: string | null;
  rooms: IntakeRoomRow[] | null;
  roomsFrom: IntakeRoomSource | null;
  style: string | null;
  budgetTier: string | null;
  budget: unknown;
  leadId: string | null;
  documentId: string | null;
  finishedAt: Date | null;
  createdAt: Date;
}

interface Raw {
  id: string;
  locale: string;
  consent: "granted" | "declined";
  actor_country: string | null;
  reading_id: string | null;
  rooms: IntakeRoomRow[] | null;
  rooms_from: IntakeRoomSource | null;
  style: string | null;
  budget_tier: string | null;
  budget: unknown;
  lead_id: string | null;
  document_id: string | null;
  finished_at: Date | null;
  created_at: Date;
}
const toRow = (r: Raw): PlanIntakeRow => ({
  id: r.id,
  locale: r.locale,
  consent: r.consent,
  actorCountry: r.actor_country,
  readingId: r.reading_id,
  rooms: r.rooms,
  roomsFrom: r.rooms_from,
  style: r.style,
  budgetTier: r.budget_tier,
  budget: r.budget ?? null,
  leadId: r.lead_id,
  documentId: r.document_id,
  finishedAt: r.finished_at,
  createdAt: r.created_at,
});

/** Starts a visit. `tokenHash` is the SHA-256 of the secret the visitor was handed; the secret is kept nowhere. */
export async function createPlanIntake(
  tx: TenantTx,
  o: {
    tenantId: string;
    tokenHash: string;
    locale: string;
    consent: "granted" | "declined";
    actorCountry: string | null;
  },
): Promise<PlanIntakeRow> {
  assertUuid(o.tenantId);
  const rows = await tx.$queryRaw<Raw[]>`
    INSERT INTO app.plan_intakes (tenant_id, token_hash, locale, consent, actor_country)
    VALUES (${o.tenantId}::uuid, ${o.tokenHash}, ${o.locale}, ${o.consent}, ${o.actorCountry})
    RETURNING *`;
  const row = rows[0];
  if (!row) throw new Error("The visit was not recorded");
  return toRow(row);
}

/** The visit with this id, if the secret shown is its own. One question, so that a wrong secret looks like no visit. */
export async function findPlanIntake(
  tx: TenantTx,
  o: { id: string; tokenHash: string },
): Promise<PlanIntakeRow | null> {
  assertUuid(o.id, "visit id");
  const rows = await tx.$queryRaw<Raw[]>`
    SELECT * FROM app.plan_intakes WHERE id = ${o.id}::uuid AND token_hash = ${o.tokenHash}`;
  return rows[0] ? toRow(rows[0]) : null;
}

/** Which reading the visit's plan has now. False once the visit is finished. */
export async function setIntakeReading(
  tx: TenantTx,
  o: { id: string; readingId: string | null },
): Promise<boolean> {
  assertUuid(o.id, "visit id");
  if (o.readingId) assertUuid(o.readingId, "reading id");
  const changed = await tx.$executeRaw`
    UPDATE app.plan_intakes SET reading_id = ${o.readingId}::uuid
     WHERE id = ${o.id}::uuid AND finished_at IS NULL`;
  return changed > 0;
}

/** The rooms as the visitor confirmed or typed them. False once the visit is finished. */
export async function setIntakeRooms(
  tx: TenantTx,
  o: { id: string; rooms: readonly IntakeRoomRow[]; from: IntakeRoomSource },
): Promise<boolean> {
  assertUuid(o.id, "visit id");
  const changed = await tx.$executeRaw`
    UPDATE app.plan_intakes SET rooms = ${JSON.stringify(o.rooms)}::jsonb, rooms_from = ${o.from}
     WHERE id = ${o.id}::uuid AND finished_at IS NULL`;
  return changed > 0;
}

/** What came of the visit: the lead, the deck and the range as it was shown. Once only. */
export async function finishPlanIntake(
  tx: TenantTx,
  o: { id: string; style: string; budgetTier: string; budget: unknown; leadId: string; documentId: string },
): Promise<boolean> {
  assertUuid(o.id, "visit id");
  assertUuid(o.leadId, "lead id");
  assertUuid(o.documentId, "document id");
  const changed = await tx.$executeRaw`
    UPDATE app.plan_intakes
       SET style = ${o.style}, budget_tier = ${o.budgetTier}, budget = ${JSON.stringify(o.budget)}::jsonb,
           lead_id = ${o.leadId}::uuid, document_id = ${o.documentId}::uuid, finished_at = now()
     WHERE id = ${o.id}::uuid AND finished_at IS NULL AND rooms IS NOT NULL`;
  return changed > 0;
}

/** What a visitor sent on the plan page that ended as this lead, if the lead came from there. */
export async function findPlanIntakeOfLead(tx: TenantTx, leadId: string): Promise<PlanIntakeRow | null> {
  assertUuid(leadId, "lead id");
  const rows = await tx.$queryRaw<Raw[]>`
    SELECT * FROM app.plan_intakes
     WHERE lead_id = ${leadId}::uuid AND finished_at IS NOT NULL
     ORDER BY finished_at DESC, id LIMIT 1`;
  return rows[0] ? toRow(rows[0]) : null;
}

/** A visit that was never finished and is past picking up, with every file of its plan. */
export interface AbandonedIntake {
  id: string;
  readingId: string | null;
  keys: string[];
}

/**
 * Visits that were not finished and are older than `days`, oldest first: nobody can come back to them. With each,
 * the files of the plan that was sent (as sent, as worked on, covered), so that they can be removed from the store.
 */
export async function findAbandonedIntakes(
  tx: TenantTx,
  o: { days: number; limit: number },
): Promise<AbandonedIntake[]> {
  const rows = await tx.$queryRaw<
    {
      id: string;
      reading_id: string | null;
      source_key: string | null;
      prepared_key: string | null;
      covered_key: string | null;
    }[]
  >`
    SELECT i.id, i.reading_id, r.source_key, r.prepared_key, r.covered_key
      FROM app.plan_intakes i
      LEFT JOIN app.plan_readings r ON r.id = i.reading_id
     WHERE i.finished_at IS NULL AND i.created_at < now() - make_interval(days => ${Math.trunc(o.days)}::int)
     ORDER BY i.created_at, i.id
     LIMIT ${Math.trunc(o.limit)}::int`;
  return rows.map((r) => ({
    id: r.id,
    readingId: r.reading_id,
    keys: [r.source_key, r.prepared_key, r.covered_key].filter((key): key is string => key !== null),
  }));
}

/**
 * Removes abandoned visits and the readings of their plans, after their files are gone from the store. Only what
 * is still unfinished and still that old goes: a visit that was finished in the meantime stays. Returns how many.
 */
export async function deleteAbandonedIntakes(
  tx: TenantTx,
  o: { ids: readonly string[]; days: number },
): Promise<number> {
  for (const id of o.ids) assertUuid(id, "visit id");
  if (o.ids.length === 0) return 0;
  const gone = await tx.$queryRaw<{ reading_id: string | null }[]>`
    DELETE FROM app.plan_intakes
     WHERE id = ANY(${[...o.ids]}::uuid[]) AND finished_at IS NULL
       AND created_at < now() - make_interval(days => ${Math.trunc(o.days)}::int)
    RETURNING reading_id`;
  const readings = gone.map((r) => r.reading_id).filter((id): id is string => id !== null);
  if (readings.length > 0)
    await tx.$executeRaw`DELETE FROM app.plan_readings WHERE id = ANY(${readings}::uuid[]) AND floor_plan_id IS NULL`;
  return gone.length;
}
