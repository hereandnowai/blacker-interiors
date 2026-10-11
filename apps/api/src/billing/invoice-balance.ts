import {
  money,
  payableNow,
  paymentState,
  subMoney,
  sumAmounts,
  type InvoiceAmounts,
  type Money,
} from "@designos/calc";
import type { InvoiceStatus } from "@designos/config";
import type { CreditNoteRow, InvoiceBalanceRow, InvoiceRow, PaymentRow } from "@designos/db";
import { toAmounts } from "./amounts.js";

/**
 * How an issued invoice stands (Phase 4 S6): what it is still for once its credit notes are counted, what has been
 * paid, and what is still to come. Pure, and every sum is `packages/calc`'s: this only hands it the rows.
 */
export interface InvoiceBalance {
  /** The invoice with its credit notes added (they are negative): what it is still for. */
  net: InvoiceAmounts;
  /** What the credit notes took back, as an amount of more than nothing. */
  credited: Money;
  paid: Money;
  outstanding: Money;
  /** The state the invoice is in by these figures. */
  status: Extract<InvoiceStatus, "issued" | "part_paid" | "paid" | "credited">;
}

/** Throws `InvoiceError` (`over_paid`) when the payments come to more than the invoice is still for. */
export function balanceOf(
  invoice: Pick<InvoiceRow, "amounts" | "currency">,
  credits: readonly Pick<CreditNoteRow, "amounts">[],
  payments: readonly Pick<PaymentRow, "amountMinor" | "currency" | "voidedAt">[],
): InvoiceBalance {
  const whole = toAmounts(invoice.amounts, invoice.currency);
  const net = sumAmounts(invoice.currency, [
    whole,
    ...credits.map((c) => toAmounts(c.amounts, invoice.currency)),
  ]);
  const state = paymentState(
    net.total,
    payments.filter((p) => !p.voidedAt).map((p) => money(BigInt(p.amountMinor), p.currency)),
  );
  const credited = money(whole.total.minor - net.total.minor, invoice.currency);
  return {
    net,
    credited,
    paid: state.paid,
    outstanding: state.outstanding,
    status:
      net.total.minor === 0n && credits.length > 0
        ? "credited"
        : state.state === "unpaid"
          ? "issued"
          : state.state,
  };
}

/**
 * How an issued invoice stands when all that is known of it are its sums (`findInvoiceBalances`): what is still
 * to be paid on it, and how much of that can be asked for now (its share of a retention that is still held is
 * not due yet). The same rule for the firm's list of what is due and for the client's own page.
 */
export function standingOf(
  row: Pick<
    InvoiceBalanceRow,
    "currency" | "totalMinor" | "creditedMinor" | "paidMinor" | "retentionHeldMinor"
  >,
): { outstanding: Money; dueNow: Money } {
  const of = (minor: number): Money => money(BigInt(minor), row.currency);
  const state = paymentState(
    subMoney(of(row.totalMinor), of(row.creditedMinor)),
    row.paidMinor > 0 ? [of(row.paidMinor)] : [],
  );
  return {
    outstanding: state.outstanding,
    dueNow: payableNow(state.outstanding, of(row.retentionHeldMinor)),
  };
}
