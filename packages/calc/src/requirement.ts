import { dec, type Dec } from "./decimal.js";

/**
 * What a job needs in materials (PRD M11 "material requirement from approved BOQ", Phase 5 S3). A catalogue item
 * has a recipe: what one unit of it uses of each material. The quantities of an accepted quote times the recipes,
 * with each material's wastage on top, give the list to buy. Exact arithmetic on decimals, rounded once at the
 * end; plain rules, no AI (CLAUDE.md: never use AI for a BOQ).
 */
export class RequirementError extends Error {
  constructor(
    readonly code: "invalid_quantity" | "invalid_recipe",
    /** The line or the item the problem is with. */
    readonly at: string,
    message: string,
  ) {
    super(message);
  }
}

/** One material of a recipe. */
export interface RecipeLine {
  materialId: string;
  /** How much of the material one unit of the item uses, in the material's own unit, with up to four decimals. */
  perUnit: string;
  /** Percent added for offcuts and breakage, from 0 to 100 with up to two decimals; none unless given. */
  wastagePercent?: string | null;
}

/** A line of the quote that names a catalogue item and has a quantity, in the item's own unit. */
export interface NeedLine {
  id: string;
  itemId: string;
  quantity: string;
}

export interface MaterialNeed {
  materialId: string;
  /** What the work itself uses, before wastage. */
  net: string;
  /** What to have: with wastage, rounded up to three decimals so that it is never too little. */
  quantity: string;
  /** The lines that need it. */
  lines: string[];
}

export interface Requirement {
  /** One entry for each material, in the order the lines first need them. */
  needs: MaterialNeed[];
  /** The lines whose item has no recipe yet: what they need is not known, and is bought by hand. */
  withoutRecipe: string[];
}

const QUANTITY = /^\d{1,12}(\.\d{1,4})?$/;
const PERCENT = /^\d{1,3}(\.\d{1,2})?$/;
const HUNDRED = dec("100");
const ONE = dec("1");

/** "32.000" as "32", "2.500" as "2.5": a quantity as a person writes it. */
const plain = (value: Dec): string => {
  const text = value.toFixed(3);
  return text.replace(/\.?0+$/, "");
};

/**
 * The materials a list of quote lines needs. Each line's quantity is multiplied by what one unit of its item uses
 * of each material; a material that several lines need is added up; the wastage of each recipe line is added to
 * that line's share. The sum is rounded once: what the work uses to the nearest thousandth, what to have up to
 * the next thousandth.
 */
export function materialRequirement(
  lines: readonly NeedLine[],
  recipes: Readonly<Record<string, readonly RecipeLine[]>>,
): Requirement {
  const sums = new Map<string, { net: Dec; gross: Dec; lines: string[] }>();
  const withoutRecipe: string[] = [];
  for (const line of lines) {
    if (!QUANTITY.test(line.quantity.trim()))
      throw new RequirementError("invalid_quantity", line.id, "A quantity is a number of nothing or more");
    const quantity = dec(line.quantity.trim());
    const recipe = recipes[line.itemId] ?? [];
    if (recipe.length === 0) {
      withoutRecipe.push(line.id);
      continue;
    }
    for (const part of recipe) {
      if (!QUANTITY.test(part.perUnit.trim()) || dec(part.perUnit.trim()).isZero())
        throw new RequirementError(
          "invalid_recipe",
          line.itemId,
          "A recipe says how much of a material one unit uses: more than nothing, with up to four decimals",
        );
      const wastage = (part.wastagePercent ?? "0").trim();
      if (!PERCENT.test(wastage) || dec(wastage).cmp(HUNDRED) > 0)
        throw new RequirementError("invalid_recipe", line.itemId, "Wastage is a percentage from 0 to 100");
      const net = quantity.mul(dec(part.perUnit.trim()));
      const gross = net.mul(ONE.add(dec(wastage).div(HUNDRED, 6)));
      const sum = sums.get(part.materialId);
      if (sum) {
        sum.net = sum.net.add(net);
        sum.gross = sum.gross.add(gross);
        if (!sum.lines.includes(line.id)) sum.lines.push(line.id);
      } else {
        sums.set(part.materialId, { net, gross, lines: [line.id] });
      }
    }
  }
  return {
    needs: [...sums].map(([materialId, sum]) => ({
      materialId,
      net: plain(sum.net.round(3)),
      quantity: plain(sum.gross.round(3, "up")),
      lines: sum.lines,
    })),
    withoutRecipe,
  };
}

/**
 * What is still missing of a material: what is needed less what is already there (issued to the job, at its
 * site, or on its way), and never less than nothing. Quantities with up to three decimals.
 */
export function shortfall(needed: string, have: readonly string[]): string {
  const amount = (text: string): Dec => {
    if (!/^\d{1,12}(\.\d{1,3})?$/.test(text.trim()))
      throw new RequirementError("invalid_quantity", text, "A quantity is a number of nothing or more");
    return dec(text.trim());
  };
  const left = have.reduce((rest, part) => rest.sub(amount(part)), amount(needed));
  return left.isNegative() ? "0" : plain(left);
}
