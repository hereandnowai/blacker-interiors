import { dec } from "./decimal.js";
import {
  addMoney,
  allocate,
  money,
  moneyFromDecimal,
  moneyToDecimal,
  moneyToFixed,
  subMoney,
  sumMoney,
  type Money,
} from "./money.js";
import type { QuoteResult } from "./quote.js";
import type { TaxComponent } from "./tax.js";

/**
 * Invoices from a contract (PRD M10, Phase 4 S1). A contract is worth what its quote was worked out at; billing it
 * in milestones must not make or lose a single minor unit. So nothing here is worked out afresh: the quote's own
 * figures (what tax is taken on at each rate, each tax, the rounding) are shared over the milestones by largest
 * remainder, each figure on its own, so that every column adds up to the contract's and every invoice is for
 * exactly the amount the payment schedule promised. Pure functions, exact arithmetic, no AI (CLAUDE.md).
 */
export class InvoiceError extends Error {
  constructor(
    readonly code:
      | "invalid_weights"
      | "over_invoiced"
      | "over_paid"
      | "credit_too_large"
      | "currency_mismatch"
      | "invalid_upi",
    message: string,
  ) {
    super(message);
  }
}

/** What tax is taken on at one rate, and the taxes on it. `rate` is null when there is no tax at all. */
export interface ValueGroup {
  rate: string | null;
  taxable: Money;
  components: TaxComponent[];
}

/** An amount of money taken apart the way an invoice shows it. All parts add up to `total`. */
export interface InvoiceAmounts {
  currency: string;
  groups: ValueGroup[];
  /** The groups' taxable amounts together, and their taxes together. */
  taxable: Money;
  tax: Money;
  /** The share of the quote's rounding, and the odd minor unit that keeps the invoice at its promised amount. */
  rounding: Money;
  total: Money;
}

const zero = (currency: string): Money => money(0n, currency);

function assemble(currency: string, groups: ValueGroup[], rounding: Money): InvoiceAmounts {
  const taxable = sumMoney(
    groups.map((g) => g.taxable),
    currency,
  );
  const tax = sumMoney(
    groups.flatMap((g) => g.components.map((c) => c.amount)),
    currency,
  );
  return { currency, groups, taxable, tax, rounding, total: addMoney(addMoney(taxable, tax), rounding) };
}

/** A worked-out quote as the value of a contract: its taxable amounts, its taxes and its rounding. */
export function contractValue(result: QuoteResult): InvoiceAmounts {
  const currency = result.currency;
  const groups: ValueGroup[] = result.tax
    ? result.tax.groups.map((g) => ({ rate: g.rate, taxable: g.taxable, components: g.components }))
    : [{ rate: null, taxable: result.total, components: [] }];
  const value = assemble(currency, groups, result.payableRoundingDifference);
  if (value.total.minor !== result.payableRounded.minor) {
    throw new Error(
      `The quote's parts add up to ${moneyToFixed(value.total)}, not to its payable ${moneyToFixed(result.payableRounded)}`,
    );
  }
  return value;
}

export interface PartInput {
  id: string;
  /** How much of the whole this part is, as a number of zero or more with up to four decimals ("60", "33.3333"). */
  weight: string;
}

/**
 * Shares a value over parts in proportion to their weights (a payment schedule's percentages). Each part's total is
 * its exact share of the whole; inside it, every taxable amount and every tax is its share of the whole's, and the
 * rounding line takes up the difference. Summed over the parts, every figure is the whole's.
 */
