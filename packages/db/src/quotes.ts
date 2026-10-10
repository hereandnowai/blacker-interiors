import type { MeasureKey, QuoteDiscount, QuoteLineKind, QuoteRounding, QuoteStatus } from "@designos/config";
import { assertUuid, Prisma, type TenantTx } from "./client.js";

/**
 * Quotes (PRD M8, Phase 2 S5). A quote belongs to a project; what it says lives in its versions. This module only
 * stores and reads: every figure is worked out by `packages/calc` in the API, which hands the totals in to be kept
 * on the version. Measurements are millimetres as text (`numeric(14,3)`), rates and amounts whole minor units.
 * Row-level security scopes every query to the tenant; which projects a user may see is the caller's rule.
 */
export const QUOTE_COUNTER_KEY = "quotes.counter";

export interface StoredLine {
  serial: number | null;
  description: string;
  kind: QuoteLineKind;
  widthMm: string | null;
  heightMm: string | null;
  depthMm: string | null;
  measure: MeasureKey | null;
  /** A count, or a quantity stated in place of the measured one; text with up to three decimals. */
  quantity: string | null;
  unit: string | null;
  rateMinor: number | null;
  amountMinor: number | null;
  formula: string | null;
  discount: QuoteDiscount | null;
  taxCode: string | null;
  catalogItemId: string | null;
  /** What one unit cost the firm when the line was priced; kept for margin checks. */
  costMinor: number | null;
  /** The key the line keeps across saves and versions; a new one is made when it is left out. */
  lineage?: string | null;
}

export interface StoredSection {
  serial: number | null;
  title: string;
  discount: QuoteDiscount | null;
  lineage?: string | null;
  lines: StoredLine[];
}

export interface QuoteHeader {
  issueDate: string | null;
  validUntil: string | null;
  rounding: QuoteRounding;
  /** The tax context the figures were worked out with (a `TaxContext` of `packages/calc`). */
  tax: Record<string, unknown>;
  discount: QuoteDiscount | null;
  schedule: { label: string; percent: string }[];
  terms: { heading: string; items: string[] }[];
  materials: { label: string; value: string }[];
  reference: string | null;
  planReference: string | null;
  notes: string | null;
}

export interface QuoteVersionRow extends QuoteHeader {
  id: string;
  quoteId: string;
  versionNo: number;
  status: QuoteStatus;
  currency: string;
  lengthUnit: string;
  areaUnit: string;
  quantityPrecision: number;
  totalMinor: number;
  payableMinor: number;
  warningCount: number;
  updatedAt: Date;
  /** Who moved the version along, and when (Phase 2 S7). */
  submittedBy: string | null;
  submittedAt: Date | null;
  decidedBy: string | null;
  decidedAt: Date | null;
  decisionNote: string | null;
  issuedBy: string | null;
  issuedAt: Date | null;
  closedBy: string | null;
  closedAt: Date | null;
  closeNote: string | null;
  sections: (Omit<StoredSection, "lines" | "lineage"> & {
    id: string;
    lineage: string;
    lines: (Omit<StoredLine, "lineage"> & { id: string; lineage: string })[];
  })[];
}

export interface QuoteRow {
  id: string;
  number: string;
  title: string | null;
  projectId: string;
  createdAt: Date;
  /** The newest version, in short. */
  latest: {
    id: string;
    versionNo: number;
    status: QuoteStatus;
    currency: string;
    totalMinor: number;
    payableMinor: number;
    warningCount: number;
    issueDate: string | null;
    validUntil: string | null;
    updatedAt: Date;
  };
}

