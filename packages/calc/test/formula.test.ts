import { describe, expect, it } from "vitest";
import { dec } from "../src/decimal.js";
import { evaluateFormula, FormulaError } from "../src/formula.js";

const values = { W: "10", H: "2.5", D: "2", qty: "3", rate: "1350" };
const run = (source: string, places = 2, v: Record<string, string> = values): string =>
  evaluateFormula(source, v, places).toString();

describe("formula lines", () => {
  it("does arithmetic in the usual order, exactly", () => {
    expect(run("W * H * rate")).toBe("33750");
    expect(run("W*H + W*D")).toBe("45");
    expect(run("(W + H) * 2")).toBe("25");
    expect(run("W - H - D")).toBe("5.5"); // left to right
    expect(run("100 / 4 / 5")).toBe("5");
    expect(run("-W + 3")).toBe("-7");
    expect(run("--W")).toBe("10");
    expect(run("2 * -(H)")).toBe("-5");
    expect(run("W * H / 3 * 3")).toBe("25"); // thirds do not leak
    expect(run("1 / 3", 4)).toBe("0.3333");
    expect(run("2 / 3", 0)).toBe("1");
    expect(run("0.1 + 0.2", 1)).toBe("0.3");
    expect(run(".5 * 4.")).toBe("2");
    expect(run("  qty\t*\nrate ")).toBe("4050");
    expect(run("((((W))))")).toBe("10");
  });

  it("takes values as text or exact decimals, negative ones too", () => {
    expect(evaluateFormula("a * b", { a: dec("-2.5"), b: "4" }, 2).toString()).toBe("-10");
    expect(evaluateFormula("a - b", { a: "-1", b: dec("-1") }, 2).toString()).toBe("0");
  });

  it("refuses anything that is not arithmetic over the line's own values", () => {
    const fails = (source: string, message: RegExp): void => {
      expect(() => run(source), source).toThrow(FormulaError);
      expect(() => run(source), source).toThrow(message);
    };
    fails("", /empty/);
    fails("   ", /empty/);
    fails("W *", /ends too early/);
    fails("W H", /Unexpected "H"/);
    fails("(W + H", /bracket is not closed/);
    fails("W + )", /Unexpected "\)"/);
    fails("W ^ 2", /Unexpected "\^"/);
    fails("W; process.exit()", /Unexpected ";"/);
    fails("price * 2", /"price" is not a value/);
    fails("constructor", /"constructor" is not a value/);
    fails("__proto__", /"__proto__" is not a value/);
    fails("W / (H - 2.5)", /Division by zero/);
    fails("1e3", /"e3" is not a value|Unexpected/);
    fails("W".padEnd(201, " "), /too long/);
    fails(`${"(".repeat(25)}W${")".repeat(25)}`, /nested too deeply/);
    fails("W)", /Unexpected "\)"/);
    expect(() => evaluateFormula("x", { x: "abc" }, 2)).toThrow(/not a decimal number/i);
  });
});
