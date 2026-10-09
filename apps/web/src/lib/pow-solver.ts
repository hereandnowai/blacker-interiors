/**
 * The browser's half of the form captcha (see `packages/auth/src/proof-of-work.ts`): try numbers until one gives the
 * hash the server asked for. It runs in the page while the visitor fills in the form, pausing regularly so that typing
 * stays smooth. Needs `crypto.subtle`, which browsers offer on https pages (and on localhost).
 */
export interface PowChallenge {
  algorithm: "SHA-256";
  challenge: string;
  salt: string;
  signature: string;
  maxNumber: number;
}

const hex = (buffer: ArrayBuffer): string =>
  Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, "0")).join("");

export async function solvePow(challenge: PowChallenge, signal?: AbortSignal): Promise<string> {
  const encoder = new TextEncoder();
  for (let number = 0; number <= challenge.maxNumber; number += 1) {
    if (signal?.aborted) throw new Error("aborted");
    const digest = await crypto.subtle.digest("SHA-256", encoder.encode(challenge.salt + String(number)));
    if (hex(digest) === challenge.challenge) {
      const { algorithm, salt, signature } = challenge;
      return btoa(JSON.stringify({ algorithm, challenge: challenge.challenge, number, salt, signature }));
    }
    // Hand the page back to the visitor now and then.
    if (number % 1_000 === 999) await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error("The challenge has no solution");
}
