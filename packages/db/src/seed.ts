import {
  DEFAULT_ROLE_PERMISSIONS,
  DEFAULT_WORKING_CALENDAR,
  ROLE_KEYS,
  type WorkingCalendar,
} from "@designos/config";
import { createDb, type TenantTx } from "./client.js";
import { seedBlackerCatalogue } from "./seed-catalogue.js";
import {
  seedBlackerLetterhead,
  seedBlackerQuoteTemplate,
  seedBlackerReferenceQuote,
  seedStarterContractTemplate,
} from "./seed-reference.js";
import { WORKING_CALENDAR_KEY } from "./sla.js";

/**
 * Tamil Nadu public holidays that fall on the same date every year (Q25): New Year's Day, Republic Day, Tamil New
 * Year's Day, May Day, Independence Day, Gandhi Jayanti, Christmas. Festivals whose date moves (Pongal, Deepavali, Eid
 * and the others) are not guessed here: the workspace adds them each year under Settings, Working hours.
 */
const TAMIL_NADU_FIXED_HOLIDAYS = ["01-01", "01-26", "04-14", "05-01", "08-15", "10-02", "12-25"];
const BLACKER_CALENDAR: WorkingCalendar = {
  ...DEFAULT_WORKING_CALENDAR,
  holidays: TAMIL_NADU_FIXED_HOLIDAYS,
};

/** Dev and pilot seeds (idempotent). Emails use the reserved .example TLD; real users arrive through Keycloak. */
export const SEED_TENANTS = [
  {
    slug: "blacker",
    name: "Blacker Interiors",
    region: "IN",
    baseCurrency: "INR",
    defaultLocale: "en",
    locales: ["en", "ta"],
    lengthUnit: "ft",
    areaUnit: "sqft",
    timezone: "Asia/Kolkata",
    taxProfile: { regime: "in_gst", gstin: null, supplierState: "TN", defaultRatePct: 18, inclusive: false },
    status: "active",
    aiEnabled: true, // pilot: Blacker only until Groq confirms commercial use in writing (Q33)
    aiPolicy: "on",
    workingCalendar: BLACKER_CALENDAR as WorkingCalendar | null,
    users: [
      { email: "admin@blacker.example", name: "Blacker Admin", role: "owner_admin" },
      { email: "designer@blacker.example", name: "Blacker Designer", role: "designer" },
      { email: "estimator@blacker.example", name: "Blacker Estimator", role: "estimator" },
      { email: "sales@blacker.example", name: "Blacker Sales", role: "sales_manager" },
    ],
  },
  {
    slug: "test-interiors",
    name: "Test Interiors LLC",
    region: "AE",
    baseCurrency: "AED",
    defaultLocale: "ar",
    locales: ["ar", "en"],
    lengthUnit: "m",
    areaUnit: "sqm",
    timezone: "Asia/Dubai",
    taxProfile: { regime: "ae_vat", trn: null, defaultRatePct: 5, inclusive: false },
    status: "active",
    aiEnabled: false,
    aiPolicy: "off",
    workingCalendar: null as WorkingCalendar | null, // the platform default
    users: [
      { email: "admin@test-interiors.example", name: "Test Admin", role: "owner_admin" },
      { email: "sales@test-interiors.example", name: "Test Sales", role: "sales_manager" },
    ],
  },
] as const;

/** Users are keyed by email; `keycloak_sub` stays NULL until the first verified login links it (see 0004). */
async function upsertUser(tx: TenantTx, email: string, name: string): Promise<{ id: string }> {
  const existing = await tx.users.findFirst({
    where: { email: { equals: email, mode: "insensitive" } },
    select: { id: true },
  });
  return existing ?? tx.users.create({ data: { email, display_name: name }, select: { id: true } });
}

export async function seed(platformUrl: string): Promise<void> {
  const db = createDb({ appUrl: platformUrl, platformUrl });
  try {
    await db.asPlatform("seed dev and pilot tenants", async (tx) => {
      const superAdmin = await upsertUser(tx, "super@designos.example", "Platform Super Admin");
      await tx.platform_users.upsert({
        where: { user_id: superAdmin.id },
        update: {},
        create: { user_id: superAdmin.id, role: "super_admin" },
      });
      for (const t of SEED_TENANTS) {
        const tenant = await tx.tenants.upsert({
          where: { slug: t.slug },
          update: {},
          create: {
            slug: t.slug,
            name: t.name,
            region: t.region,
            base_currency: t.baseCurrency,
            default_locale: t.defaultLocale,
            locales: [...t.locales],
            length_unit: t.lengthUnit,
            area_unit: t.areaUnit,
            timezone: t.timezone,
            tax_profile: t.taxProfile,
            status: t.status,
            ai_enabled: t.aiEnabled,
            ai_policy: t.aiPolicy,
          },
        });
        // Only when the workspace has none: a calendar the workspace has edited is never overwritten.
        if (t.workingCalendar) {
          await tx.tenant_settings.upsert({
            where: { tenant_id_key: { tenant_id: tenant.id, key: WORKING_CALENDAR_KEY } },
            update: {},
            create: { tenant_id: tenant.id, key: WORKING_CALENDAR_KEY, value: t.workingCalendar },
          });
        }
        const roleIds = new Map<string, string>();
        for (const key of ROLE_KEYS) {
          const role = await tx.roles.upsert({
            where: { tenant_id_key: { tenant_id: tenant.id, key } },
            update: {},
            create: { tenant_id: tenant.id, key, name: key.replaceAll("_", " "), is_system: true },
          });
          roleIds.set(key, role.id);
          for (const permission of DEFAULT_ROLE_PERMISSIONS[key]) {
            await tx.role_permissions.upsert({
              where: { tenant_id_role_id_permission: { tenant_id: tenant.id, role_id: role.id, permission } },
              update: {},
              create: { tenant_id: tenant.id, role_id: role.id, permission },
            });
          }
        }
        // Blacker starts with the catalogue of its reference estimate (plan question P2-Q8).
        if (t.slug === "blacker") {
          await seedBlackerCatalogue(tx, tenant.id);
          await seedBlackerQuoteTemplate(tx, tenant.id);
          await seedBlackerLetterhead(tx, tenant.id);
          await seedBlackerReferenceQuote(tx, tenant.id);
          await seedStarterContractTemplate(tx, tenant.id);
        }
        for (const u of t.users) {
          const user = await upsertUser(tx, u.email, u.name);
          const roleId = roleIds.get(u.role);
          if (!roleId) throw new Error(`Unknown role ${u.role}`);
          await tx.memberships.upsert({
            where: { tenant_id_user_id: { tenant_id: tenant.id, user_id: user.id } },
            update: {},
            create: { tenant_id: tenant.id, user_id: user.id, role_id: roleId },
          });
        }
      }
    });
  } finally {
    await db.close();
  }
}

if (import.meta.url === `file://${process.argv[1] ?? ""}`) {
  const url = process.env.DATABASE_URL_PLATFORM;
  if (!url) throw new Error("DATABASE_URL_PLATFORM is required");
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_SEED !== "true") {
    throw new Error("Refusing to seed in production without ALLOW_SEED=true");
  }
  void seed(url).then(() => {
    console.log("seed complete");
  });
}