export function splitValue(
  value: InvoiceAmounts,
  parts: readonly PartInput[],
): (InvoiceAmounts & { id: string })[] {
  if (new Set(parts.map((p) => p.id)).size !== parts.length)
    throw new InvoiceError("invalid_weights", "Two parts have the same id");
  let weights: bigint[];
  try {
    weights = parts.map((p) => dec(p.weight.trim()).toScaledInteger(4));
  } catch {
    throw new InvoiceError("invalid_weights", "A weight is not a number with up to four decimals");
  }
  if (weights.length === 0 || weights.some((w) => w < 0n) || weights.every((w) => w === 0n))
    throw new InvoiceError("invalid_weights", "Weights must be zero or more and not all zero");
  const share = (amount: Money): Money[] => allocate(amount, weights);
  const totals = share(value.total);
  const taxables = value.groups.map((g) => share(g.taxable));
  const taxes = value.groups.map((g) => g.components.map((c) => share(c.amount)));
  return parts.map((part, i) => {
    const groups = value.groups.map((g, gi) => ({
      rate: g.rate,
      taxable: taxables[gi]?.[i] ?? zero(value.currency),
      components: g.components.map((c, ci) => ({
        name: c.name,
        rate: c.rate,
        amount: taxes[gi]?.[ci]?.[i] ?? zero(value.currency),
      })),
    }));
    const before = assemble(value.currency, groups, zero(value.currency));
    const total = totals[i] ?? zero(value.currency);
    return { id: part.id, ...assemble(value.currency, groups, subMoney(total, before.total)) };
  });
}

const same = (a: InvoiceAmounts, b: InvoiceAmounts): void => {
  if (a.currency !== b.currency)
    throw new InvoiceError("currency_mismatch", `${a.currency} and ${b.currency} cannot be combined`);
};

/** Two amounts together, figure by figure. A rate or a tax that only one of them has is kept. */
function combine(a: InvoiceAmounts, b: InvoiceAmounts, sign: 1n | -1n): InvoiceAmounts {
  same(a, b);
  const signed = (m: Money): Money => money(m.minor * sign, m.currency);
  const groups: ValueGroup[] = a.groups.map((g) => ({
    rate: g.rate,
    taxable: g.taxable,
    components: g.components.map((c) => ({ ...c })),
  }));
  for (const other of b.groups) {
    let group = groups.find((g) => g.rate === other.rate);
    if (!group) {
      group = { rate: other.rate, taxable: zero(a.currency), components: [] };
      groups.push(group);
    }
    group.taxable = addMoney(group.taxable, signed(other.taxable));
    for (const c of other.components) {
      const mine = group.components.find((x) => x.name === c.name && x.rate === c.rate);
      if (mine) mine.amount = addMoney(mine.amount, signed(c.amount));
      else group.components.push({ name: c.name, rate: c.rate, amount: signed(c.amount) });
    }
  }
  return assemble(a.currency, groups, addMoney(a.rounding, signed(b.rounding)));
}

/** Several amounts added up (invoices raised so far, with credit notes as negative amounts). */
export function sumAmounts(currency: string, amounts: readonly InvoiceAmounts[]): InvoiceAmounts {
  return amounts.reduce((sum, next) => combine(sum, next, 1n), assemble(currency, [], zero(currency)));
}

/**
 * What of a contract's value is still to be invoiced, after what has been invoiced so far (credit notes taken off).
 * Used when a change order changes the value: the rest is then shared over the milestones that are left. If more
 * has been invoiced than the contract is now worth, in total or at any one rate, that is said, because the answer
 * is a credit note and not a negative invoice.
 */
export function remainingValue(value: InvoiceAmounts, invoiced: readonly InvoiceAmounts[]): InvoiceAmounts {
  const left = combine(value, sumAmounts(value.currency, invoiced), -1n);
  const negative =
    left.total.minor < 0n ||
    left.groups.some((g) => g.taxable.minor < 0n || g.components.some((c) => c.amount.minor < 0n));
  if (negative) {
    throw new InvoiceError(
      "over_invoiced",
      "More has been invoiced than the contract is now worth: raise a credit note first",
    );
  }
  return left;
}

/**
 * A credit note for an invoice: the whole of it when no amount is given, else that much of it, shared over the
 * invoice's taxable amounts and taxes in proportion (the rounding line is only given back with the whole). The
 * figures come back as negative amounts, ready to be added to what has been invoiced.
 */
