import {
  contractValue,
  creditFor,
  InvoiceError,
  remainingValue,
  splitValue,
  sumAmounts,
  type InvoiceAmounts,
  type PartInput,
} from "./invoice.js";
import { computeQuote } from "./quote.js";
import type { TaxContext } from "./tax.js";

/**
 * Change orders (PRD M9, Phase 4 S8). After a contract is signed its value changes only through a change order:
 * work that is added and work that is taken off, each with its amount. Its effect on the value is worked out like
 * a quote, with the contract's own tax, so that the new value is again an amount an invoice can show: what tax is
 * taken on at each rate, and each tax. What is still to be invoiced then follows the new value. Pure functions,
 * exact arithmetic, no AI (CLAUDE.md).
 */
export interface ChangeLine {
  id: string;
  /** The amount in major units of the contract's currency, more than nothing ("10000", "1250.50"). */
  amount: string;
  /** The line's tax code, when the contract's tax has a rate of its own for it; the default rate otherwise. */
  taxCode?: string;
}

/**
 * What a change order does to a contract's value: the work it adds less the work it takes off, figure by figure.
 * An amount is before tax, or with the tax inside it, as the contract's quote had it (`tax.pricesIncludeTax`).
 * Nothing is rounded to a whole unit: a change order changes the value by exactly what it says. A line that is
 * not an amount is refused with the engine's `CalcError`, which names the line.
 */
export function changeOrderValue(o: {
  currency: string;
  tax?: TaxContext;
  added: readonly ChangeLine[];
  removed: readonly ChangeLine[];
}): InvoiceAmounts {
  const worth = (lines: readonly ChangeLine[]): InvoiceAmounts[] =>
    lines.length === 0
      ? []
      : [
          contractValue(
            computeQuote({
              currency: o.currency,
              // Amounts only: nothing is measured, so the units are never read.
              lengthUnit: "mm",
              areaUnit: "sqm",
              ...(o.tax ? { tax: o.tax } : {}),
              sections: [
                {
                  id: "change",
                  title: "",
                  lines: lines.map((line) => ({
                    id: line.id,
                    description: "",
                    kind: "lump_sum" as const,
                    amount: line.amount,
                    ...(line.taxCode ? { taxCode: line.taxCode } : {}),
                  })),
                },
              ],
            }),
          ),
        ];
  // What is taken off is the same figures below nothing, as a credit note's are.
  return sumAmounts(o.currency, [...worth(o.added), ...worth(o.removed).map((value) => creditFor(value))]);
}

/** The part that takes what is still to be invoiced when no part of the schedule is left to take it. */
export const BALANCE_PART = "balance";

export interface OpenShares {
  /**
   * True while what is still to be invoiced is exactly what the schedule planned for the parts that are left:
   * nothing changed the value and nothing was taken back in part. Each part is then for its planned amount.
   */
  asPlanned: boolean;
  /**
   * What each part without an invoice is for now, in the order of the schedule; last, a part named
   * `BALANCE_PART` for value that is left when the schedule has no part to take it.
   */
  shares: (InvoiceAmounts & { id: string })[];
}

const nothing = (a: InvoiceAmounts): boolean =>
  a.total.minor === 0n &&
  a.rounding.minor === 0n &&
  a.groups.every((g) => g.taxable.minor === 0n && g.components.every((c) => c.amount.minor === 0n));

/**
 * What the parts of a payment schedule that have no invoice yet are for, given what the contract is worth now and
 * what has been invoiced (each invoice with its credit notes taken off). While everything is as planned, each part
 * is for its planned share. Once the value has changed (a change order) or an invoice was taken back in part, what
 * is left of the value is shared over the parts that are left by their weights, so that everything invoiced, old
 * and new, adds up to the contract's value, figure by figure. Throws `InvoiceError` (`over_invoiced`) when more
 * has been invoiced than the contract is now worth: that takes a credit note first.
 */
export function openShares(
  value: InvoiceAmounts,
  parts: readonly PartInput[],
  invoiced: readonly { id: string; amounts: InvoiceAmounts }[],
): OpenShares {
  const planned = splitValue(value, parts);
  const taken = new Set(invoiced.map((i) => i.id));
  const open = parts.filter((part) => !taken.has(part.id));
  const left = remainingValue(
    value,
    invoiced.map((i) => i.amounts),
  );
  const plannedOpen = planned.filter((share) => !taken.has(share.id));
  // The difference between what is left and what was planned for the open parts: nothing while all is as planned.
  const asPlanned = nothing(
    sumAmounts(value.currency, [left, creditFor(sumAmounts(value.currency, plannedOpen))]),
  );
  if (asPlanned) return { asPlanned, shares: plannedOpen };
  if (open.length === 0) return { asPlanned, shares: nothing(left) ? [] : [{ id: BALANCE_PART, ...left }] };
  let shares: (InvoiceAmounts & { id: string })[];
  try {
    shares = splitValue(left, open);
  } catch (err) {
    // Only parts that weigh nothing are left: they stay at nothing, and what is left is a part of its own.
    if (!(err instanceof InvoiceError) || err.code !== "invalid_weights") throw err;
    return {
      asPlanned,
      shares: [...plannedOpen, ...(nothing(left) ? [] : [{ id: BALANCE_PART, ...left }])],
    };
  }
  return { asPlanned, shares };
}
