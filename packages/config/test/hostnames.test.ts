import { describe, expect, it } from "vitest";
import { assertOneLevelHostnames, hostnameDepth, isOneLevelBelow } from "../src/hostnames.js";

describe("hostnames", () => {
  it("accepts exactly one label below the base domain", () => {
    expect(isOneLevelBelow("designos.example.test", "example.test")).toBe(true);
    expect(isOneLevelBelow("Designos.Example.Test.", "example.test")).toBe(true);
  });
  it("rejects deeper, apex and foreign hostnames", () => {
    expect(isOneLevelBelow("a.b.example.test", "example.test")).toBe(false);
    expect(isOneLevelBelow("example.test", "example.test")).toBe(false);
    expect(isOneLevelBelow("designos.other.test", "example.test")).toBe(false);
  });
  it("reports depth and throws listing offenders", () => {
    expect(hostnameDepth("a.b.c")).toBe(3);
    expect(() => {
      assertOneLevelHostnames("example.test", ["ok.example.test", "x.y.example.test"]);
    }).toThrow(/x\.y\.example\.test/);
  });
});
