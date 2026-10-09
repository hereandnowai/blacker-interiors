import { describe, expect, it } from "vitest";
import { assignmentSchema, DEFAULT_ASSIGNMENT, matchAssignmentRule } from "../src/crm.js";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";

describe("assignmentSchema", () => {
  it("accepts rules by source and by area, and a round of people", () => {
    const parsed = assignmentSchema.parse({
      rules: [
        { field: "source", value: "referral", userId: A },
        { field: "city", value: "  Coimbatore ", userId: B },
        { field: "locality", value: "Anna Nagar", userId: C },
      ],
      roundRobin: [A, B],
    });
    expect(parsed.rules[1]?.value).toBe("Coimbatore");
    expect(assignmentSchema.parse(DEFAULT_ASSIGNMENT)).toEqual({ rules: [], roundRobin: [] });
  });

  it("rejects unknown sources and fields, empty values, repeated people and extra keys", () => {
    const bad = (value: unknown): boolean => !assignmentSchema.safeParse(value).success;
    expect(bad({ rules: [{ field: "source", value: "billboard", userId: A }], roundRobin: [] })).toBe(true);
    expect(bad({ rules: [{ field: "budget", value: "x", userId: A }], roundRobin: [] })).toBe(true);
    expect(bad({ rules: [{ field: "city", value: "   ", userId: A }], roundRobin: [] })).toBe(true);
    expect(bad({ rules: [{ field: "city", value: "Chennai", userId: "nobody" }], roundRobin: [] })).toBe(
      true,
    );
    expect(bad({ rules: [], roundRobin: [A, A] })).toBe(true);
    expect(bad({ rules: [], roundRobin: [], mode: "random" })).toBe(true);
    expect(bad({ rules: [] })).toBe(true);
  });
});

describe("matchAssignmentRule", () => {
  const rules = assignmentSchema.parse({
    rules: [
      { field: "locality", value: "Anna Nagar", userId: C },
      { field: "city", value: "Coimbatore", userId: B },
      { field: "source", value: "referral", userId: A },
    ],
    roundRobin: [],
  }).rules;
  const everyone = new Set([A, B, C]);

  it("takes the first rule that fits, comparing places without regard to case or spaces", () => {
    expect(matchAssignmentRule(rules, { source: "website", city: "COIMBATORE " }, everyone)).toBe(B);
    expect(matchAssignmentRule(rules, { source: "referral", city: "Chennai" }, everyone)).toBe(A);
    // Both the locality and the source rule fit: the one listed first wins.
    expect(
      matchAssignmentRule(rules, { source: "referral", city: "Chennai", locality: "anna nagar" }, everyone),
    ).toBe(C);
  });

  it("finds nothing when no rule fits or the lead has no place", () => {
    expect(matchAssignmentRule(rules, { source: "website", city: "Madurai" }, everyone)).toBeNull();
    expect(
      matchAssignmentRule(rules, { source: "website", city: null, locality: null }, everyone),
    ).toBeNull();
    expect(matchAssignmentRule([], { source: "referral" }, everyone)).toBeNull();
  });

  it("skips a rule whose person can no longer take leads and falls through to the next", () => {
    const withoutC = new Set([A, B]);
    expect(
      matchAssignmentRule(rules, { source: "referral", city: "Chennai", locality: "Anna Nagar" }, withoutC),
    ).toBe(A);
    expect(matchAssignmentRule(rules, { source: "website", locality: "Anna Nagar" }, withoutC)).toBeNull();
  });
});

