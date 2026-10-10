import type { Pt } from "./generated/floorplan.js";

/**
 * Shapes on a floor plan, in whole micrometres, with the origin at the top left and y growing downwards as on a
 * picture (ADR-0005). Areas and "does it cross" are worked out exactly, in whole numbers; only where something is
 * turned (a module against a slanted wall) are fractions used, and the result is rounded to the micrometre.
 */

/** A point that need not be whole: used while working out, never stored. */
export interface Vec {
  x: number;
  y: number;
}

const at = <T>(list: readonly T[], i: number): T =>
  list[((i % list.length) + list.length) % list.length] as T;

/** Which side of the line from a to b the point c is on, exact: above nothing is to the right as seen on a picture. */
export function cross(a: Pt, b: Pt, c: Pt): bigint {
  return BigInt(b.x - a.x) * BigInt(c.y - a.y) - BigInt(b.y - a.y) * BigInt(c.x - a.x);
}

/** Twice the area of an outline with its sign (shoelace), exact: above nothing when it runs clockwise on a picture. */
export function signedArea2(polygon: readonly Pt[]): bigint {
  let sum = 0n;
  for (let i = 0; i < polygon.length; i += 1) {
    const a = at(polygon, i);
    const b = at(polygon, i + 1);
    sum += BigInt(a.x) * BigInt(b.y) - BigInt(b.x) * BigInt(a.y);
  }
  return sum;
}

/** The area of an outline in square micrometres. Half a square micrometre is rounded up. */
export function areaUm2(polygon: readonly Pt[]): bigint {
  const twice = signedArea2(polygon);
  return ((twice < 0n ? -twice : twice) + 1n) / 2n;
}

const within = (a: number, b: number, v: number): boolean => v >= Math.min(a, b) && v <= Math.max(a, b);

/** Whether the point lies on the stretch from a to b, its ends included. */
export function onSegment(a: Pt, b: Pt, p: Pt): boolean {
  return cross(a, b, p) === 0n && within(a.x, b.x, p.x) && within(a.y, b.y, p.y);
}

const sign = (v: bigint): number => (v > 0n ? 1 : v < 0n ? -1 : 0);

/** Whether two stretches meet anywhere, touching included. */
export function segmentsMeet(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const d1 = sign(cross(a, b, c));
  const d2 = sign(cross(a, b, d));
  const d3 = sign(cross(c, d, a));
  const d4 = sign(cross(c, d, b));
  if (d1 !== d2 && d3 !== d4) return true;
  return (
    (d1 === 0 && onSegment(a, b, c)) ||
    (d2 === 0 && onSegment(a, b, d)) ||
    (d3 === 0 && onSegment(c, d, a)) ||
    (d4 === 0 && onSegment(c, d, b))
  );
}

/** Whether two stretches cross each other properly: each has the other's ends on both of its sides. */
export function segmentsCross(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  return sign(cross(a, b, c)) * sign(cross(a, b, d)) < 0 && sign(cross(c, d, a)) * sign(cross(c, d, b)) < 0;
}

export type PolygonProblem = "too_few_points" | "repeated_point" | "no_area" | "crosses_itself";

/** What is wrong with an outline as the shape of a room; nothing when it is a plain closed shape. */
export function polygonProblems(polygon: readonly Pt[]): PolygonProblem[] {
  if (polygon.length < 3) return ["too_few_points"];
  const problems: PolygonProblem[] = [];
  const seen = new Set(polygon.map((p) => `${String(p.x)},${String(p.y)}`));
  if (seen.size !== polygon.length) problems.push("repeated_point");
  if (signedArea2(polygon) === 0n) problems.push("no_area");
  const n = polygon.length;
  let crosses = false;
  for (let i = 0; i < n && !crosses; i += 1) {
    const a = at(polygon, i);
    const b = at(polygon, i + 1);
    // The side after this one may only share the corner: doubling back along it is a spike.
    const c = at(polygon, i + 2);
    if (cross(a, b, c) === 0n && onSegment(a, b, c) && !(c.x === b.x && c.y === b.y)) crosses = true;
    for (let j = i + 2; j < n && !crosses; j += 1) {
      if (i === 0 && j === n - 1) continue; // the last side shares the first corner
      if (segmentsMeet(a, b, at(polygon, j), at(polygon, j + 1))) crosses = true;
    }
  }
  if (crosses) problems.push("crosses_itself");
  return problems;
}

/**
 * An outline in its tidy form: clockwise as seen on a picture, without points in the middle of a straight run or
 * repeated one after the other, and starting at its top-most point (the left-most of those).
 */
