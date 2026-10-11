import { dec, Dec } from "./decimal.js";
import { type AreaUnit, MICROMETRES } from "./measure.js";
import { addMoney, currencyExponent, money, moneyFromDecimal, mulMoney, type Money } from "./money.js";

/**
 * The budget range of an "Indicative" deck (PRD 8, P3-Q10): what a flat of these rooms usually comes to with this
 * firm, shown as a range and never as one figure. It is worked out from the rooms' areas and the firm's own rate
 * per unit of area for each kind of room, by plain arithmetic. Nothing here is a quote: a quote is priced line by
 * line from the catalogue after a person has measured the site.
 */
export interface IndicativeRoom {
  key: string;
  /** The kind of room, as the plan names it ("bedroom", "kitchen"). */
  type: string;
  /** The room's area in square micrometres, exact, as the plan worked it out. */
  areaUm2: bigint;
}

export interface IndicativeRates {
  currency: string;
  /** The unit of area the rates are for. */
  areaUnit: AreaUnit;
  /** What a unit of area of each kind of room comes to, in major units ("1850", "1850.50"). */
  byRoomType: Readonly<Record<string, string>>;
}

export interface IndicativeSpread {
  /** How far below the worked-out amount the range starts, and how far above it ends, in percent. */
  belowPercent: string;
  abovePercent: string;
  /** Both ends are rounded outwards to a multiple of this many major units ("1000"). */
  roundTo: string;
}

export interface IndicativeLine {
  key: string;
  from: Money;
  to: Money;
}

export interface IndicativeBudget {
  lines: IndicativeLine[];
  /** The lines added up, so that what a person adds up on the page is what the page says. */
  total: { from: Money; to: Money };
  /** Rooms of a kind the firm has set no rate for: they are named as "after a site visit", not priced at zero. */
  unpriced: string[];
}

const SIDE: Readonly<Record<AreaUnit, "ft" | "m">> = { sqft: "ft", sqm: "m" };
const HUNDRED = dec("100");

/** A whole multiple of `step` minor units: down for the low end, up for the high end. */
function outwards(amount: Money, stepMinor: bigint, direction: "down" | "up"): Money {
  if (stepMinor <= 1n) return amount;
  const rest = amount.minor % stepMinor;
  if (rest === 0n) return amount;
  return money(direction === "down" ? amount.minor - rest : amount.minor - rest + stepMinor, amount.currency);
}

export function indicativeBudget(
  rooms: readonly IndicativeRoom[],
  rates: IndicativeRates,
  spread: IndicativeSpread,
): IndicativeBudget {
  const below = dec(spread.belowPercent);
  const above = dec(spread.abovePercent);
  if (below.isNegative() || below.cmp(HUNDRED) > 0)
    throw new Error("The range starts 0 to 100 percent below");
  if (above.isNegative()) throw new Error("The range ends at or above the worked-out amount");
  const step = dec(spread.roundTo);
  if (step.isNegative()) throw new Error("Rounding is to a positive amount, or to nothing");
  const stepMinor = step.toScaledInteger(currencyExponent(rates.currency), "down");
  const side = Dec.fromScaled(MICROMETRES[SIDE[rates.areaUnit]], 0);

  const lines: IndicativeLine[] = [];
  const unpriced: string[] = [];
  let from = money(0n, rates.currency);
  let to = money(0n, rates.currency);
  for (const room of rooms) {
    if (room.areaUm2 < 0n) throw new Error("An area is not negative");
    const stated = rates.byRoomType[room.type];
    const rate = stated === undefined || stated.trim() === "" ? null : dec(stated);
    if (rate?.isNegative()) throw new Error("A rate is not negative");
    if (!rate || rate.isZero() || room.areaUm2 === 0n) {
      unpriced.push(room.key);
      continue;
    }
    // Area times rate, exactly: the division by the unit's square comes last and once.
    const exact = Dec.fromScaled(room.areaUm2, 0).mul(rate).div(side.mul(side), 6);
    const base = moneyFromDecimal(exact, rates.currency);
    const line: IndicativeLine = {
      key: room.key,
      from: outwards(mulMoney(base, HUNDRED.sub(below).div(HUNDRED, 6), "down"), stepMinor, "down"),
      to: outwards(mulMoney(base, HUNDRED.add(above).div(HUNDRED, 6), "up"), stepMinor, "up"),
    };
    lines.push(line);
    from = addMoney(from, line.from);
    to = addMoney(to, line.to);
  }
  return { lines, total: { from, to }, unpriced };
}
