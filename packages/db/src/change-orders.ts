import {
  changeOrderLinesSchema,
  contractValueSchema,
  type ChangeOrderLine,
  type ChangeOrderStatus,
  type ContractStatus,
  type ContractValue,
} from "@designos/config";
import { assertUuid, Prisma, type TenantTx } from "./client.js";

/**
 * Change orders (PRD M9; Phase 4 S8): what changes a signed contract's value. This module only stores and reads;
 * the API works out what a change order does to the value with `packages/calc` and hands the figures in.
 * Row-level security scopes every query to the tenant; which projects a user may see is the caller's rule.
 */
export interface ChangeOrderRow {
  id: string;
  /** Counted per contract: 1 is "CO-1". */
  seq: number;
  title: string;
  status: ChangeOrderStatus;
  projectId: string;
  contractId: string;
  contractNumber: string;
  lines: ChangeOrderLine[];
  currency: string;
  /** What it does to the contract's value, as the engine worked it out; below nothing when it takes off more. */
  amounts: ContractValue;
  totalMinor: number;
  /** What the contract was worth just before and just after; null while it is a draft. */
  valueBeforeMinor: number | null;
  valueAfterMinor: number | null;
  signedAt: Date | null;
  signedByName: string | null;
  signedRecordedBy: string | null;
  createdAt: Date;
  createdBy: string | null;
  updatedAt: Date;
}

interface Raw {
  id: string;
  seq: number;
  title: string;
  status: string;
  project_id: string;
  contract_id: string;
  contract_number: string;
  lines: unknown;
  currency: string;
  amounts: unknown;
  total_minor: bigint;
  value_before_minor: bigint | null;
  value_after_minor: bigint | null;
  signed_at: Date | null;
  signed_by_name: string | null;
  signed_recorded_by: string | null;
  created_at: Date;
  created_by: string | null;
  updated_at: Date;
}

const COLUMNS = Prisma.sql`
  o.id, o.seq, o.title, o.status, o.project_id, o.contract_id, c.number AS contract_number, o.lines, o.currency,
  o.amounts, o.total_minor, o.value_before_minor, o.value_after_minor, o.signed_at, o.signed_by_name,
  o.signed_recorded_by, o.created_at, o.created_by, o.updated_at`;

const toRow = (r: Raw): ChangeOrderRow => ({
  id: r.id,
  seq: r.seq,
  title: r.title,
  status: r.status as ChangeOrderStatus,
  projectId: r.project_id,
  contractId: r.contract_id,
  contractNumber: r.contract_number,
  lines: changeOrderLinesSchema.parse(r.lines),
  currency: r.currency.trim(),
  amounts: contractValueSchema.parse(r.amounts),
  totalMinor: Number(r.total_minor),
  valueBeforeMinor: r.value_before_minor === null ? null : Number(r.value_before_minor),
  valueAfterMinor: r.value_after_minor === null ? null : Number(r.value_after_minor),
  signedAt: r.signed_at,
  signedByName: r.signed_by_name,
  signedRecordedBy: r.signed_recorded_by,
  createdAt: r.created_at,
  createdBy: r.created_by,
  updatedAt: r.updated_at,
});

/** Change orders by id, of a contract or of a project, in the order they were numbered. */
export async function findChangeOrders(
  tx: TenantTx,
  filter: { id?: string; contractId?: string; projectId?: string } = {},
): Promise<ChangeOrderRow[]> {
  const where: Prisma.Sql[] = [Prisma.sql`true`];
  if (filter.id) {
    assertUuid(filter.id, "change order id");
    where.push(Prisma.sql`o.id = ${filter.id}::uuid`);
  }
  if (filter.contractId) {
    assertUuid(filter.contractId, "contract id");
    where.push(Prisma.sql`o.contract_id = ${filter.contractId}::uuid`);
  }
  if (filter.projectId) {
    assertUuid(filter.projectId, "project id");
    where.push(Prisma.sql`o.project_id = ${filter.projectId}::uuid`);
  }
  const rows = await tx.$queryRaw<Raw[]>`
    SELECT ${COLUMNS}
      FROM app.change_orders o
      JOIN app.contracts c ON c.tenant_id = o.tenant_id AND c.id = o.contract_id
     WHERE ${Prisma.join(where, " AND ")}
     ORDER BY c.number, o.seq
     LIMIT 500`;
  return rows.map(toRow);
}

/**
 * Takes the contract for this transaction, so that two changes to its value, or a change and an invoice being
 * raised, happen one after the other. Null when the contract is not there.
 */
export async function lockContract(
  tx: TenantTx,
  contractId: string,
): Promise<{ status: ContractStatus } | null> {
  assertUuid(contractId, "contract id");
  const rows = await tx.$queryRaw<{ status: string }[]>`
    SELECT status FROM app.contracts WHERE id = ${contractId}::uuid FOR UPDATE`;
  return rows[0] ? { status: rows[0].status as ContractStatus } : null;
}

