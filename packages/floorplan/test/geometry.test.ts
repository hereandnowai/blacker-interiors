import { describe, expect, it } from "vitest";
import {
  areaUm2,
  bounds,
  centre,
  contains,
  convexInside,
  convexOverlap,
  cross,
  distance,
  normalise,
  onSegment,
  polygonProblems,
  rectangle,
  segmentsCross,
  segmentsMeet,
  signedArea2,
  type Pt,
} from "../src/index.js";

const pt = (x: number, y: number): Pt => ({ x, y });
const square = rectangle(0, 0, 4_000_000, 3_000_000);
/** An L: a 4 x 3 m room with a 1 x 1 m corner taken out at the bottom right. */
const ell = [
  pt(0, 0),
  pt(4_000_000, 0),
  pt(4_000_000, 2_000_000),
  pt(3_000_000, 2_000_000),
  pt(3_000_000, 3_000_000),
  pt(0, 3_000_000),
];

describe("areas", () => {
  it("are exact, and positive whichever way the outline runs", () => {
    expect(areaUm2(square)).toBe(12_000_000_000_000n);
    expect(areaUm2([...square].reverse())).toBe(12_000_000_000_000n);
    expect(areaUm2(ell)).toBe(11_000_000_000_000n);
    expect(signedArea2(square) > 0n).toBe(true); // clockwise on a picture
    expect(signedArea2([...square].reverse()) < 0n).toBe(true);
    // Half a square micrometre is rounded up.
    expect(areaUm2([pt(0, 0), pt(1, 0), pt(0, 1)])).toBe(1n);
    expect(areaUm2([])).toBe(0n);
  });

  it("stay exact where ordinary numbers would not", () => {
    const side = 1_000_000_000;
    expect(areaUm2(rectangle(0, 0, side, side - 1))).toBe(999_999_999_000_000_000n);
  });
});

describe("what is wrong with an outline", () => {
  it("is nothing for a plain shape, also one with a dent", () => {
    expect(polygonProblems(square)).toEqual([]);
    expect(polygonProblems(ell)).toEqual([]);
    expect(polygonProblems([pt(0, 0), pt(10, 0), pt(0, 10)])).toEqual([]);
  });

  it("names too few points, a point twice, no area, and an outline that crosses itself", () => {
    expect(polygonProblems([pt(0, 0), pt(1, 1)])).toEqual(["too_few_points"]);
    expect(polygonProblems([pt(0, 0), pt(10, 0), pt(20, 0)])).toEqual(["no_area", "crosses_itself"]);
    // A bow tie; an even one also has no area left, its two halves cancelling.
    expect(polygonProblems([pt(0, 0), pt(10, 10), pt(10, 0), pt(0, 4)])).toEqual(["crosses_itself"]);
    expect(polygonProblems([pt(0, 0), pt(10, 10), pt(10, 0), pt(0, 10)])).toEqual([
      "no_area",
      "crosses_itself",
    ]);
    // A spike: out along a line and back along it.
    expect(polygonProblems([pt(0, 0), pt(10, 0), pt(10, 10), pt(10, 4), pt(0, 10)])).toContain(
      "crosses_itself",
    );
    expect(polygonProblems([pt(0, 0), pt(10, 0), pt(10, 10), pt(10, 0), pt(0, 10)])).toEqual(
      expect.arrayContaining(["repeated_point", "crosses_itself"]),
    );
    // Two squares that meet at one corner.
    expect(
      polygonProblems([pt(0, 0), pt(5, 0), pt(5, 5), pt(10, 5), pt(10, 10), pt(5, 10), pt(5, 5), pt(0, 5)]),
    ).toEqual(expect.arrayContaining(["repeated_point", "crosses_itself"]));
  });
});

describe("an outline in its tidy form", () => {
  it("runs clockwise from its top left point, without points in the middle of a straight run", () => {
    const untidy = [pt(4, 3), pt(4, 0), pt(2, 0), pt(0, 0), pt(0, 0), pt(0, 3)];
    expect(normalise(untidy)).toEqual([pt(0, 0), pt(4, 0), pt(4, 3), pt(0, 3)]);
    expect(normalise(square)).toEqual(square);
    // The top-most point comes first, and of those the left-most.
    expect(normalise([pt(5, 5), pt(0, 10), pt(5, 0), pt(10, 10)])[0]).toEqual(pt(5, 0));
    // A triangle keeps its three points.
    expect(normalise([pt(0, 0), pt(0, 10), pt(10, 0)])).toEqual([pt(0, 0), pt(10, 0), pt(0, 10)]);
    expect(normalise([])).toEqual([]);
  });
});