export function normalise(polygon: readonly Pt[]): Pt[] {
  let points = polygon.filter((p, i) => {
    const before = at(polygon, i - 1);
    return polygon.length < 2 || !(p.x === before.x && p.y === before.y);
  });
  points = points.filter(
    (p, i) => points.length < 4 || cross(at(points, i - 1), p, at(points, i + 1)) !== 0n,
  );
  if (signedArea2(points) < 0n) points = [...points].reverse();
  let first = 0;
  points.forEach((p, i) => {
    const best = at(points, first);
    if (p.y < best.y || (p.y === best.y && p.x < best.x)) first = i;
  });
  return [...points.slice(first), ...points.slice(0, first)].map((p) => ({ x: p.x, y: p.y }));
}

/** Whether a point is inside an outline; a point on the outline itself counts as inside. Exact. */
export function contains(polygon: readonly Pt[], p: Pt): boolean {
  let inside = false;
  for (let i = 0; i < polygon.length; i += 1) {
    const a = at(polygon, i);
    const b = at(polygon, i + 1);
    if (onSegment(a, b, p)) return true;
    if (a.y > p.y === b.y > p.y) continue;
    const left = BigInt(p.x - a.x) * BigInt(b.y - a.y);
    const right = BigInt(p.y - a.y) * BigInt(b.x - a.x);
    if (b.y > a.y ? left < right : left > right) inside = !inside;
  }
  return inside;
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** The upright box around some points. */
export function bounds(points: readonly Vec[]): Bounds {
  if (points.length === 0) throw new RangeError("no points");
  return {
    minX: Math.min(...points.map((p) => p.x)),
    minY: Math.min(...points.map((p) => p.y)),
    maxX: Math.max(...points.map((p) => p.x)),
    maxY: Math.max(...points.map((p) => p.y)),
  };
}

/** How far apart two points are, to the micrometre. */
export function distance(a: Vec, b: Vec): number {
  return Math.round(Math.hypot(b.x - a.x, b.y - a.y));
}

/** An upright rectangle as an outline, clockwise from its top left corner. */
export function rectangle(x: number, y: number, width: number, height: number): Pt[] {
  return [
    { x, y },
    { x: x + width, y },
    { x: x + width, y: y + height },
    { x, y: y + height },
  ];
}

/** The middle of some points (the mean of the corners), not rounded. */
export function centre(points: readonly Vec[]): Vec {
  if (points.length === 0) throw new RangeError("no points");
  return {
    x: points.reduce((sum, p) => sum + p.x, 0) / points.length,
    y: points.reduce((sum, p) => sum + p.y, 0) / points.length,
  };
}

/**
 * Whether two shapes without dents lie over each other. Shapes that only touch, or overlap by no more than the
 * slack, do not: two modules side by side share an edge, and a turned module's corners are rounded.
 */
export function convexOverlap(a: readonly Vec[], b: readonly Vec[], slackUm = 2): boolean {
  for (const shape of [a, b]) {
    for (let i = 0; i < shape.length; i += 1) {
      const p = at(shape, i);
      const q = at(shape, i + 1);
      const length = Math.hypot(q.x - p.x, q.y - p.y);
      if (length === 0) continue;
      const axis = { x: -(q.y - p.y) / length, y: (q.x - p.x) / length };
      const spanOf = (points: readonly Vec[]): [number, number] => {
        const along = points.map((v) => v.x * axis.x + v.y * axis.y);
        return [Math.min(...along), Math.max(...along)];
      };
      const [minA, maxA] = spanOf(a);
      const [minB, maxB] = spanOf(b);
      if (maxA <= minB + slackUm || maxB <= minA + slackUm) return false;
    }
  }
  return true;
}

/**
 * Whether a shape without dents lies inside an outline. Its corners are pulled towards its middle by the slack
 * first, so that a shape flush against the outline, or rounded by a micrometre, still counts as inside.
 */
export function convexInside(shape: readonly Vec[], outline: readonly Pt[], slackUm = 2): boolean {
  const middle = centre(shape);
  const pulled = shape.map((p) => {
    const away = Math.hypot(p.x - middle.x, p.y - middle.y);
    const by = away === 0 ? 0 : Math.min(1, slackUm / away);
    return { x: Math.round(p.x + (middle.x - p.x) * by), y: Math.round(p.y + (middle.y - p.y) * by) };
  });
  if (!pulled.every((p) => contains(outline, p))) return false;
  for (let i = 0; i < pulled.length; i += 1)
    for (let j = 0; j < outline.length; j += 1)
      if (segmentsCross(at(pulled, i), at(pulled, i + 1), at(outline, j), at(outline, j + 1))) return false;
  return true;
}
