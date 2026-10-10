import { dec, Dec } from "./decimal.js";

/**
 * The small expression language of "formula" lines (ADR-0004: a tiny sandboxed grammar, no eval). An expression is
 * numbers, the names it is given (W, H, D, qty, rate), `+ - * /` and brackets. It is worked out with exact
 * fractions, so `W * H / 3 * 3` is `W * H`, and the caller rounds once at the end.
 *
 *   expression := term (("+" | "-") term)*
 *   term       := factor (("*" | "/") factor)*
 *   factor     := number | name | "(" expression ")" | "-" factor
 */
export class FormulaError extends Error {}

const MAX_LENGTH = 200;
const MAX_DEPTH = 20;

/** An exact fraction of two whole numbers; the denominator is always positive. */
interface Fraction {
  n: bigint;
  d: bigint;
}

const gcd = (a: bigint, b: bigint): bigint => {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) [x, y] = [y, x % y];
  return x;
};
const fraction = (n: bigint, d: bigint): Fraction => {
  if (d === 0n) throw new FormulaError("Division by zero");
  const g = gcd(n, d) || 1n;
  return d < 0n ? { n: -n / g, d: -d / g } : { n: n / g, d: d / g };
};
const fromText = (text: string): Fraction => {
  const [whole = "", places = ""] = text.split(".");
  return fraction(BigInt(`${whole}${places}` || "0"), 10n ** BigInt(places.length));
};

/** A value handed in by the caller, which may be negative (text or an exact decimal). */
const fromValue = (value: Dec | string): Fraction => {
  const text = (typeof value === "string" ? dec(value) : value).toString();
  const magnitude = fromText(text.replace(/^-/, ""));
  return text.startsWith("-") ? { n: -magnitude.n, d: magnitude.d } : magnitude;
};

type Token =
  { kind: "number"; text: string } | { kind: "name"; text: string } | { kind: "symbol"; text: string };

function tokens(source: string): Token[] {
  if (source.length > MAX_LENGTH) throw new FormulaError("The formula is too long");
  const out: Token[] = [];
  const pattern = /\s*(?:(\d+\.?\d*|\.\d+)|([A-Za-z_][A-Za-z0-9_]*)|([-+*/()]))/y;
  let at = 0;
  while (at < source.length) {
    pattern.lastIndex = at;
    const match = pattern.exec(source);
    if (!match) {
      if (source.slice(at).trim() === "") break;
      throw new FormulaError(`Unexpected "${source.slice(at).trim().charAt(0)}" in the formula`);
    }
    const [, number, name, symbol] = match;
    if (number !== undefined) out.push({ kind: "number", text: number });
    else if (name !== undefined) out.push({ kind: "name", text: name });
    else out.push({ kind: "symbol", text: symbol ?? "" });
    at = pattern.lastIndex;
  }
  if (out.length === 0) throw new FormulaError("The formula is empty");
  return out;
}

/**
 * Works a formula out with the values given and returns it rounded half up to `places` decimals. A name the formula
 * uses must be among the values; nothing else can be referred to or called.
 */
export function evaluateFormula(
  source: string,
  values: Readonly<Record<string, Dec | string>>,
  places: number,
): Dec {
  const list = tokens(source);
  let at = 0;
  const peek = (): Token | undefined => list[at];
  const isSymbol = (text: string): boolean => peek()?.kind === "symbol" && peek()?.text === text;

  const factor = (depth: number): Fraction => {
    if (depth > MAX_DEPTH) throw new FormulaError("The formula is nested too deeply");
    const token = list[at++];
    if (!token) throw new FormulaError("The formula ends too early");
    if (token.kind === "number") return fromText(token.text);
    if (token.kind === "name") {
      if (!Object.hasOwn(values, token.text))
        throw new FormulaError(`"${token.text}" is not a value this line has`);
      return fromValue(values[token.text] ?? "0");
    }
    if (token.text === "-") return negate(factor(depth + 1));
    if (token.text === "(") {
      const inner = expression(depth + 1);
      if (!isSymbol(")")) throw new FormulaError("A bracket is not closed");
      at++;
      return inner;
    }
    throw new FormulaError(`Unexpected "${token.text}" in the formula`);
  };
  const negate = (f: Fraction): Fraction => ({ n: -f.n, d: f.d });
  const term = (depth: number): Fraction => {
    let left = factor(depth);
    while (isSymbol("*") || isSymbol("/")) {
      const divide = list[at++]?.text === "/";
      const right = factor(depth);
      left = divide
        ? fraction(left.n * right.d, left.d * right.n)
        : fraction(left.n * right.n, left.d * right.d);
    }
    return left;
  };
  const expression = (depth: number): Fraction => {
    let left = term(depth);
    while (isSymbol("+") || isSymbol("-")) {
      const minus = list[at++]?.text === "-";
      const right = term(depth);
      left = fraction(left.n * right.d + (minus ? -right.n : right.n) * left.d, left.d * right.d);
    }
    return left;
  };

  const result = expression(0);
  if (at < list.length) throw new FormulaError(`Unexpected "${list[at]?.text ?? ""}" in the formula`);
  return Dec.fromScaled(result.n, 0).div(Dec.fromScaled(result.d, 0), places);
}