/** Quotes with their newest version, newest quote first. */
export async function findQuotes(
  tx: TenantTx,
  filter: { id?: string; projectId?: string } = {},
): Promise<QuoteRow[]> {
  const where: Prisma.Sql[] = [Prisma.sql`true`];
  if (filter.id) {
    assertUuid(filter.id, "quote id");
    where.push(Prisma.sql`q.id = ${filter.id}::uuid`);
  }
  if (filter.projectId) {
    assertUuid(filter.projectId, "project id");
    where.push(Prisma.sql`q.project_id = ${filter.projectId}::uuid`);
  }
  const rows = await tx.$queryRaw<
    {
      id: string;
      number: string;
      title: string | null;
      project_id: string;
      created_at: Date;
      version_id: string;
      version_no: number;
      status: string;
      currency: string;
      total_minor: bigint;
      payable_minor: bigint;
      warning_count: number;
      issue_date: string | null;
      valid_until: string | null;
      updated_at: Date;
    }[]
  >`
    SELECT q.id, q.number, q.title, q.project_id, q.created_at,
           v.id AS version_id, v.version_no, v.status, v.currency, v.total_minor, v.payable_minor, v.warning_count,
           v.issue_date::text AS issue_date, v.valid_until::text AS valid_until, v.updated_at
      FROM app.quotes q
      JOIN LATERAL (SELECT * FROM app.quote_versions x
                     WHERE x.tenant_id = q.tenant_id AND x.quote_id = q.id
                     ORDER BY x.version_no DESC LIMIT 1) v ON true
     WHERE ${Prisma.join(where, " AND ")}
     ORDER BY q.created_at DESC, q.id DESC
     LIMIT 200`;
  return rows.map((r) => ({
    id: r.id,
    number: r.number,
    title: r.title,
    projectId: r.project_id,
    createdAt: r.created_at,
    latest: {
      id: r.version_id,
      versionNo: r.version_no,
      status: r.status as QuoteStatus,
      currency: r.currency.trim(),
      totalMinor: Number(r.total_minor),
      payableMinor: Number(r.payable_minor),
      warningCount: r.warning_count,
      issueDate: r.issue_date,
      validUntil: r.valid_until,
      updatedAt: r.updated_at,
    },
  }));
}

const discountOf = (kind: string | null, value: string | null): QuoteDiscount | null =>
  kind && value !== null ? { kind: kind as QuoteDiscount["kind"], value } : null;