export function creditFor(invoice: InvoiceAmounts, amount?: Money): InvoiceAmounts {
  const negate = (m: Money): Money => money(-m.minor, m.currency);
  if (amount === undefined || amount.minor === invoice.total.minor) {
    return assemble(
      invoice.currency,
      invoice.groups.map((g) => ({
        rate: g.rate,
        taxable: negate(g.taxable),
        components: g.components.map((c) => ({ ...c, amount: negate(c.amount) })),
      })),
      negate(invoice.rounding),
    );
  }
  if (amount.currency !== invoice.currency)
    throw new InvoiceError("currency_mismatch", `${amount.currency} is not the invoice's currency`);
  const creditable = addMoney(invoice.taxable, invoice.tax);
  if (amount.minor <= 0n || amount.minor > creditable.minor)
    throw new InvoiceError(
      "credit_too_large",
      "A credit note is for more than nothing and at most the invoice",
    );
  const figures = invoice.groups.flatMap((g) => [g.taxable, ...g.components.map((c) => c.amount)]);
  const shares = allocate(
    amount,
    figures.map((f) => f.minor),
  );
  let at = 0;
  const next = (): Money => negate(shares[at++] ?? zero(invoice.currency));
  return assemble(
    invoice.currency,
    invoice.groups.map((g) => ({
      rate: g.rate,
      taxable: next(),
      components: g.components.map((c) => ({ ...c, amount: next() })),
    })),
    zero(invoice.currency),
  );
}

/**
 * Retention: a percentage of each invoice that the client holds back until handover. The whole retention is the
 * percentage of all the invoices together, rounded once, and is shared over the invoices by their size, so that
 * what is held back adds up exactly.
 */
export function retentionOn(
  invoices: readonly { id: string; total: Money }[],
  percent: string,
): { id: string; retained: Money; dueNow: Money }[] {
  if (invoices.length === 0) return [];
  const currency = invoices[0]?.total.currency ?? "";
  let rate;
  try {
    rate = dec(percent.trim());
  } catch {
    throw new InvoiceError("invalid_weights", "The retention is not a percentage");
  }
  if (rate.isNegative() || rate.cmp(dec("100")) > 0)
    throw new InvoiceError("invalid_weights", "The retention is a percentage from 0 to 100");
  const whole = sumMoney(
    invoices.map((i) => i.total),
    currency,
  );
  const retention = moneyFromDecimal(moneyToDecimal(whole).mul(rate).div(dec("100"), 6), currency);
  const shares =
    whole.minor > 0n && invoices.every((i) => i.total.minor >= 0n)
      ? allocate(
          retention,
          invoices.map((i) => i.total.minor),
        )
      : invoices.map(() => zero(currency));
  return invoices.map((invoice, i) => {
    const retained = shares[i] ?? zero(currency);
    return { id: invoice.id, retained, dueNow: subMoney(invoice.total, retained) };
  });
}

const VPA = /^[A-Za-z0-9._-]{2,256}@[A-Za-z][A-Za-z0-9]{1,63}$/;

/**
 * The text of a UPI payment request (India), which a QR code on an invoice carries: who is paid, how much, and the
 * reference that lets the payment be matched to the invoice. Rupees only. Nothing is sent anywhere: the payer's own
 * UPI app reads the code.
 */
export function upiPaymentUri(o: {
  /** The payee's UPI ID, for example `blacker@okbank`. */
  payeeAddress: string;
  payeeName: string;
  amount: Money;
  /** The invoice number: it comes back on the bank statement. Letters, digits and `-` `/` `.` only, at most 35. */
  reference: string;
  note?: string;
}): string {
  if (o.amount.currency !== "INR") throw new InvoiceError("invalid_upi", "UPI is for rupees only");
  if (o.amount.minor <= 0n) throw new InvoiceError("invalid_upi", "A UPI request is for more than nothing");
  if (!VPA.test(o.payeeAddress.trim())) throw new InvoiceError("invalid_upi", "Not a UPI ID");
  const name = o.payeeName.trim();
  if (name === "" || name.length > 99) throw new InvoiceError("invalid_upi", "The payee needs a name");
  const reference = o.reference.trim().replace(/[^A-Za-z0-9./-]/g, "-");
  if (reference === "" || reference.length > 35)
    throw new InvoiceError("invalid_upi", "The reference is 1 to 35 characters");
  const pairs: [string, string][] = [
    ["pa", o.payeeAddress.trim()],
    ["pn", name],
    ["am", moneyToFixed(o.amount)],
    ["cu", "INR"],
    ["tr", reference],
    ["tn", (o.note?.trim() ?? "") || reference],
  ];
  // The UPI specification wants percent-encoding with %20 for a space, not "+".
  return `upi://pay?${pairs.map(([k, v]) => `${k}=${encodeURIComponent(v.slice(0, 80))}`).join("&")}`;
}

