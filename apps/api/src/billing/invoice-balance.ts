import { money, paymentState, sumAmounts, type InvoiceAmounts, type Money } from "@designos/calc";
import type { InvoiceStatus } from "@designos/config";
import type { CreditNoteRow, InvoiceRow, PaymentRow } from "@designos/db";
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
