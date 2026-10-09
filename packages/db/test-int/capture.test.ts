import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { captchaKey, captureSettings, saveCaptureSettings } from "../src/capture.js";
import { createDb } from "../src/client.js";
import { urls } from "./env.js";

const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
const T1 = randomUUID();
const T2 = randomUUID();

beforeAll(async () => {
  const tag = randomUUID().slice(0, 6);
  for (const [id, slug] of [
    [T1, `cap-a-${tag}`],
    [T2, `cap-b-${tag}`],
  ] as const) {
    await pool.query(
      "INSERT INTO platform.tenants(id,slug,name,region,base_currency,default_locale,length_unit,area_unit,timezone) VALUES ($1,$2,$2,'IN','INR','en','mm','sqm','Asia/Kolkata')",
      [id, slug],
    );
  }
});

afterAll(async () => {
  await db.close();
  await pool.end();
});

describe("public form settings", () => {
  it("is off until a tenant switches it on, per tenant, and ignores a broken stored value", async () => {
    expect(await db.withTenant(T1, (tx) => captureSettings(tx))).toEqual({
      enabled: false,
      embedOrigins: [],
    });
    const settings = { enabled: true, embedOrigins: ["https://www.example.com"] };
    await db.withTenant(T1, (tx) => saveCaptureSettings(tx, { tenantId: T1, settings, userId: null }));
    expect(await db.withTenant(T1, (tx) => captureSettings(tx))).toEqual(settings);
    expect((await db.withTenant(T2, (tx) => captureSettings(tx))).enabled).toBe(false);
    await expect(
      db.withTenant(T1, (tx) =>
        saveCaptureSettings(tx, {
          tenantId: T1,
          settings: { enabled: true, embedOrigins: ["https://www.example.com/path"] },
          userId: null,
        }),
      ),
    ).rejects.toThrow();
    await pool.query(
      "UPDATE app.tenant_settings SET value='\"on\"' WHERE tenant_id=$1 AND key='capture.form'",
      [T1],
    );
    expect((await db.withTenant(T1, (tx) => captureSettings(tx))).enabled).toBe(false);
  });

  it("makes one captcha key per tenant and keeps it", async () => {
    const [a, again] = await Promise.all([
      db.withTenant(T1, (tx) => captchaKey(tx, T1)),
      db.withTenant(T1, (tx) => captchaKey(tx, T1)),
    ]);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(again).toBe(a); // two first requests at once still end up with the same key
    expect(await db.withTenant(T1, (tx) => captchaKey(tx, T1))).toBe(a);
    expect(await db.withTenant(T2, (tx) => captchaKey(tx, T2))).not.toBe(a);
  });
});
