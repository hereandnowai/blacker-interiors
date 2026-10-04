import { z } from "zod";
import { assertOneLevelHostnames } from "./hostnames.js";

const hostLabel = z
  .string()
  .regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/, "a single DNS label (one level below the base domain)");

const bool = z
  .enum(["true", "false"])
  .default("false")
  .transform((v) => v === "true");

/**
 * Environment schema shared by web, api and worker. Validated once at process start; the process exits on failure.
 * Hostnames are assembled from labels + base domain so nothing is hardcoded (PRD 5, CLAUDE.md Domains).
 */
export const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "staging", "production"]).default("development"),
    DEPLOY_STAGE: z.enum(["pilot", "production"]).default("pilot"),

    PLATFORM_BASE_DOMAIN: z.string().min(3),
    PLATFORM_HOST_LABEL: hostLabel.default("designos"),
    STAGING_HOST_LABEL: hostLabel.default("designos-staging"),
    AUTH_HOST_LABEL: hostLabel.default("designos-auth"),
    CUSTOMER_FALLBACK_HOST_LABEL: hostLabel.default("customers"),

    DATABASE_URL_APP: z.url(),
    DATABASE_URL_PLATFORM: z.url(),
    DATABASE_URL_OWNER: z.url().optional(),
    VALKEY_URL: z.url(),

    S3_ENDPOINT: z.url(),
    S3_REGION: z.string().default("us-east-1"),
    S3_BUCKET: z.string().min(1),
    S3_ACCESS_KEY_ID: z.string().min(1),
    S3_SECRET_ACCESS_KEY: z.string().min(1),

    KEYCLOAK_REALM: z.string().default("designos"),
    KEYCLOAK_CLIENT_ID: z.string().default("designos-web"),
    KEYCLOAK_CLIENT_SECRET: z.string().min(1).optional(),

    OTEL_EXPORTER_OTLP_ENDPOINT: z.url().optional(),
    GLITCHTIP_DSN: z.url().optional(),

    API_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
    /** Comma-separated extra hosts treated as the platform domain (local development only, e.g. localhost:3001). */
    EXTRA_PLATFORM_HOSTS: z
      .string()
      .default("")
      .transform((s) =>
        s
          .split(",")
          .map((h) => h.trim().toLowerCase())
          .filter(Boolean),
      ),
    TENANT_CACHE_TTL_SECONDS: z.coerce.number().int().min(0).max(3600).default(60),

    AI_ENABLED: bool,
    AI_STUDIO_EXCLUDED_COUNTRIES: z
      .string()
      .default(
        "AT,BE,BG,HR,CY,CZ,DK,EE,FI,FR,DE,GR,HU,IE,IT,LV,LT,LU,MT,NL,PL,PT,RO,SK,SI,ES,SE,IS,LI,NO,CH,GB,GI,GG,JE,IM,XX,T1",
      )
      .transform((s) =>
        s
          .split(",")
          .map((c) => c.trim().toUpperCase())
          .filter(Boolean),
      ),
    LANGSMITH_TRACING: z.literal("false").default("false"),
  })
  .transform((e) => {
    const base = e.PLATFORM_BASE_DOMAIN.toLowerCase();
    const hosts = {
      platform: `${e.PLATFORM_HOST_LABEL}.${base}`,
      staging: `${e.STAGING_HOST_LABEL}.${base}`,
      auth: `${e.AUTH_HOST_LABEL}.${base}`,
      customerFallback: `${e.CUSTOMER_FALLBACK_HOST_LABEL}.${base}`,
    } as const;
    assertOneLevelHostnames(base, Object.values(hosts));
    return { ...e, hosts };
  });

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("\n  ");
    throw new Error(`Invalid environment:\n  ${issues}`);
  }
  return parsed.data;
}
