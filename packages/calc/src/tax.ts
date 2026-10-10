import { dec, type Dec } from "./decimal.js";
import {
  addMoney,
  allocate,
  money,
  moneyFromDecimal,
  moneyToDecimal,
  subMoney,
  sumMoney,
  type Money,
} from "./money.js";

/**
 * Tax on a quote (PRD 4.2, ADR-0004): own rules, no tax service. India's GST and the UAE's VAT are the launch
 * regimes; the others follow the same single-rate model and are marked beta until fixtures exist (D7).
 *
 * Tax is worked out per rate over the whole document, not line by line: the amounts taxed at one rate are added up,
 * the tax is taken on the sum and rounded once. That is how a tax invoice is totalled, and it keeps a long quote
 * from drifting by a paisa per line.
 */
export type TaxRegime = "none" | "in-gst" | "ae-vat" | "sa-vat" | "gb-vat" | "eu-vat" | "us-sales-tax";

/** Regimes without fixtures of their own yet. */
export const BETA_REGIMES: readonly TaxRegime[] = ["sa-vat", "gb-vat", "eu-vat", "us-sales-tax"];

export interface TaxContext {
  regime: TaxRegime;
  /** True when the prices typed already contain the tax; false when the tax is added on top. */
  pricesIncludeTax: boolean;
  /** The rate, in percent, for a line that names no tax code or one that is not in `rates` ("18", "5"). */
  defaultRate: string;
  /** Rates in percent by tax code (HSN or SAC in India, a VAT category elsewhere). */
  rates?: Readonly<Record<string, string>>;
  /** India: the supplier's state and the place of supply. The same state means CGST and SGST, otherwise IGST. */
  supplierState?: string;
  placeOfSupply?: string;
  /** False for a supplier that is not registered for the tax: nothing is charged. True unless said otherwise. */
  registered?: boolean;
  /** The buyer accounts for the tax (EU business customers abroad): the rate is shown, nothing is charged. */
  reverseCharge?: boolean;
}

export interface TaxComponent {
  /** `CGST`, `SGST`, `IGST`, `VAT` or `SALES_TAX`: a key the screens translate. */
  name: "CGST" | "SGST" | "IGST" | "VAT" | "SALES_TAX";
  /** This component's rate in percent. */
  rate: string;
  amount: Money;
}

export interface TaxGroup {
  /** The full rate in percent. */
  rate: string;
  /** The amount the tax is taken on, without the tax. */
  taxable: Money;
  components: TaxComponent[];
  tax: Money;
}

export interface TaxResult {
  regime: TaxRegime;
  beta: boolean;
  pricesIncludeTax: boolean;
  /** One entry per rate, lowest rate first. */
  groups: TaxGroup[];
  /** All amounts without tax. */
  taxable: Money;
  tax: Money;
}

const COMPONENT: Readonly<Record<Exclude<TaxRegime, "none" | "in-gst">, TaxComponent["name"]>> = {
  "ae-vat": "VAT",
  "sa-vat": "VAT",
  "gb-vat": "VAT",
  "eu-vat": "VAT",
  "us-sales-tax": "SALES_TAX",
};

function rate(text: string): Dec {
  const value = dec(text.trim());
  if (value.isNegative() || value.cmp(dec("100")) > 0)
    throw new Error(`Not a tax rate in percent: "${text}"`);
  return value;
}

/** The rate a line is taxed at: its code's, else the default. */
export function taxRateFor(context: TaxContext, taxCode: string | null | undefined): string {
  const byCode = taxCode ? context.rates?.[taxCode] : undefined;
  return rate(byCode ?? context.defaultRate).toString();
}

/**
 * Tax on amounts that are each taxed at one rate. With tax-exclusive prices the tax is `amount x rate / 100` per
 * rate. With tax-inclusive prices the amount without tax is `amount x 100 / (100 + rate)` and the tax is the rest,
 * so the two always add back up to what was typed. `none` gives null: the quote carries no tax at all.
 */
export function computeTax(
  context: TaxContext,
  amounts: readonly { amount: Money; rate: string }[],
  currency: string,
): TaxResult | null {
  if (context.regime === "none") return null;
  const charged = context.registered !== false && context.reverseCharge !== true;
  const state = (code: string | undefined): string => code?.trim().toUpperCase() ?? "";
  const supplier = state(context.supplierState);
  const place = state(context.placeOfSupply);
  if (context.regime === "in-gst" && (supplier === "" || place === ""))
    throw new Error("GST needs the supplier's state and the place of supply");
  const sameState = context.regime === "in-gst" && supplier === place;

  const byRate = new Map<string, Money>();
  for (const { amount, rate: text } of amounts) {
    const key = rate(text).toString();
    byRate.set(key, addMoney(byRate.get(key) ?? money(0n, currency), amount));
  }
  const groups = [...byRate.entries()]
    .sort(([a], [b]) => dec(a).cmp(dec(b)))
    .map(([key, typed]): TaxGroup => {
      const percent = dec(key);
      const effective = charged ? percent : dec("0");
      let taxable = typed;
      let tax: Money;
      if (context.pricesIncludeTax) {
        const net = moneyToDecimal(typed).mul(dec("100")).div(dec("100").add(effective), 6);
        taxable = moneyFromDecimal(net, currency);
        tax = subMoney(typed, taxable);
      } else {
        tax = moneyFromDecimal(moneyToDecimal(typed).mul(effective).div(dec("100"), 6), currency);
      }
      let components: TaxComponent[];
      if (context.regime === "in-gst" && sameState) {
        // Central and state tax are each half the rate, and each half of the tax, to the paisa.
        const half = percent.div(dec("2"), 4).toString();
        const [central, state] = allocate(tax, [1n, 1n]);
        components = [
          { name: "CGST", rate: half, amount: central ?? tax },
          { name: "SGST", rate: half, amount: state ?? tax },
        ];
      } else {
        const name =
          context.regime === "in-gst" ? "IGST" : COMPONENT[context.regime as keyof typeof COMPONENT];
        components = [{ name, rate: key, amount: tax }];
      }
      return { rate: key, taxable, components, tax };
    });
  return {
    regime: context.regime,
    beta: BETA_REGIMES.includes(context.regime),
    pricesIncludeTax: context.pricesIncludeTax,
    groups,
    taxable: sumMoney(
      groups.map((g) => g.taxable),
      currency,
    ),
    tax: sumMoney(
      groups.map((g) => g.tax),
      currency,
    ),
  };
}
