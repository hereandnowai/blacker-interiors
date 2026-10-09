import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const EXEC = "assign-exec@test-interiors.example";
const EXEC2 = "assign-exec2@test-interiors.example";
const DESIGNER = "assign-designer@test-interiors.example";
const ADMIN = "admin@test-interiors.example";
const BLACKER_ADMIN = "admin@blacker.example";
let exec = "";
let exec2 = "";
let designer = "";

// Test Interiors is used so that Blacker, which other suites share, keeps "no automatic assignment".
const call = (method: "get" | "post" | "put", path: string, email: string, tenant = "test-interiors") =>
  h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
const ownerOf = async (body: Record<string, unknown>, email = ADMIN): Promise<string | null> =>
  ((await call("post", "/leads", email).send(body).expect(201)).body.owner?.userId as string | undefined) ??
  null;

beforeAll(async () => {
  h = await startApp();
  exec = await h.addUser(EXEC, "Asha Exec", "test-interiors", "sales_executive");
  exec2 = await h.addUser(EXEC2, "Ravi Exec", "test-interiors", "sales_executive");
  designer = await h.addUser(DESIGNER, "Dina Designer", "test-interiors", "designer");
});

afterAll(async () => {
  await call("put", "/crm/assignment", ADMIN).send({ rules: [], roundRobin: [] });
  await h.close();
});

describe("lead assignment rules", () => {
  it("starts with none and lists who can take leads", async () => {
    const res = await call("get", "/crm/assignment", ADMIN).expect(200);
    expect(res.body).toMatchObject({ rules: [], roundRobin: [] });
    const candidates = (res.body.candidates as { userId: string }[]).map((c) => c.userId);
    expect(candidates).toEqual(expect.arrayContaining([exec, exec2, h.userId(ADMIN)]));
    expect(candidates).not.toContain(designer);
    expect(await ownerOf({ name: "Nobody yet" })).toBeNull();
    await call("get", "/crm/assignment", EXEC).expect(403); // needs leads.assign
  });

  it("is changed by someone who may assign leads, validated and audited", async () => {
    await call("put", "/crm/assignment", EXEC)
      .send({ rules: [], roundRobin: [exec] })
      .expect(403);
    const bad = await call("put", "/crm/assignment", ADMIN)
      .send({ rules: [], roundRobin: [exec, designer, h.userId(BLACKER_ADMIN)] })
      .expect(400);
    expect(bad.body.error).toMatchObject({
      code: "invalid_member",
      details: { userIds: [designer, h.userId(BLACKER_ADMIN)] },
    });
    await call("put", "/crm/assignment", ADMIN)
      .send({ rules: [{ field: "source", value: "billboard", userId: exec }], roundRobin: [] })
      .expect(400);

    const settings = {
      rules: [
        { field: "source", value: "referral", userId: exec2 },
        { field: "city", value: "Sharjah", userId: exec },
      ],
      roundRobin: [exec, exec2],
    };
    const saved = await call("put", "/crm/assignment", ADMIN).send(settings).expect(200);
    expect(saved.body).toMatchObject(settings);
    // Other suites change this workspace's assignment too, so only the newest event is looked at.
    const audit = await h.pool.query(
      "SELECT action, after->'roundRobin' AS round FROM app.audit_events WHERE entity_type='crm_assignment' ORDER BY created_at DESC LIMIT 1",
    );
    expect(audit.rows).toEqual([{ action: "PUT /crm/assignment", round: [exec, exec2] }]);
    expect(
      (await call("get", "/crm/assignment", BLACKER_ADMIN, "blacker").expect(200)).body.roundRobin,
    ).toEqual([]);
  });

  it("assigns new leads by rule, then in turn; a chosen owner and a sales executive's own lead are left alone", async () => {
    expect(await ownerOf({ name: "From a friend", source: "referral" })).toBe(exec2);
    expect(await ownerOf({ name: "Sharjah villa", city: "sharjah" })).toBe(exec);
    const round = [
      await ownerOf({ name: "Web 1" }),
      await ownerOf({ name: "Web 2" }),
      await ownerOf({ name: "Web 3" }),
    ];
    expect(round[0]).not.toBe(round[1]);
    expect(round[2]).toBe(round[0]);
    expect(new Set(round)).toEqual(new Set([exec, exec2]));

    expect(await ownerOf({ name: "Hand-picked", source: "referral", ownerUserId: exec })).toBe(exec);
    expect(await ownerOf({ name: "Ravi's own", source: "website" }, EXEC2)).toBe(exec2);
    const waiting = await call("get", "/leads/awaiting-response", EXEC2).expect(200);
    expect((waiting.body.items as { lead: { name: string } }[]).map((w) => w.lead.name)).toContain(
      "From a friend",
    ); // it reached the person's "My day"
  });
});
