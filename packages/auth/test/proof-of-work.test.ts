import { describe, expect, it } from "vitest";
import { createPowChallenge, solvePowChallenge, verifyPowSolution } from "../src/proof-of-work.js";

// Not a secret: a made-up value, long enough to be accepted as a key.
const key = "test-key-".repeat(4);
const now = new Date("2026-10-10T10:00:00Z");
const later = (seconds: number): Date => new Date(now.getTime() + seconds * 1000);
const tamper = (payload: string, change: (p: Record<string, unknown>) => void): string => {
  const p = JSON.parse(Buffer.from(payload, "base64").toString("utf8")) as Record<string, unknown>;
  change(p);
  return Buffer.from(JSON.stringify(p)).toString("base64");
};

describe("proof of work", () => {
  it("accepts the right answer once the work is done, until the challenge expires", () => {
    const challenge = createPowChallenge({ key, maxNumber: 2_000, now });
    expect(challenge).toMatchObject({ algorithm: "SHA-256", maxNumber: 2_000 });
    expect(challenge.salt).toMatch(/^[0-9a-f]{24}\?expires=\d+$/);
    const payload = solvePowChallenge(challenge);
    const verdict = verifyPowSolution(payload, { key, now: later(30) });
    expect(verdict).toEqual({ ok: true, id: challenge.signature, expiresAt: later(600) });
    expect(verifyPowSolution(payload, { key, now: later(599) }).ok).toBe(true);
    expect(verifyPowSolution(payload, { key, now: later(600) })).toEqual({ ok: false, reason: "expired" });
  });

  it("gives every challenge its own salt and identity", () => {
    const a = createPowChallenge({ key, maxNumber: 100, now });
    const b = createPowChallenge({ key, maxNumber: 100, now });
    expect(a.salt).not.toBe(b.salt);
    expect(a.signature).not.toBe(b.signature);
    expect(createPowChallenge({ key, maxNumber: 100, ttlSeconds: 60, now }).salt).toContain(
      `expires=${String(now.getTime() / 1000 + 60)}`,
    );
  });

  it("refuses a wrong answer, a forged or re-signed challenge, and a longer life", () => {
    const challenge = createPowChallenge({ key, maxNumber: 500, now });
    const payload = solvePowChallenge(challenge);
    const check = (p: string) => verifyPowSolution(p, { key, now });
    expect(check(tamper(payload, (p) => (p.number = (p.number as number) + 1)))).toEqual({
      ok: false,
      reason: "wrong_answer",
    });
    // Signed with another key: the work may be real, but this server never issued it.
    const foreign = solvePowChallenge(
      createPowChallenge({ key: "another-key-of-16-bytes!", maxNumber: 500, now }),
    );
    expect(check(foreign)).toEqual({ ok: false, reason: "bad_signature" });
    // Pushing the expiry out changes the salt, and with it the hash the signature covers.
    const stretched = tamper(payload, (p) => (p.salt = (p.salt as string).replace(/\d+$/, "99999999999")));
    expect(check(stretched).ok).toBe(false);
    expect(check(tamper(payload, (p) => (p.signature = "0".repeat(64))))).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("treats anything that is not a well-formed payload as malformed", () => {
    const payload = solvePowChallenge(createPowChallenge({ key, maxNumber: 50, now }));
    const check = (p: string) => verifyPowSolution(p, { key, now });
    const malformed = { ok: false, reason: "malformed" };
    expect(check("")).toEqual(malformed);
    expect(check("not base64 json")).toEqual(malformed);
    expect(check(Buffer.from("[1,2]").toString("base64"))).toEqual(malformed);
    expect(check(tamper(payload, (p) => (p.algorithm = "MD5")))).toEqual(malformed);
    expect(check(tamper(payload, (p) => (p.number = "7")))).toEqual(malformed);
    expect(check(tamper(payload, (p) => (p.number = -1)))).toEqual(malformed);
    expect(check(tamper(payload, (p) => (p.number = 1.5)))).toEqual(malformed);
    expect(check(tamper(payload, (p) => (p.challenge = "xyz")))).toEqual(malformed);
    expect(check(tamper(payload, (p) => (p.signature = "abc")))).toEqual(malformed);
    expect(check(tamper(payload, (p) => (p.salt = "no-expiry")))).toEqual(malformed);
    expect(check(tamper(payload, (p) => (p.salt = "a".repeat(200))))).toEqual(malformed);
    expect(check(tamper(payload, (p) => delete p.salt))).toEqual(malformed);
  });

  it("insists on a real key and a sensible amount of work", () => {
    expect(() => createPowChallenge({ key: "short" })).toThrow(/16 bytes/);
    expect(() => verifyPowSolution("x", { key: "short" })).toThrow(/16 bytes/);
    expect(() => createPowChallenge({ key, maxNumber: 0 })).toThrow(/maxNumber/);
    expect(() => createPowChallenge({ key, maxNumber: 1.5 })).toThrow(/maxNumber/);
    expect(() => createPowChallenge({ key, maxNumber: 10_000_001 })).toThrow(/maxNumber/);
    expect(createPowChallenge({ key }).maxNumber).toBe(50_000);
    expect(() =>
      solvePowChallenge({ ...createPowChallenge({ key, maxNumber: 10 }), challenge: "f".repeat(64) }),
    ).toThrow(/no solution/);
  });
});
