/**
 * Exact decimal numbers for the engine's intermediate arithmetic (ADR-0004: no floats, deterministic). A value is a
 * whole number of 10^-scale units held in a bigint, so sums and products are exact and only division and rounding,
 * which name their precision and their rule, ever lose anything.
 */
export type Rounding = "half-up" | "half-even" | "down" | "up";

const TEXT = /^[+-]?(\d+\.?\d*|\.\d+)$/;
const MAX_TEXT = 50;
const pow10 = (n: number): bigint => 10n ** BigInt(n);

/** Divides and rounds the quotient to a whole number by the rule; `d` is positive. */
function divRound(n: bigint, d: bigint, mode: Rounding): bigint {
  const negative = n < 0n;
  const a = negative ? -n : n;
  let q = a / d;
  const r = a % d;
  if (r !== 0n) {
    const twice = r * 2n;
    const up =
      mode === "up" ||
      (mode === "half-up" && twice >= d) ||
      (mode === "half-even" && (twice > d || (twice === d && q % 2n === 1n)));
    if (up) q += 1n;
  }
  return negative ? -q : q;
}

export class Dec {
  private constructor(
    /** The value times 10^scale. */
    private readonly coefficient: bigint,
    private readonly scale: number,
  ) {}

  /** `whole` units of 10^-places: `fromScaled(5771250n, 2)` is 57712.50. */
  static fromScaled(whole: bigint, places: number): Dec {
    if (!Number.isInteger(places) || places < 0)
      throw new Error("Decimal places must be a whole number, zero or more");
    return new Dec(whole, places).normalised();
  }

  static parse(value: string | bigint): Dec {
    if (typeof value === "bigint") return new Dec(value, 0);
    if (value.length > MAX_TEXT) throw new Error("The number is too long");
    if (!TEXT.test(value)) throw new Error(`Not a decimal number: "${value}"`);
    const negative = value.startsWith("-");
    const [whole = "", fraction = ""] = value.replace(/^[+-]/, "").split(".");
    const coefficient = BigInt(`${whole}${fraction}` || "0");
    return new Dec(negative ? -coefficient : coefficient, fraction.length).normalised();
  }

  /** Drops trailing zeros so that equal values have one form. */
  private normalised(): Dec {
    let c = this.coefficient;
    let s = this.scale;
    while (s > 0 && c % 10n === 0n) {
      c /= 10n;
      s -= 1;
    }
    return new Dec(c, s);
  }

  private at(scale: number): bigint {
    return this.coefficient * pow10(scale - this.scale);
  }

  add(other: Dec): Dec {
    const scale = Math.max(this.scale, other.scale);
    return new Dec(this.at(scale) + other.at(scale), scale).normalised();
  }

  sub(other: Dec): Dec {
    return this.add(other.neg());
  }

  mul(other: Dec): Dec {
    return new Dec(this.coefficient * other.coefficient, this.scale + other.scale).normalised();
  }

  /** The quotient to `places` decimal places, rounded by the rule (half up unless told otherwise). */
  div(other: Dec, places: number, mode: Rounding = "half-up"): Dec {
    if (!Number.isInteger(places) || places < 0)
      throw new Error("Decimal places must be a whole number, zero or more");
    if (other.coefficient === 0n) throw new Error("Division by zero");
    // (a / 10^sa) / (b / 10^sb) * 10^places = a * 10^(sb + places) / (b * 10^sa)
    let n = this.coefficient * pow10(other.scale + places);
    let d = other.coefficient * pow10(this.scale);
    if (d < 0n) {
      n = -n;
      d = -d;
    }
    return new Dec(divRound(n, d, mode), places).normalised();
  }

  /** Rounded to `places` decimal places; a negative number of places rounds to tens, hundreds and so on. */
  round(places: number, mode: Rounding = "half-up"): Dec {
    if (!Number.isInteger(places)) throw new Error("Decimal places must be a whole number");
    if (places >= this.scale) return this;
    const step = pow10(this.scale - places);
    const rounded = divRound(this.coefficient, step, mode);
    return places >= 0 ? new Dec(rounded, places).normalised() : new Dec(rounded * pow10(-places), 0);
  }

  neg(): Dec {
    return new Dec(-this.coefficient, this.scale);
  }

  abs(): Dec {
    return this.coefficient < 0n ? this.neg() : this;
  }

  cmp(other: Dec): -1 | 0 | 1 {
    const scale = Math.max(this.scale, other.scale);
    const a = this.at(scale);
    const b = other.at(scale);
    return a < b ? -1 : a > b ? 1 : 0;
  }

  eq(other: Dec): boolean {
    return this.cmp(other) === 0;
  }

  isZero(): boolean {
    return this.coefficient === 0n;
  }

  isNegative(): boolean {
    return this.coefficient < 0n;
  }

  /** The value times 10^places as a whole number, rounded by the rule: 57712.5 at 2 places is 5771250. */
  toScaledInteger(places: number, mode: Rounding = "half-up"): bigint {
    if (!Number.isInteger(places) || places < 0)
      throw new Error("Decimal places must be a whole number, zero or more");
    return this.round(places, mode).at(places);
  }

  /** Text with exactly `places` decimals, rounded half up: 57712.5 at 2 places is "57712.50". */
  toFixed(places: number): string {
    const whole = this.toScaledInteger(places);
    const digits = (whole < 0n ? -whole : whole).toString().padStart(places + 1, "0");
    const text = places === 0 ? digits : `${digits.slice(0, -places)}.${digits.slice(-places)}`;
    return whole < 0n ? `-${text}` : text;
  }

  /** The shortest exact text: no trailing zeros, no exponent. */
  toString(): string {
    return this.toFixed(this.scale);
  }
}

/** Shorthand for `Dec.parse`. */
export const dec = (value: string | bigint): Dec => Dec.parse(value);
