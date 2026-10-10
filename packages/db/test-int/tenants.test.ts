import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { urls } from "./env.js";

const pool = new pg.Pool({ connectionString: urls.platform, max: 1 });

afterAll(async () => {
  await pool.end();
});

describe("a workspace's AI policy", () => {
  it("is every approved provider, Groq only, or off: there is no local policy (Q32)", async () => {
    const add = (policy: string) =>
      pool.query(
        "INSERT INTO platform.tenants(slug,name,region,base_currency,default_locale,length_unit,area_unit,timezone,ai_policy) VALUES ($1,$1,'IN','INR','en','mm','sqm','Asia/Kolkata',$2) RETURNING ai_policy",
        [`policy-${randomUUID().slice(0, 8)}`, policy],
      );
    for (const policy of ["on", "groq_only", "off"])
      expect((await add(policy)).rows).toEqual([{ ai_policy: policy }]);
    for (const policy of ["local_only", "local", ""])
      await expect(add(policy)).rejects.toThrow(/tenants_ai_policy_check/);
  });
});
