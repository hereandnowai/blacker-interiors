import "server-only";
import { z } from "zod";

const schema = z.object({
  PUBLIC_URL: z.url(),
  API_INTERNAL_URL: z.url(),
  VALKEY_URL: z.url(),
  KEYCLOAK_ISSUER: z.url(),
  KEYCLOAK_CLIENT_ID: z.string().min(1).default("designos-web"),
  KEYCLOAK_CLIENT_SECRET: z.string().min(1),
  SESSION_SECRET: z.string().min(40),
  LEGAL_ENTITY_NAME: z.string().min(1).default("[legal entity name to be confirmed]"),
  LEGAL_ENTITY_ADDRESS: z.string().min(1).default("[address to be confirmed]"),
  LEGAL_CONTACT_EMAIL: z.string().min(1).default("[contact email to be confirmed]"),
  SESSION_IDLE_SECONDS: z.coerce.number().int().min(60).default(1800),
  SESSION_MAX_SECONDS: z.coerce.number().int().min(300).default(36000),
});

let cached: (z.infer<typeof schema> & { secureCookies: boolean; platformHost: string }) | undefined;

/** Validated once per server process; a bad configuration fails loudly at first use, never silently. */
export function env() {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    throw new Error(
      `Invalid web environment: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
    );
  }
  const url = new URL(parsed.data.PUBLIC_URL);
  cached = { ...parsed.data, secureCookies: url.protocol === "https:", platformHost: url.host };
  return cached;
}