/** Writes a change order in draft for a contract, with the next number of that contract. */
export async function createChangeOrder(
  tx: TenantTx,
  o: {
    tenantId: string;
    userId: string | null;
    projectId: string;
    contractId: string;
    title: string;
    lines: readonly ChangeOrderLine[];
    currency: string;
    amounts: ContractValue;
  },
): Promise<{ id: string; seq: number }> {
  assertUuid(o.tenantId, "tenant id");
  assertUuid(o.projectId, "project id");
  assertUuid(o.contractId, "contract id");
  if (o.userId) assertUuid(o.userId, "user id");
  // The numbers of one contract are given out one at a time.
  await lockContract(tx, o.contractId);
  const rows = await tx.$queryRaw<{ id: string; seq: number }[]>`
    INSERT INTO app.change_orders (tenant_id, project_id, contract_id, seq, title, lines, currency, amounts,
                                   total_minor, created_by)
    SELECT ${o.tenantId}::uuid, ${o.projectId}::uuid, ${o.contractId}::uuid,
           coalesce((SELECT max(seq) FROM app.change_orders WHERE contract_id = ${o.contractId}::uuid), 0) + 1,
           ${o.title}, ${JSON.stringify(o.lines)}::jsonb, ${o.currency}, ${JSON.stringify(o.amounts)}::jsonb,
           ${o.amounts.totalMinor}::bigint, ${o.userId}::uuid
    RETURNING id, seq`;
  const made = rows[0];
  if (!made) throw new Error("createChangeOrder: nothing was written");
  return made;
}

/** Rewrites a change order that is still a draft. False when it is not a draft (any more). */
export async function updateChangeOrder(
  tx: TenantTx,
  o: { id: string; title: string; lines: readonly ChangeOrderLine[]; amounts: ContractValue },
): Promise<boolean> {
  assertUuid(o.id, "change order id");
  const changed = await tx.$executeRaw`
    UPDATE app.change_orders
       SET title = ${o.title}, lines = ${JSON.stringify(o.lines)}::jsonb,
           amounts = ${JSON.stringify(o.amounts)}::jsonb, total_minor = ${o.amounts.totalMinor}::bigint
     WHERE id = ${o.id}::uuid AND status = 'draft'`;
  return changed > 0;
}

/** Removes a change order that was never signed. False when it is not a draft (any more). */
export async function deleteChangeOrder(tx: TenantTx, id: string): Promise<boolean> {
  assertUuid(id, "change order id");
  const gone =
    await tx.$executeRaw`DELETE FROM app.change_orders WHERE id = ${id}::uuid AND status = 'draft'`;
  return gone > 0;
}

/**
 * Records that the client agreed to a draft change order, and gives its signed contract the value it then has.
 * Both happen or neither: false when the change order is not a draft or the contract is not signed. The caller
 * has taken the contract (`lockContract`) and worked the new value out from the value it read after that.
 */
export async function signChangeOrder(
  tx: TenantTx,
  o: {
    id: string;
    contractId: string;
    userId: string | null;
    signedByName: string;
    signedAt?: Date;
    /** What the change order does, worked out afresh; and the contract's value before and after it. */
    amounts: ContractValue;
    valueBeforeMinor: number;
    value: ContractValue;
  },
): Promise<boolean> {
  assertUuid(o.id, "change order id");
  assertUuid(o.contractId, "contract id");
  if (o.userId) assertUuid(o.userId, "user id");
  if (o.value.totalMinor < 0) throw new Error("signChangeOrder: a contract is not worth less than nothing");
  const valued = await tx.$executeRaw`
    UPDATE app.contracts
       SET value = ${JSON.stringify(o.value)}::jsonb, total_minor = ${o.value.totalMinor}::bigint
     WHERE id = ${o.contractId}::uuid AND status = 'signed'
       AND EXISTS (SELECT 1 FROM app.change_orders
                    WHERE id = ${o.id}::uuid AND contract_id = ${o.contractId}::uuid AND status = 'draft')`;
  if (valued === 0) return false;
  const signed = await tx.$executeRaw`
    UPDATE app.change_orders
       SET status = 'signed', signed_at = ${o.signedAt ?? new Date()}::timestamptz,
           signed_by_name = ${o.signedByName}, signed_recorded_by = ${o.userId}::uuid,
           amounts = ${JSON.stringify(o.amounts)}::jsonb, total_minor = ${o.amounts.totalMinor}::bigint,
           value_before_minor = ${o.valueBeforeMinor}::bigint, value_after_minor = ${o.value.totalMinor}::bigint
     WHERE id = ${o.id}::uuid AND status = 'draft'`;
  if (signed === 0) throw new Error("signChangeOrder: the change order was not there to sign");
  return true;
}
