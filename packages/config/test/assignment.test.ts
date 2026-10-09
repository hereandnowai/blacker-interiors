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
