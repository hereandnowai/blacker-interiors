import { BALANCE_PART, openShares, sumAmounts, type InvoiceAmounts, type PartInput } from "@designos/calc";
import { formatChangeOrderNumber } from "@designos/config";
import {
  findChangeOrders,
  findCreditNotes,
  findInvoices,
  type ContractRow,
  type InvoiceRow,
  type TenantTx,
} from "@designos/db";
import { toAmounts } from "./amounts.js";

/**
 * What each line of a contract's payment schedule is for now (Phase 4 S8). A line that has a tax invoice is for
 * what that invoice is still for; the lines that have none share what is left of the contract's value, which is
 * the planned amount until a change order or a credit note in part changes it. Every figure is `packages/calc`'s:
 * this only reads the rows and hands them over.
 */
export interface PlanLine {
  /** The line of the schedule, counted from zero; a number beyond the schedule is a line for what was left over. */
  index: number;
  label: string;
  /** The line's share of the schedule in percent; null for a line beyond the schedule. */
  percent: string | null;
  /** True while the line has no tax invoice: it can be invoiced. */
  open: boolean;
  /** What the line is for: its invoice with the credit notes taken off, or its share of what is left. */
  amounts: InvoiceAmounts;
}

export interface ContractPlan {
  /** True while every open line is for exactly what the schedule planned. */
  asPlanned: boolean;
  parts: PartInput[];
  lines: PlanLine[];
}

/** A tax invoice holds its line of the schedule while it is a draft or issued; taken back in full, it frees it. */
const holds = (invoice: InvoiceRow): boolean =>
  invoice.kind === "tax_invoice" && ["draft", "issued", "part_paid", "paid"].includes(invoice.status);

/** The lines a contract is invoiced by: its payment schedule, or the whole of it in one when it has none. */
export const milestonesOf = (contract: ContractRow): { label: string; percent: string }[] =>
  contract.schedule.length > 0
    ? contract.schedule.map((m) => ({ label: m.label, percent: m.percent }))
    : [{ label: contract.title ?? contract.number, percent: "100" }];

/**
 * The plan of a contract worth `value` (its own value unless another is given, to try a change out before it is
 * made). Throws the engine's `InvoiceError` (`over_invoiced`) when more has been invoiced than that value.
 */
export async function contractPlan(
  tx: TenantTx,
  contract: ContractRow,
  value: InvoiceAmounts = toAmounts(contract.value, contract.currency),
): Promise<ContractPlan> {
  const currency = contract.currency;
  const milestones = milestonesOf(contract);
  const parts = milestones.map((m, i) => ({ id: String(i), weight: m.percent }));
  const holding = (await findInvoices(tx, { contractId: contract.id })).filter(holds);
  const invoiced: { id: string; index: number; label: string; amounts: InvoiceAmounts }[] = [];
  for (const invoice of holding) {
    const credits = invoice.status === "draft" ? [] : await findCreditNotes(tx, invoice.id);
    invoiced.push({
      id:
        invoice.milestoneIndex < parts.length
          ? String(invoice.milestoneIndex)
          : `extra:${String(invoice.milestoneIndex)}`,
      index: invoice.milestoneIndex,
      label: invoice.label,
      amounts: sumAmounts(currency, [
        toAmounts(invoice.amounts, currency),
        ...credits.map((credit) => toAmounts(credit.amounts, currency)),
      ]),
    });
  }
  const plan = openShares(value, parts, invoiced);
  const lines: PlanLine[] = milestones.map((milestone, index) => {
    const holder = invoiced.find((i) => i.index === index);
    const share = plan.shares.find((s) => s.id === String(index));
    const amounts = holder?.amounts ?? share;
    if (!amounts) throw new Error("A line of the schedule was not worked out");
    return { index, label: milestone.label, percent: milestone.percent, open: !holder, amounts };
  });
  // Beyond the schedule: what was invoiced there before, and what is left over now with no line to take it.
  for (const extra of invoiced.filter((i) => i.index >= parts.length).sort((a, b) => a.index - b.index))
    lines.push({
      index: extra.index,
      label: extra.label,
      percent: null,
      open: false,
      amounts: extra.amounts,
    });
  const balance = plan.shares.find((s) => s.id === BALANCE_PART);
  if (balance) {
    let index = parts.length;
    while (lines.some((line) => line.index === index)) index += 1;
    // Named after the change orders that made it, which is what an invoice for it is for.
    const orders = (await findChangeOrders(tx, { contractId: contract.id })).filter(
      (o) => o.status === "signed",
    );
    const label =
      orders
        .map((o) => `${formatChangeOrderNumber(o.seq)}: ${o.title}`)
        .join("; ")
        .slice(0, 200) ||
      (contract.title ?? contract.number);
    lines.push({ index, label, percent: null, open: true, amounts: balance });
  }
  return { asPlanned: plan.asPlanned, parts, lines };
}