describe("where a point is", () => {
  it("is inside, on the outline (which counts), or outside", () => {
    expect(contains(ell, pt(1_000_000, 1_000_000))).toBe(true);
    expect(contains(ell, pt(3_500_000, 2_500_000))).toBe(false); // in the corner that was taken out
    expect(contains(ell, pt(3_500_000, 1_000_000))).toBe(true);
    expect(contains(ell, pt(4_000_000, 1_000_000))).toBe(true); // on a side
    expect(contains(ell, pt(0, 0))).toBe(true); // on a corner
    expect(contains(ell, pt(-1, 0))).toBe(false);
    expect(contains(ell, pt(5_000_000, 2_000_000))).toBe(false); // level with a corner, outside
    expect(contains(ell, pt(2_000_000, 3_000_001))).toBe(false);
    // The same whichever way the outline runs.
    expect(contains([...ell].reverse(), pt(1_000_000, 1_000_000))).toBe(true);
    expect(contains([...ell].reverse(), pt(3_500_000, 2_500_000))).toBe(false);
  });

  it("is on a stretch or not, and on which side of a line", () => {
    expect(onSegment(pt(0, 0), pt(10, 10), pt(5, 5))).toBe(true);
    expect(onSegment(pt(0, 0), pt(10, 10), pt(11, 11))).toBe(false);
    expect(onSegment(pt(0, 0), pt(10, 10), pt(5, 6))).toBe(false);
    expect(cross(pt(0, 0), pt(10, 0), pt(5, 5)) > 0n).toBe(true); // below the line on a picture: to its right
    expect(cross(pt(0, 0), pt(10, 0), pt(5, -5)) < 0n).toBe(true);
  });
});

describe("stretches", () => {
  it("meet when they cross or touch, and cross only when each passes through the other", () => {
    expect(segmentsMeet(pt(0, 0), pt(10, 10), pt(0, 10), pt(10, 0))).toBe(true);
    expect(segmentsCross(pt(0, 0), pt(10, 10), pt(0, 10), pt(10, 0))).toBe(true);
    // A T: they touch, they do not cross.
    expect(segmentsMeet(pt(0, 0), pt(10, 0), pt(5, 0), pt(5, 10))).toBe(true);
    expect(segmentsCross(pt(0, 0), pt(10, 0), pt(5, 0), pt(5, 10))).toBe(false);
    expect(segmentsMeet(pt(5, 0), pt(5, 10), pt(0, 0), pt(10, 0))).toBe(true);
    // Along the same line, over each other; and along it, apart.
    expect(segmentsMeet(pt(0, 0), pt(10, 0), pt(5, 0), pt(15, 0))).toBe(true);
    expect(segmentsMeet(pt(5, 0), pt(15, 0), pt(0, 0), pt(10, 0))).toBe(true);
    expect(segmentsMeet(pt(0, 0), pt(10, 0), pt(11, 0), pt(15, 0))).toBe(false);
    expect(segmentsMeet(pt(0, 0), pt(10, 0), pt(0, 5), pt(10, 5))).toBe(false);
    expect(segmentsMeet(pt(0, 0), pt(10, 0), pt(20, -5), pt(20, 5))).toBe(false);
  });
});

describe("boxes and middles", () => {
  it("are what they say", () => {
    expect(bounds(ell)).toEqual({ minX: 0, minY: 0, maxX: 4_000_000, maxY: 3_000_000 });
    expect(() => bounds([])).toThrow(RangeError);
    expect(distance(pt(0, 0), pt(3_000, 4_000))).toBe(5_000);
    expect(centre(square)).toEqual({ x: 2_000_000, y: 1_500_000 });
    expect(() => centre([])).toThrow(RangeError);
    expect(rectangle(1, 2, 3, 4)).toEqual([pt(1, 2), pt(4, 2), pt(4, 6), pt(1, 6)]);
  });
});

describe("shapes over and inside each other", () => {
  const a = rectangle(0, 0, 1_000_000, 600_000);
  it("overlap when they share floor, not when they only touch", () => {
    expect(convexOverlap(a, rectangle(500_000, 300_000, 1_000_000, 600_000))).toBe(true);
    expect(convexOverlap(a, rectangle(1_000_000, 0, 1_000_000, 600_000))).toBe(false); // side by side
    expect(convexOverlap(a, rectangle(999_999, 0, 1_000_000, 600_000))).toBe(false); // a micrometre of rounding
    expect(convexOverlap(a, rectangle(999_990, 0, 1_000_000, 600_000))).toBe(true);
    expect(convexOverlap(a, rectangle(2_000_000, 0, 10, 10))).toBe(false);
    // Turned shapes: a diamond over the box's corner, and one that only comes near it.
    const diamond = (cx: number, cy: number, r: number): Pt[] => [
      pt(cx, cy - r),
      pt(cx + r, cy),
      pt(cx, cy + r),
      pt(cx - r, cy),
    ];
    expect(convexOverlap(a, diamond(1_000_000, 600_000, 200_000))).toBe(true);
    expect(convexOverlap(a, diamond(1_150_000, 750_000, 200_000))).toBe(false);
    // A point given twice in a shape is passed over.
    expect(convexOverlap([...a, pt(0, 600_000)], rectangle(10, 10, 100, 100))).toBe(true);
  });

  it("is inside when all of it is, flush against the outline included", () => {
    expect(convexInside(rectangle(0, 0, 1_000_000, 600_000), square)).toBe(true); // flush in the corner
    expect(convexInside(rectangle(3_500_000, 0, 1_000_000, 600_000), square)).toBe(false); // sticks out
    expect(convexInside(rectangle(-1, 0, 1_000_000, 600_000), square)).toBe(true); // a micrometre of rounding
    expect(convexInside(rectangle(-10, 0, 1_000_000, 600_000), square)).toBe(false);
    // Corners inside, but it bridges the corner that was taken out of the L.
    expect(
      convexInside(
        [
          pt(2_500_000, 2_500_000),
          pt(3_500_000, 1_500_000),
          pt(3_600_000, 1_600_000),
          pt(2_600_000, 2_600_000),
        ],
        ell,
      ),
    ).toBe(false);
    // A shape of one point is where that point is.
    expect(convexInside([pt(5, 5)], square)).toBe(true);
  });
});