/** One version of a quote with its sections and lines in page order; the newest unless a number is given. */
export async function getQuoteVersion(
  tx: TenantTx,
  o: { quoteId: string; versionNo?: number },
): Promise<QuoteVersionRow | null> {
  assertUuid(o.quoteId, "quote id");
  const byNumber =
    o.versionNo === undefined ? Prisma.sql`true` : Prisma.sql`v.version_no = ${o.versionNo}::int`;
  const versions = await tx.$queryRaw<
    {
      id: string;
      quote_id: string;
      version_no: number;
      status: string;
      issue_date: string | null;
      valid_until: string | null;
      currency: string;
      length_unit: string;
      area_unit: string;
      quantity_precision: number;
      rounding: string;
      tax: Record<string, unknown>;
      discount_kind: string | null;
      discount_value: string | null;
      schedule: QuoteHeader["schedule"];
      terms: QuoteHeader["terms"];
      materials: QuoteHeader["materials"];
      reference: string | null;
      plan_reference: string | null;
      notes: string | null;
      total_minor: bigint;
      payable_minor: bigint;
      warning_count: number;
      updated_at: Date;
      submitted_by: string | null;
      submitted_at: Date | null;
      decided_by: string | null;
      decided_at: Date | null;
      decision_note: string | null;
      issued_by: string | null;
      issued_at: Date | null;
      closed_by: string | null;
      closed_at: Date | null;
      close_note: string | null;
    }[]
  >`
    SELECT v.id, v.quote_id, v.version_no, v.status, v.issue_date::text AS issue_date,
           v.valid_until::text AS valid_until, v.currency, v.length_unit, v.area_unit, v.quantity_precision,
           v.rounding, v.tax, v.discount_kind, trim_scale(v.discount_value)::text AS discount_value, v.schedule,
           v.terms, v.materials, v.reference, v.plan_reference, v.notes, v.total_minor, v.payable_minor,
           v.warning_count, v.updated_at, v.submitted_by, v.submitted_at, v.decided_by, v.decided_at,
           v.decision_note, v.issued_by, v.issued_at, v.closed_by, v.closed_at, v.close_note
      FROM app.quote_versions v
     WHERE v.quote_id = ${o.quoteId}::uuid AND ${byNumber}
     ORDER BY v.version_no DESC
     LIMIT 1`;
  const v = versions[0];
  if (!v) return null;
  const sections = await tx.$queryRaw<
    {
      id: string;
      serial: number | null;
      title: string;
      discount_kind: string | null;
      discount_value: string | null;
      lineage: string;
    }[]
  >`
    SELECT s.id, s.serial, s.title, s.discount_kind, trim_scale(s.discount_value)::text AS discount_value,
           s.lineage
      FROM app.quote_sections s
     WHERE s.version_id = ${v.id}::uuid
     ORDER BY s.position`;
  const lines = await tx.$queryRaw<
    {
      id: string;
      section_id: string;
      serial: number | null;
      description: string;
      kind: string;
      width_mm: string | null;
      height_mm: string | null;
      depth_mm: string | null;
      measure: string | null;
      quantity: string | null;
      unit: string | null;
      rate_minor: bigint | null;
      amount_minor: bigint | null;
      formula: string | null;
      discount_kind: string | null;
      discount_value: string | null;
      tax_code: string | null;
      catalog_item_id: string | null;
      cost_minor: bigint | null;
      lineage: string;
    }[]
  >`
    SELECT l.id, l.section_id, l.serial, l.description, l.kind, l.width_mm::text AS width_mm,
           l.height_mm::text AS height_mm, l.depth_mm::text AS depth_mm, l.measure,
           trim_scale(l.quantity)::text AS quantity, l.unit, l.rate_minor, l.amount_minor, l.formula,
           l.discount_kind, trim_scale(l.discount_value)::text AS discount_value, l.tax_code, l.catalog_item_id,
           l.cost_minor, l.lineage
      FROM app.quote_lines l
      JOIN app.quote_sections s ON s.tenant_id = l.tenant_id AND s.id = l.section_id
     WHERE s.version_id = ${v.id}::uuid
     ORDER BY s.position, l.position`;
  const minor = (value: bigint | null): number | null => (value === null ? null : Number(value));
  return {
    id: v.id,
    quoteId: v.quote_id,
    versionNo: v.version_no,
    status: v.status as QuoteStatus,
    issueDate: v.issue_date,
    validUntil: v.valid_until,
    currency: v.currency.trim(),
    lengthUnit: v.length_unit,
    areaUnit: v.area_unit,
    quantityPrecision: v.quantity_precision,
    rounding: v.rounding as QuoteRounding,
    tax: v.tax,
    discount: discountOf(v.discount_kind, v.discount_value),
    schedule: v.schedule,
    terms: v.terms,
    materials: v.materials,
    reference: v.reference,
    planReference: v.plan_reference,
    notes: v.notes,
    totalMinor: Number(v.total_minor),
    payableMinor: Number(v.payable_minor),
    warningCount: v.warning_count,
    updatedAt: v.updated_at,
    submittedBy: v.submitted_by,
    submittedAt: v.submitted_at,
    decidedBy: v.decided_by,
    decidedAt: v.decided_at,
    decisionNote: v.decision_note,
    issuedBy: v.issued_by,
    issuedAt: v.issued_at,
    closedBy: v.closed_by,
    closedAt: v.closed_at,
    closeNote: v.close_note,
    sections: sections.map((s) => ({
      id: s.id,
      lineage: s.lineage,
      serial: s.serial,
      title: s.title,
      discount: discountOf(s.discount_kind, s.discount_value),
      lines: lines
        .filter((l) => l.section_id === s.id)
        .map((l) => ({
          id: l.id,
          serial: l.serial,
          description: l.description,
          kind: l.kind as QuoteLineKind,
          widthMm: l.width_mm,
          heightMm: l.height_mm,
          depthMm: l.depth_mm,
          measure: l.measure as MeasureKey | null,
          quantity: l.quantity,
          unit: l.unit,
          rateMinor: minor(l.rate_minor),
          amountMinor: minor(l.amount_minor),
          formula: l.formula,
          discount: discountOf(l.discount_kind, l.discount_value),
          taxCode: l.tax_code,
          catalogItemId: l.catalog_item_id,
          costMinor: minor(l.cost_minor),
          lineage: l.lineage,
        })),
    })),
  };
}

