import { randomBytes } from "node:crypto";
import { captureSchema, DEFAULT_CAPTURE, type CaptureSettings } from "@designos/config";
import { assertUuid, type TenantTx } from "./client.js";

/**
 * Public lead capture (Phase 1 S6): whether a tenant's enquiry form is on, which websites may embed it, and the key
 * that signs its captcha challenges. All three are tenant settings; row-level security scopes them to the tenant.
 */
export const CAPTURE_KEY = "capture.form";
const CAPTCHA_KEY = "capture.captcha_key";

/** A stored value that no longer passes validation is ignored in favour of "off". */
export async function captureSettings(tx: TenantTx): Promise<CaptureSettings> {
  const row = await tx.tenant_settings.findFirst({ where: { key: CAPTURE_KEY }, select: { value: true } });
  const parsed = captureSchema.safeParse(row?.value);
  return parsed.success ? parsed.data : DEFAULT_CAPTURE;
}

export async function saveCaptureSettings(
  tx: TenantTx,
  o: { tenantId: string; settings: CaptureSettings; userId: string | null },
): Promise<void> {
  assertUuid(o.tenantId);
  const value = captureSchema.parse(o.settings);
  await tx.tenant_settings.upsert({
    where: { tenant_id_key: { tenant_id: o.tenantId, key: CAPTURE_KEY } },
    update: { value },
    create: { tenant_id: o.tenantId, key: CAPTURE_KEY, value, created_by: o.userId },
    select: { id: true },
  });
}

/**
 * The tenant's captcha key, made on first use. It only signs proof-of-work challenges, so it lives with the tenant's
 * other settings instead of adding a secret to every deployment; nothing ever returns it to a client.
 */
export async function captchaKey(tx: TenantTx, tenantId: string): Promise<string> {
  assertUuid(tenantId);
  const fresh = randomBytes(32).toString("hex");
  await tx.$executeRaw`
    INSERT INTO app.tenant_settings(tenant_id, key, value) VALUES (${tenantId}::uuid, ${CAPTCHA_KEY}, to_jsonb(${fresh}::text))
    ON CONFLICT (tenant_id, key) DO NOTHING`;
  const row = await tx.tenant_settings.findFirst({ where: { key: CAPTCHA_KEY }, select: { value: true } });
  const key = row?.value;
  if (typeof key !== "string" || key.length < 32) throw new Error("captchaKey: the stored key is unusable");
  return key;
}
