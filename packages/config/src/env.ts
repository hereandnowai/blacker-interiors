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
    /** Public realm URL used as the expected `iss`. Defaults to https://<auth host>/realms/<realm>. */
    KEYCLOAK_ISSUER: z.url().optional(),
    /** Where the API fetches signing keys (internal URL in production). Defaults to <issuer>/protocol/openid-connect/certs. */
    KEYCLOAK_JWKS_URI: z.url().optional(),
    KEYCLOAK_AUDIENCE: z.string().default("designos-api"),
    /** Clients allowed to obtain tokens for the API. Production: designos-web only. */
    KEYCLOAK_ALLOWED_AZP: z
      .string()
      .default("designos-web")
      .transform((s) =>
        s
          .split(",")
          .map((c) => c.trim())
          .filter(Boolean),
      ),

    OTEL_EXPORTER_OTLP_ENDPOINT: z.url().optional(),
    /** Bearer token required to scrape /metrics. Without it only private network addresses may scrape. */
    METRICS_TOKEN: z.string().min(16).optional(),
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

    /**
     * Map tiles (PRD 4.5 Maps). `http` asks a tile server (OpenStreetMap's, or a self-hosted one), `mock` serves blank
     * tiles for tests, `off` leaves the map out and the app shows the address text only.
     */
    MAP_TILES_PROVIDER: z.enum(["off", "mock", "http"]).default("off"),
    /** Tile address with `{z}`, `{x}` and `{y}`. Needed for `http`. */
    MAP_TILES_URL: z.string().optional(),
    MAP_TILES_ATTRIBUTION: z.string().min(1).max(200).default("© OpenStreetMap contributors"),
    /** Tiles one workspace may fetch from the tile server in a day; tiles already cached do not count. */
    MAP_TILES_DAILY_CAP: z.coerce.number().int().min(0).max(1_000_000).default(3_000),

    /** Where people open the app, for links in e-mails. Defaults to https://<platform host>. */
    PUBLIC_URL: z.url().optional(),

    /**
     * E-mail (PRD M15). `smtp` sends through the free transactional relay and, when that is used up or unreachable,
     * through the fallback mailbox if one is set; `mock` keeps messages in memory (tests, development); `off` sends
     * nothing and people rely on the in-app notifications.
     */
    EMAIL_PROVIDER: z.enum(["off", "mock", "smtp"]).default("off"),
    /** The sender address. Needed unless e-mail is off. */
    EMAIL_FROM: z.email().optional(),
    /** Messages the relay carries in a day for the whole installation (Brevo's free tier: 300). */
    EMAIL_DAILY_CAP: z.coerce.number().int().min(0).max(100_000).default(300),
    /** Messages one workspace may send in a day, so that one workspace cannot use up everyone's allowance. */
    EMAIL_TENANT_DAILY_CAP: z.coerce.number().int().min(0).max(100_000).default(100),
    SMTP_HOST: z.string().min(1).optional(),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
    SMTP_USER: z.string().min(1).optional(),
    SMTP_PASSWORD: z.string().min(1).optional(),
    /** The fallback mailbox (for example Gmail). It can only send as itself, hence its own sender address. */
    SMTP_FALLBACK_HOST: z.string().min(1).optional(),
    SMTP_FALLBACK_PORT: z.coerce.number().int().min(1).max(65535).default(465),
    SMTP_FALLBACK_USER: z.string().min(1).optional(),
    SMTP_FALLBACK_PASSWORD: z.string().min(1).optional(),
    EMAIL_FALLBACK_FROM: z.email().optional(),
    EMAIL_FALLBACK_DAILY_CAP: z.coerce.number().int().min(0).max(100_000).default(100),

    /**
     * Web push (PRD M15). `webpush` sends through the browsers' own push services, signed with the VAPID keys;
     * `mock` keeps messages in memory (tests, development); `off` sends nothing.
     */
    PUSH_PROVIDER: z.enum(["off", "mock", "webpush"]).default("off"),
    /** The VAPID key pair (base64url). The public half is given to browsers; the private half is a secret. */
    VAPID_PUBLIC_KEY: z
      .string()
      .regex(/^[A-Za-z0-9_-]{80,100}$/)
      .optional(),
    VAPID_PRIVATE_KEY: z
      .string()
      .regex(/^[A-Za-z0-9_-]{40,50}$/)
      .optional(),
    /** Who the push services may contact about this sender: a `mailto:` or https address. */
    VAPID_SUBJECT: z
      .string()
      .regex(/^(mailto:.+@.+|https:\/\/.+)$/)
      .optional(),
    /** Push services a subscription may point at (host names, comma-separated). Empty: the well-known ones. */
    PUSH_ALLOWED_HOSTS: z
      .string()
      .default("")
      .transform((s) =>
        s
          .split(",")
          .map((h) => h.trim().toLowerCase())
          .filter(Boolean),
      ),

    /**
     * Photo-like renders (ADR-0013). `blender` starts the Blender that `BLENDER_BIN` names as a separate program;
     * `mock` answers at once with a small picture (tests, development); `off` makes none, and the pages say so.
     */
    RENDER_PROVIDER: z.enum(["off", "mock", "blender"]).default("off"),
    /**
     * The Blender to start. Only the worker that takes the `render` queue needs it: the API, and a worker
     * without Blender, are told that rendering is on without having the program.
     */
    BLENDER_BIN: z.string().min(1).optional(),
    /** How long one render may take, and how many processor threads Blender may use (0 leaves it to Blender). */
    RENDER_TIMEOUT_SECONDS: z.coerce.number().int().min(10).max(3_600).default(600),
    RENDER_THREADS: z.coerce.number().int().min(0).max(64).default(4),
    /** How many drafts and how many final renders a workspace may ask for in a day (PV-Q2). */
    RENDER_DRAFT_DAILY_CAP: z.coerce.number().int().min(0).max(10_000).default(60),
    RENDER_FINAL_DAILY_CAP: z.coerce.number().int().min(0).max(10_000).default(20),
    /**
     * Who reads the text of a floor plan's picture to find what is personal on it (ADR-0011): `tesseract` is the
     * OCR engine installed with the app, on this machine; `mock` reads nothing (tests); `off` covers no plan, and
     * then no plan picture can be sent to AI at all.
     */
    OCR_PROVIDER: z.enum(["off", "mock", "tesseract"]).default("tesseract"),
    /**
     * What the Python AI worker shows the API to be let in (`/internal/ai`). Without it those addresses do not
     * exist. A long random text, the same in the worker's settings; it is not a provider's key.
     */
    AI_WORKER_TOKEN: z.string().min(32).max(200).optional(),
    /**
     * How many jobs of each task a workspace may have answered in a calendar month (UTC). They only ration what the
     * free tiers allow; at the cap the task goes on by hand (PRD 7.6). An answer taken from an earlier one is free.
     */
    AI_FLOORPLAN_MONTHLY_CAP: z.coerce.number().int().min(0).max(100_000).default(60),
    AI_TEXT_MONTHLY_CAP: z.coerce.number().int().min(0).max(100_000).default(300),
    AI_MODERATION_MONTHLY_CAP: z.coerce.number().int().min(0).max(100_000).default(600),
    /**
     * How many calls a day (UTC) the whole installation may make to each provider with the platform's one account
     * there. Set them below what the provider's console shows for the free tier.
     */
    AI_GROQ_DAILY_CALLS: z.coerce.number().int().min(0).max(1_000_000).default(800),
    AI_GOOGLE_DAILY_CALLS: z.coerce.number().int().min(0).max(1_000_000).default(800),
    /** Where the prompt files are, when not in `packages/ai/prompts` (tests). */
    AI_PROMPTS_DIR: z.string().min(1).optional(),
    /**
     * Which queues this worker takes work from (comma-separated). The worker beside Blender takes `render` only;
     * a worker without Blender must not take it.
     */
    WORKER_QUEUES: z
      .string()
      .default("default,render")
      .transform((s) =>
        s
          .split(",")
          .map((q) => q.trim())
          .filter(Boolean),
      ),
  })
  .refine((e) => e.MAP_TILES_PROVIDER !== "http" || Boolean(e.MAP_TILES_URL), {
    message: "MAP_TILES_URL is required when MAP_TILES_PROVIDER is http",
    path: ["MAP_TILES_URL"],
  })
  .refine((e) => e.EMAIL_PROVIDER === "off" || Boolean(e.EMAIL_FROM), {
    message: "EMAIL_FROM is required unless EMAIL_PROVIDER is off",
    path: ["EMAIL_FROM"],
  })
  .refine(
    (e) =>
      e.PUSH_PROVIDER !== "webpush" || Boolean(e.VAPID_PUBLIC_KEY && e.VAPID_PRIVATE_KEY && e.VAPID_SUBJECT),
    {
      message:
        "VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT are required when PUSH_PROVIDER is webpush",
      path: ["VAPID_PUBLIC_KEY"],
    },
  )
  .refine((e) => e.EMAIL_PROVIDER !== "smtp" || Boolean(e.SMTP_HOST), {
    message: "SMTP_HOST is required when EMAIL_PROVIDER is smtp",
    path: ["SMTP_HOST"],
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
    const issuer = e.KEYCLOAK_ISSUER ?? `https://${hosts.auth}/realms/${e.KEYCLOAK_REALM}`;
    const keycloak = {
      issuer,
      jwksUri: e.KEYCLOAK_JWKS_URI ?? `${issuer}/protocol/openid-connect/certs`,
      audience: e.KEYCLOAK_AUDIENCE,
      allowedAuthorizedParties: e.KEYCLOAK_ALLOWED_AZP,
    } as const;
    const publicUrl = (e.PUBLIC_URL ?? `https://${hosts.platform}`).replace(/\/+$/, "");
    return { ...e, hosts, keycloak, publicUrl };
  });

export type Env = z.infer<typeof envSchema>;

/**
 * An empty value means "not set": compose files pass `${NAME:-}` for optional settings, which arrives as an empty
 * string and would otherwise be refused by a field that expects, say, an address.
 */
export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const set = Object.fromEntries(Object.entries(source).filter(([, value]) => value !== ""));
  const parsed = envSchema.safeParse(set);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("\n  ");
    throw new Error(`Invalid environment:\n  ${issues}`);
  }
  return parsed.data;
}