/**
 * The next quote number of a year for the workspace. The counter row is locked while it is read and advanced, so two
 * quotes started at the same moment never get the same number; a number is used up even if the quote is abandoned.
 */
export async function nextQuoteSequence(tx: TenantTx, tenantId: string, year: number): Promise<number> {
  assertUuid(tenantId);
  if (!Number.isInteger(year) || year < 2000 || year > 9999) throw new Error("nextQuoteSequence: not a year");
  await tx.$executeRaw`
    INSERT INTO app.tenant_settings(tenant_id, key, value)
    VALUES (${tenantId}::uuid, ${QUOTE_COUNTER_KEY}, '{}'::jsonb)
    ON CONFLICT (tenant_id, key) DO NOTHING`;
  const rows = await tx.$queryRaw<{ last: number | null }[]>`
    SELECT (value ->> ${String(year)})::int AS last
      FROM app.tenant_settings WHERE key = ${QUOTE_COUNTER_KEY} FOR UPDATE`;
  const next = (rows[0]?.last ?? 0) + 1;
  await tx.$executeRaw`
    UPDATE app.tenant_settings
       SET value = jsonb_set(value, ARRAY[${String(year)}], to_jsonb(${next}::int))
     WHERE key = ${QUOTE_COUNTER_KEY}`;
  return next;
}

