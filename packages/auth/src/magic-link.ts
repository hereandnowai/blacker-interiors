import { createHash, randomBytes } from "node:crypto";

export const MAGIC_LINK_TTL_SECONDS = 15 * 60;

export interface MagicLinkRecord {
  id: string;
  tenantId: string;
  subject: string;
  purpose: string;
  host: string;
  expiresAt: Date;
}

/** Implemented by @designos/db (createMagicLinkStore). `consume` must be one atomic single-use operation. */
export interface MagicLinkStore {
  insert(r: {
    tokenHash: string;
    subject: string;
    purpose: string;
    host: string;
    expiresAt: Date;
  }): Promise<void>;
  consume(tokenHash: string, now: Date): Promise<MagicLinkRecord | null>;
  status(tokenHash: string, now: Date): Promise<"unknown" | "used" | "expired">;
}

export class MagicLinkError extends Error {
  constructor(
    readonly code: "invalid" | "expired" | "used" | "host_mismatch",
    message: string,
  ) {
    super(message);
  }
}

export const hashToken = (token: string): string => createHash("sha256").update(token, "utf8").digest("hex");

const normaliseHost = (h: string): string => h.trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");

/** 256 bits of randomness; only the SHA-256 hash is stored, so a database leak does not yield usable links. */
export async function issueMagicLink(
  store: MagicLinkStore,
  input: { subject: string; purpose: string; host: string; now?: Date; ttlSeconds?: number },
): Promise<{ token: string; expiresAt: Date }> {
  const now = input.now ?? new Date();
  const expiresAt = new Date(now.getTime() + (input.ttlSeconds ?? MAGIC_LINK_TTL_SECONDS) * 1000);
  const token = randomBytes(32).toString("base64url");
  await store.insert({
    tokenHash: hashToken(token),
    subject: input.subject,
    purpose: input.purpose,
    host: normaliseHost(input.host),
    expiresAt,
  });
  return { token, expiresAt };
}

/**
 * Consumes a link. It is burned on first presentation, even on the wrong host: a link shown to a different hostname
 * than it was issued for is treated as relayed or phished and can never be used afterwards.
 */
export async function consumeMagicLink(
  store: MagicLinkStore,
  input: { token: string; host: string; now?: Date },
): Promise<MagicLinkRecord> {
  const now = input.now ?? new Date();
  if (!/^[A-Za-z0-9_-]{43}$/.test(input.token)) throw new MagicLinkError("invalid", "Invalid link");
  const hash = hashToken(input.token);
  const record = await store.consume(hash, now);
  if (!record) {
    const status = await store.status(hash, now);
    if (status === "used") throw new MagicLinkError("used", "This link was already used");
    if (status === "expired") throw new MagicLinkError("expired", "This link has expired");
    throw new MagicLinkError("invalid", "Invalid link");
  }
  if (normaliseHost(record.host) !== normaliseHost(input.host))
    throw new MagicLinkError("host_mismatch", "Link was issued for a different address");
  return record;
}
