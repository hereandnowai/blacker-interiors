import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

/**
 * Self-hosted captcha for public forms (PRD 4.3), using the ALTCHA proof-of-work scheme: the server hands out a salt
 * and the SHA-256 of `salt + number` for a secret number below `maxNumber`, signed with a key only the server has. The
 * browser has to try numbers until it finds the one that gives that hash, which costs a moment of computing for a
 * person and real money for someone sending thousands of forms. No third party is involved and nothing is tracked.
 *
 * A solution proves work, not humanity, so callers pair it with a rate limit and use each solution once (`id`).
 */
export interface PowChallenge {
  algorithm: "SHA-256";
  challenge: string;
  salt: string;
  signature: string;
  maxNumber: number;
}

export interface PowOptions {
  /** The server's secret; at least 16 bytes. */
  key: string | Buffer;
  /** Upper bound of the secret number: the average work is half of it. */
  maxNumber?: number;
  ttlSeconds?: number;
  now?: Date;
}

export type PowVerdict =
  | {
      ok: true;
      /** Identifies this solution, so that it can be refused a second time. */ id: string;
      expiresAt: Date;
    }
  | { ok: false; reason: "malformed" | "expired" | "wrong_answer" | "bad_signature" };

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");
const sign = (key: string | Buffer, challenge: string): string =>
  createHmac("sha256", key).update(challenge).digest("hex");

function assertKey(key: string | Buffer): void {
  if (Buffer.byteLength(key) < 16) throw new Error("The proof-of-work key must be at least 16 bytes");
}

export function createPowChallenge(options: PowOptions): PowChallenge {
  assertKey(options.key);
  const maxNumber = options.maxNumber ?? 50_000;
  if (!Number.isInteger(maxNumber) || maxNumber < 1 || maxNumber > 10_000_000) {
    throw new Error("maxNumber must be a whole number between 1 and 10,000,000");
  }
  const expires = Math.floor((options.now ?? new Date()).getTime() / 1000) + (options.ttlSeconds ?? 600);
  // The expiry travels inside the salt, so it is covered by the signature and needs no storage.
  const salt = `${randomBytes(12).toString("hex")}?expires=${String(expires)}`;
  const challenge = sha256(salt + String(randomInt(maxNumber + 1)));
  return { algorithm: "SHA-256", challenge, salt, signature: sign(options.key, challenge), maxNumber };
}

/** `payload` is what the browser sends back: base64 of JSON with algorithm, challenge, number, salt and signature. */
export function verifyPowSolution(payload: string, options: Pick<PowOptions, "key" | "now">): PowVerdict {
  assertKey(options.key);
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(payload, "base64").toString("utf8"));
  } catch {
    return { ok: false, reason: "malformed" };
  }
  const p = (parsed && typeof parsed === "object" ? parsed : {}) as Record<string, unknown>;
  const { challenge, salt, signature, number } = p;
  if (
    p.algorithm !== "SHA-256" ||
    typeof challenge !== "string" ||
    typeof salt !== "string" ||
    typeof signature !== "string" ||
    typeof number !== "number" ||
    !Number.isInteger(number) ||
    number < 0 ||
    !/^[0-9a-f]{64}$/.test(challenge) ||
    !/^[0-9a-f]{64}$/.test(signature) ||
    salt.length > 80
  ) {
    return { ok: false, reason: "malformed" };
  }
  const expires = Number(/^[0-9a-f]{24}\?expires=(\d{1,12})$/.exec(salt)?.[1] ?? Number.NaN);
  if (!Number.isFinite(expires)) return { ok: false, reason: "malformed" };
  // The signature is checked first: nothing else about an unsigned payload is worth an answer.
  const expected = Buffer.from(sign(options.key, challenge), "hex");
  if (!timingSafeEqual(expected, Buffer.from(signature, "hex")))
    return { ok: false, reason: "bad_signature" };
  if (expires * 1000 <= (options.now ?? new Date()).getTime()) return { ok: false, reason: "expired" };
  if (sha256(salt + String(number)) !== challenge) return { ok: false, reason: "wrong_answer" };
  return { ok: true, id: signature, expiresAt: new Date(expires * 1000) };
}

/** Solves a challenge the way the browser does. For tests and tools; a real visitor's browser does this work. */
export function solvePowChallenge(challenge: PowChallenge): string {
  for (let number = 0; number <= challenge.maxNumber; number += 1) {
    if (sha256(challenge.salt + String(number)) === challenge.challenge) {
      const { algorithm, salt, signature } = challenge;
      return Buffer.from(
        JSON.stringify({ algorithm, challenge: challenge.challenge, number, salt, signature }),
      ).toString("base64");
    }
  }
  throw new Error("The challenge has no solution below maxNumber");
}
