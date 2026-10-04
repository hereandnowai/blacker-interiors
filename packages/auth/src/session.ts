import { EncryptJWT, jwtDecrypt } from "jose";

/**
 * Encrypted, expiring session payloads for HttpOnly cookies (BFF pattern, ADR-0002). A256GCM with a 32-byte key.
 * The browser never sees access or refresh tokens: they live inside this sealed value, readable only by the server.
 */
export type SessionPayload = Record<string, string | number | boolean | null | undefined | string[]>;

const ISSUER = "designos:session";

export function parseSessionKey(base64: string): Uint8Array {
  const key = Buffer.from(base64, "base64");
  if (key.length !== 32) throw new Error("SESSION_SECRET must decode to exactly 32 bytes (base64)");
  return new Uint8Array(key);
}

export async function sealSession(
  payload: SessionPayload,
  key: Uint8Array,
  ttlSeconds: number,
  now = new Date(),
): Promise<string> {
  const iat = Math.floor(now.getTime() / 1000);
  return new EncryptJWT({ ...payload })
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .setIssuer(ISSUER)
    .setIssuedAt(iat)
    .setExpirationTime(iat + ttlSeconds)
    .encrypt(key);
}

/** Returns null for tampered, expired or foreign values; callers treat that as "not signed in". */
export async function unsealSession(
  value: string,
  key: Uint8Array,
  now = new Date(),
): Promise<SessionPayload | null> {
  try {
    const { payload } = await jwtDecrypt(value, key, {
      issuer: ISSUER,
      currentDate: now,
      keyManagementAlgorithms: ["dir"],
      contentEncryptionAlgorithms: ["A256GCM"],
    });
    const rest: Record<string, unknown> = { ...payload };
    for (const registered of ["iss", "iat", "exp"]) Reflect.deleteProperty(rest, registered);
    return rest as SessionPayload;
  } catch {
    return null;
  }
}