/** How an invoice stands against what has been paid for it. */
export interface PaymentState {
  paid: Money;
  outstanding: Money;
  /** `unpaid`: nothing yet; `part_paid`: some of it; `paid`: all of it. */
  state: "unpaid" | "part_paid" | "paid";
}

/**
 * Where an invoice of `total` stands once these payments are counted. A payment is an amount of more than nothing
 * in the invoice's currency; together they may not come to more than the invoice, which would be a refund, not a
 * payment.
 */
export function paymentState(total: Money, payments: readonly Money[]): PaymentState {
  for (const payment of payments) {
    if (payment.currency !== total.currency)
      throw new InvoiceError("currency_mismatch", "A payment is in the invoice's own currency");
    if (payment.minor <= 0n) throw new InvoiceError("over_paid", "A payment is for more than nothing");
  }
  const paid = sumMoney(payments, total.currency);
  if (paid.minor > total.minor) {
    throw new InvoiceError(
      "over_paid",
      `The payments come to ${moneyToFixed(paid)}, more than the invoice's ${moneyToFixed(total)}`,
    );
  }
  return {
    paid,
    outstanding: subMoney(total, paid),
    state: paid.minor === 0n ? "unpaid" : paid.minor === total.minor ? "paid" : "part_paid",
  };
}

/**
 * What of an invoice's outstanding amount is to be paid now, while a part of the invoice is held back until
 * handover (retention): the outstanding amount less what is held, and never less than nothing. Once the retention
 * is released nothing is held, and all that is outstanding is due.
 */
export function payableNow(outstanding: Money, held: Money): Money {
  if (outstanding.currency !== held.currency)
    throw new InvoiceError("currency_mismatch", "What is held back is in the invoice's own currency");
  if (held.minor < 0n)
    throw new InvoiceError("invalid_weights", "What is held back cannot be less than nothing");
  const now = subMoney(outstanding, held);
  return now.minor < 0n ? zero(outstanding.currency) : now;
}

/** One issued invoice as a summary needs it. */
export interface InvoiceStanding {
  /** What the invoice is still for: its total with its credit notes taken off. */
  total: Money;
  /** What has been paid for it (payments taken back left out). */
  paid: Money;
  /** Its share of the retention while that is held back; nothing once it is released. */
  held: Money;
}

/** Where the money of a contract, or of all the contracts of a project, stands. */
export interface MoneySummary {
  /** What the contracts are worth. */
  value: Money;
  /** What has been invoiced: issued tax invoices, credit notes taken off. */
  invoiced: Money;
  /** The value less what has been invoiced; below nothing when more was invoiced than the contracts are now worth. */
  toInvoice: Money;
  received: Money;
  /** What has been invoiced and not yet received. */
  outstanding: Money;
  /** What of the outstanding amount is held back until handover. */
  held: Money;
  /** What of the outstanding amount is to be paid now. */
  dueNow: Money;
}

/**
 * Where the money stands for contracts worth `value` with these issued invoices: each invoice is taken on its own
 * (what is outstanding of it, what of that is held back, what is due now) and the figures are added up, so that
 * the summary says the same as the invoices do one by one.
 */
export function moneySummary(value: Money, invoices: readonly InvoiceStanding[]): MoneySummary {
  const currency = value.currency;
  const each = invoices.map((invoice) => {
    if (invoice.total.currency !== currency)
      throw new InvoiceError("currency_mismatch", "An invoice is in its contract's own currency");
    const state = paymentState(invoice.total, invoice.paid.minor === 0n ? [] : [invoice.paid]);
    const dueNow = payableNow(state.outstanding, invoice.held);
    return { ...state, dueNow, held: subMoney(state.outstanding, dueNow) };
  });
  const invoiced = sumMoney(
    invoices.map((invoice) => invoice.total),
    currency,
  );
  return {
    value,
    invoiced,
    toInvoice: subMoney(value, invoiced),
    received: sumMoney(
      each.map((e) => e.paid),
      currency,
    ),
    outstanding: sumMoney(
      each.map((e) => e.outstanding),
      currency,
    ),
    held: sumMoney(
      each.map((e) => e.held),
      currency,
    ),
    dueNow: sumMoney(
      each.map((e) => e.dueNow),
      currency,
    ),
  };
}