/** Starts a quote on a project with an empty first version in draft. */
export async function createQuote(
  tx: TenantTx,
  o: {
    tenantId: string;
    userId: string | null;
    projectId: string;
    number: string;
    title: string | null;
    currency: string;
    lengthUnit: string;
    areaUnit: string;
    header: QuoteHeader;
  },
): Promise<{ quoteId: string; versionId: string }> {
  assertUuid(o.tenantId);
  assertUuid(o.projectId, "project id");
  const quote = await tx.quotes.create({
    data: {
      tenant_id: o.tenantId,
      project_id: o.projectId,
      number: o.number,
      title: o.title,
      created_by: o.userId,
    },
    select: { id: true },
  });
  const rows = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO app.quote_versions(tenant_id, quote_id, version_no, currency, length_unit, area_unit, created_by)
    VALUES (${o.tenantId}::uuid, ${quote.id}::uuid, 1, ${o.currency}, ${o.lengthUnit}, ${o.areaUnit},
            ${o.userId}::uuid)
    RETURNING id`;
  const versionId = rows[0]?.id ?? "";
  await saveQuoteVersion(tx, {
    tenantId: o.tenantId,
    userId: o.userId,
    versionId,
    title: o.title,
    header: o.header,
    sections: [],
    totals: { totalMinor: 0, payableMinor: 0, warningCount: 0 },
  });
  return { quoteId: quote.id, versionId };
}

/**
 * Replaces what a version says: its header, and its sections and lines as a whole (a quote is saved as a document,
 * not line by line). The caller has checked that the version may still be changed and has worked the totals out.
 * Returns false when the version is not there.
 */
export async function saveQuoteVersion(
  tx: TenantTx,
  o: {
    tenantId: string;
    userId: string | null;
    versionId: string;
    /** The quote's title; left alone when undefined. */
    title?: string | null | undefined;
    header: QuoteHeader;
    sections: StoredSection[];
    totals: { totalMinor: number; payableMinor: number; warningCount: number };
  },
): Promise<boolean> {
  assertUuid(o.tenantId);
  assertUuid(o.versionId, "version id");
  const h = o.header;
  const json = (value: unknown): string => JSON.stringify(value);
  const updated = await tx.$queryRaw<{ quote_id: string }[]>`
    UPDATE app.quote_versions
       SET issue_date = ${h.issueDate}::date, valid_until = ${h.validUntil}::date, rounding = ${h.rounding},
           tax = ${json(h.tax)}::jsonb, discount_kind = ${h.discount?.kind ?? null},
           discount_value = ${h.discount?.value ?? null}::numeric, schedule = ${json(h.schedule)}::jsonb,
           terms = ${json(h.terms)}::jsonb, materials = ${json(h.materials)}::jsonb, reference = ${h.reference},
           plan_reference = ${h.planReference}, notes = ${h.notes}, total_minor = ${o.totals.totalMinor},
           payable_minor = ${o.totals.payableMinor}, warning_count = ${o.totals.warningCount}::int
     WHERE id = ${o.versionId}::uuid
    RETURNING quote_id`;
  const quoteId = updated[0]?.quote_id;
  if (!quoteId) return false;
  if (o.title !== undefined) await tx.quotes.update({ where: { id: quoteId }, data: { title: o.title } });
  await tx.$executeRaw`DELETE FROM app.quote_sections WHERE version_id = ${o.versionId}::uuid`;
  for (const [position, section] of o.sections.entries()) {
    const made = await tx.$queryRaw<{ id: string }[]>`
      INSERT INTO app.quote_sections(tenant_id, version_id, position, serial, title, discount_kind, discount_value,
                                     lineage, created_by)
      VALUES (${o.tenantId}::uuid, ${o.versionId}::uuid, ${position}::int, ${section.serial}::int, ${section.title},
              ${section.discount?.kind ?? null}, ${section.discount?.value ?? null}::numeric,
              COALESCE(${section.lineage ?? null}::uuid, gen_random_uuid()), ${o.userId}::uuid)
      RETURNING id`;
    const sectionId = made[0]?.id ?? "";
    for (const [at, line] of section.lines.entries()) {
      if (line.catalogItemId) assertUuid(line.catalogItemId, "catalogue item id");
      await tx.$executeRaw`
        INSERT INTO app.quote_lines(tenant_id, section_id, position, serial, description, kind, width_mm, height_mm,
                                    depth_mm, measure, quantity, unit, rate_minor, amount_minor, formula,
                                    discount_kind, discount_value, tax_code, catalog_item_id, cost_minor, lineage,
                                    created_by)
        VALUES (${o.tenantId}::uuid, ${sectionId}::uuid, ${at}::int, ${line.serial}::int, ${line.description},
                ${line.kind}, ${line.widthMm}::numeric, ${line.heightMm}::numeric, ${line.depthMm}::numeric,
                ${line.measure}, ${line.quantity}::numeric, ${line.unit}, ${line.rateMinor}, ${line.amountMinor},
                ${line.formula}, ${line.discount?.kind ?? null}, ${line.discount?.value ?? null}::numeric,
                ${line.taxCode}, ${line.catalogItemId}::uuid, ${line.costMinor},
                COALESCE(${line.lineage ?? null}::uuid, gen_random_uuid()), ${o.userId}::uuid)`;
    }
  }
  return true;
}

/** Removes a quote with all its versions, and what people were told about it. */
export async function deleteQuote(tx: TenantTx, id: string): Promise<boolean> {
  assertUuid(id, "quote id");
  const gone = await tx.quotes.deleteMany({ where: { id } });
  if (gone.count === 0) return false;
  await tx.$executeRaw`
    DELETE FROM app.notifications
     WHERE kind IN ('quote_approval_requested','quote_decided') AND detail ->> 'quoteId' = ${id}`;
  return true;
}

export interface QuoteVersionSummary {
  id: string;
  versionNo: number;
  status: QuoteStatus;
  issueDate: string | null;
  validUntil: string | null;
  payableMinor: number;
  updatedAt: Date;
}

/** Every version of a quote in short, newest first. */
export async function listQuoteVersions(tx: TenantTx, quoteId: string): Promise<QuoteVersionSummary[]> {
  assertUuid(quoteId, "quote id");
  const rows = await tx.$queryRaw<
    {
      id: string;
      version_no: number;
      status: string;
      issue_date: string | null;
      valid_until: string | null;
      payable_minor: bigint;
      updated_at: Date;
    }[]
  >`
    SELECT id, version_no, status, issue_date::text AS issue_date, valid_until::text AS valid_until, payable_minor,
           updated_at
      FROM app.quote_versions
     WHERE quote_id = ${quoteId}::uuid
     ORDER BY version_no DESC`;
  return rows.map((r) => ({
    id: r.id,
    versionNo: r.version_no,
    status: r.status as QuoteStatus,
    issueDate: r.issue_date,
    validUntil: r.valid_until,
    payableMinor: Number(r.payable_minor),
    updatedAt: r.updated_at,
  }));
}

/**
 * Moves a version from one of the states in `from` to `to`, and notes who did it. Returns false when the version is
 * no longer in one of those states (someone else moved it first), so two people cannot both issue or approve it.
 * Which moves exist, and who may make them, is the caller's rule (`QUOTE_TRANSITIONS`).
 */
export async function moveQuoteVersion(
  tx: TenantTx,
  o: {
    versionId: string;
    from: readonly QuoteStatus[];
    to: QuoteStatus;
    /** Null when the system moves it (expiry). */
    userId: string | null;
    note?: string | null;
    /** `issued` only: the date and the validity the quote goes out with. */
    issueDate?: string;
    validUntil?: string;
  },
): Promise<boolean> {
  assertUuid(o.versionId, "version id");
  if (o.userId) assertUuid(o.userId, "user id");
  const from = [...o.from];
  const note = o.note ?? null;
  const here = Prisma.sql`id = ${o.versionId}::uuid AND status = ANY(${from}::text[])`;
  let moved: number;
  switch (o.to) {
    case "pending_approval":
      moved = await tx.$executeRaw`
        UPDATE app.quote_versions
           SET status = 'pending_approval', submitted_by = ${o.userId}::uuid, submitted_at = now(),
               decided_by = NULL, decided_at = NULL, decision_note = NULL
         WHERE ${here}`;
      break;
    case "approved":
    case "draft":
      moved = await tx.$executeRaw`
        UPDATE app.quote_versions
           SET status = ${o.to}, decided_by = ${o.userId}::uuid, decided_at = now(), decision_note = ${note}
         WHERE ${here}`;
      break;
    case "issued":
      if (!o.issueDate || !o.validUntil) throw new Error("moveQuoteVersion: an issued quote needs its dates");
      moved = await tx.$executeRaw`
        UPDATE app.quote_versions
           SET status = 'issued', issued_by = ${o.userId}::uuid, issued_at = now(),
               issue_date = ${o.issueDate}::date, valid_until = ${o.validUntil}::date
         WHERE ${here}`;
      break;
    case "accepted":
    case "declined":
    case "expired":
    case "superseded":
      moved = await tx.$executeRaw`
        UPDATE app.quote_versions
           SET status = ${o.to}, closed_by = ${o.userId}::uuid, closed_at = now(), close_note = ${note}
         WHERE ${here}`;
      break;
  }
  return moved > 0;
}

/** Marks every other issued version of a quote as replaced: there is one quote in force at a time. */
export async function supersedeIssuedVersions(
  tx: TenantTx,
  o: { quoteId: string; exceptVersionId: string },
): Promise<number> {
  assertUuid(o.quoteId, "quote id");
  assertUuid(o.exceptVersionId, "version id");
  return tx.$executeRaw`
    UPDATE app.quote_versions
       SET status = 'superseded', closed_by = NULL, closed_at = now(), close_note = NULL
     WHERE quote_id = ${o.quoteId}::uuid AND status = 'issued' AND id <> ${o.exceptVersionId}::uuid`;
}

/**
 * Copies a version into the next one, as a draft: the same rooms, lines, terms and figures, with each room and line
 * keeping its key so that the two can be compared. The unique version number refuses a second copy made at the same
 * moment.
 */
export async function copyQuoteVersion(
  tx: TenantTx,
  o: { userId: string | null; fromVersionId: string; issueDate: string; validUntil: string },
): Promise<{ versionId: string; versionNo: number } | null> {
  assertUuid(o.fromVersionId, "version id");
  if (o.userId) assertUuid(o.userId, "user id");
  const made = await tx.$queryRaw<{ id: string; version_no: number }[]>`
    INSERT INTO app.quote_versions(tenant_id, quote_id, version_no, status, issue_date, valid_until, currency,
                                   length_unit, area_unit, quantity_precision, rounding, tax, discount_kind,
                                   discount_value, schedule, terms, materials, reference, plan_reference, notes,
                                   total_minor, payable_minor, warning_count, created_by)
    SELECT tenant_id, quote_id, version_no + 1, 'draft', ${o.issueDate}::date, ${o.validUntil}::date, currency,
           length_unit, area_unit, quantity_precision, rounding, tax, discount_kind, discount_value, schedule, terms,
           materials, reference, plan_reference, notes, total_minor, payable_minor, warning_count, ${o.userId}::uuid
      FROM app.quote_versions
     WHERE id = ${o.fromVersionId}::uuid
    RETURNING id, version_no`;
  const next = made[0];
  if (!next) return null;
  await tx.$executeRaw`
    WITH made AS (
      INSERT INTO app.quote_sections(tenant_id, version_id, position, serial, title, discount_kind, discount_value,
                                     lineage, created_by)
      SELECT tenant_id, ${next.id}::uuid, position, serial, title, discount_kind, discount_value, lineage,
             ${o.userId}::uuid
        FROM app.quote_sections
       WHERE version_id = ${o.fromVersionId}::uuid
      RETURNING id, position
    )
    INSERT INTO app.quote_lines(tenant_id, section_id, position, serial, description, kind, width_mm, height_mm,
                                depth_mm, measure, quantity, unit, rate_minor, amount_minor, formula, discount_kind,
                                discount_value, tax_code, catalog_item_id, cost_minor, lineage, created_by)
    SELECT l.tenant_id, made.id, l.position, l.serial, l.description, l.kind, l.width_mm, l.height_mm, l.depth_mm,
           l.measure, l.quantity, l.unit, l.rate_minor, l.amount_minor, l.formula, l.discount_kind, l.discount_value,
           l.tax_code, l.catalog_item_id, l.cost_minor, l.lineage, ${o.userId}::uuid
      FROM app.quote_lines l
      JOIN app.quote_sections s ON s.tenant_id = l.tenant_id AND s.id = l.section_id
      JOIN made ON made.position = s.position
     WHERE s.version_id = ${o.fromVersionId}::uuid`;
  return { versionId: next.id, versionNo: next.version_no };
}

/** Removes one version with its rooms and lines. The caller has checked that it is a draft and not the only one. */
export async function deleteQuoteVersion(tx: TenantTx, versionId: string): Promise<boolean> {
  assertUuid(versionId, "version id");
  const gone = await tx.$executeRaw`DELETE FROM app.quote_versions WHERE id = ${versionId}::uuid`;
  return gone > 0;
}

/**
 * Marks the workspace's issued versions whose validity ended before `today` as expired and says which they were, so
 * that the caller can write the audit events. `today` is the workspace's own day.
 */
export async function expireQuoteVersions(
  tx: TenantTx,
  today: string,
): Promise<{ versionId: string; quoteId: string; versionNo: number; validUntil: string }[]> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new Error("expireQuoteVersions: not a date");
  const rows = await tx.$queryRaw<
    { id: string; quote_id: string; version_no: number; valid_until: string }[]
  >`
    UPDATE app.quote_versions
       SET status = 'expired', closed_by = NULL, closed_at = now(), close_note = NULL
     WHERE status = 'issued' AND valid_until < ${today}::date
    RETURNING id, quote_id, version_no, valid_until::text AS valid_until`;
  return rows.map((r) => ({
    versionId: r.id,
    quoteId: r.quote_id,
    versionNo: r.version_no,
    validUntil: r.valid_until,
  }));
}