describe("scoring settings", () => {
  it("accepts the defaults and typical bands, and names the levels", async () => {
    const { DEFAULT_SCORING, scoreLevel, scoringSchema } = await import("../src/crm.js");
    expect(scoringSchema.parse(DEFAULT_SCORING)).toEqual(DEFAULT_SCORING);
    expect(
      scoringSchema.safeParse({
        ...DEFAULT_SCORING,
        budgetBands: [
          { fromMinor: 50_000_000, points: 10 },
          { fromMinor: 150_000_000, points: 20 },
        ],
        sources: { referral: 40 },
      }).success,
    ).toBe(true);
    expect([0, 29, 30, 59, 60, 100].map(scoreLevel)).toEqual(["cold", "cold", "warm", "warm", "hot", "hot"]);
  });

  it("rejects points outside 0 to 100, unknown sources, repeated bands and extra keys", async () => {
    const { DEFAULT_SCORING, scoringSchema } = await import("../src/crm.js");
    const bad = (over: Record<string, unknown>): boolean =>
      !scoringSchema.safeParse({ ...DEFAULT_SCORING, ...over }).success;
    expect(bad({ respondedInTime: 101 })).toBe(true);
    expect(bad({ siteVisitDone: -1 })).toBe(true);
    expect(bad({ siteVisitDone: 2.5 })).toBe(true);
    expect(bad({ sources: { billboard: 10 } })).toBe(true);
    expect(
      bad({
        budgetBands: [
          { fromMinor: 1, points: 5 },
          { fromMinor: 1, points: 9 },
        ],
      }),
    ).toBe(true);
    expect(bad({ budgetBands: [{ fromMinor: -1, points: 5 }] })).toBe(true);
    expect(bad({ budgetBands: [{ fromMinor: 10.5, points: 5 }] })).toBe(true);
    expect(bad({ bonus: 5 })).toBe(true);
  });
});

describe("source costs", () => {
  it("shares a cost over a count in whole minor units, rounding half up, and never divides by zero", async () => {
    const { costPerUnit, sourceCostsSchema } = await import("../src/crm.js");
    expect(costPerUnit(1_000_000, 4)).toBe(250_000);
    expect(costPerUnit(100, 3)).toBe(33);
    expect(costPerUnit(200, 3)).toBe(67);
    expect(costPerUnit(5, 2)).toBe(3); // 2.5 rounds up
    expect(costPerUnit(0, 7)).toBe(0);
    expect(costPerUnit(9_007_199_254_740_991, 2)).toBe(4_503_599_627_370_496);
    for (const [cost, count] of [
      [100, 0],
      [100, -1],
      [-1, 2],
      [1.5, 2],
      [100, 1.5],
    ] as const)
      expect(costPerUnit(cost, count)).toBeNull();
    expect(sourceCostsSchema.safeParse({ meta_ads: 2_500_000, referral: 0 }).success).toBe(true);
    expect(sourceCostsSchema.safeParse({ billboard: 1 }).success).toBe(false);
    expect(sourceCostsSchema.safeParse({ meta_ads: 10.5 }).success).toBe(false);
    expect(sourceCostsSchema.safeParse({ meta_ads: -1 }).success).toBe(false);
  });
});

describe("public form settings", () => {
  it("is off by default and accepts plain website origins only", async () => {
    const { captureSchema, DEFAULT_CAPTURE } = await import("../src/crm.js");
    expect(DEFAULT_CAPTURE).toEqual({ enabled: false, embedOrigins: [] });
    const ok = (embedOrigins: string[]): boolean =>
      captureSchema.safeParse({ enabled: true, embedOrigins }).success;
    expect(ok(["https://www.example.com", "https://example.com:8443", "http://localhost:3000"])).toBe(true);
    for (const bad of [
      "www.example.com",
      "https://www.example.com/",
      "https://www.example.com/contact",
      "https://WWW.Example.com",
      "ftp://example.com",
      "https://*.example.com",
      "javascript:alert(1)",
      "",
    ])
      expect(ok([bad])).toBe(false);
    expect(ok(["https://a.example", "https://a.example"])).toBe(false);
    expect(captureSchema.safeParse({ enabled: "yes", embedOrigins: [] }).success).toBe(false);
    expect(captureSchema.safeParse({ enabled: true, embedOrigins: [], captchaKey: "x" }).success).toBe(false);
  });
});
