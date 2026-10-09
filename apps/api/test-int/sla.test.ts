import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const ADMIN = "admin@blacker.example";
const EXEC = "sla-exec@blacker.example";
const EXEC2 = "sla-exec2@blacker.example";
const MANAGER = "sla-manager@blacker.example";
const DESIGNER = "designer@blacker.example";
const UAE = "admin@test-interiors.example";

interface Waiting {
  lead: { id: string; name: string };
  dueAt: string;
  overdue: boolean;
  owner: { userId: string } | null;
}

const call = (method: "get" | "post" | "put", path: string, email: string, tenant = "blacker") =>
  h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
const waiting = async (email: string, tenant = "blacker"): Promise<Waiting[]> =>
  (await call("get", "/leads/awaiting-response", email, tenant).expect(200)).body.items as Waiting[];
const ALWAYS_OPEN = { days: [1, 2, 3, 4, 5, 6, 7], start: "00:00", end: "23:59", holidays: [] };

beforeAll(async () => {
  h = await startApp();
  await h.addUser(EXEC, "Asha Exec", "blacker", "sales_executive");
  await h.addUser(EXEC2, "Ravi Exec", "blacker", "sales_executive");
  await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
});

afterAll(async () => {
  await h.close();
});

describe("working calendar and first-response time", () => {
  it("starts a workspace on the defaults, on its own clock; Blacker is seeded with its fixed holidays", async () => {
    const uae = await call("get", "/crm/settings", UAE, "test-interiors").expect(200);
    expect(uae.body).toEqual({
      calendar: { days: [1, 2, 3, 4, 5, 6], start: "09:30", end: "18:30", holidays: [] },
      firstResponseMinutes: 120,
      timezone: "Asia/Dubai",
    });
    const blacker = await call("get", "/crm/settings", MANAGER).expect(200);
    expect(blacker.body).toEqual({
      calendar: {
        days: [1, 2, 3, 4, 5, 6],
        start: "09:30",
        end: "18:30",
        holidays: ["01-01", "01-26", "04-14", "05-01", "08-15", "10-02", "12-25"],
      },
      firstResponseMinutes: 120,
      timezone: "Asia/Kolkata",
    });
  });

  it("lets the owner change them for their own workspace only, validated and audited", async () => {
    const body = { calendar: { ...ALWAYS_OPEN, holidays: ["12-02"] }, firstResponseMinutes: 30 };
    await call("put", "/crm/settings", MANAGER).send(body).expect(403);
    const saved = await call("put", "/crm/settings", UAE, "test-interiors").send(body).expect(200);
    expect(saved.body).toEqual({ ...body, timezone: "Asia/Dubai" });
    expect((await call("get", "/crm/settings", ADMIN).expect(200)).body.firstResponseMinutes).toBe(120);

    const bad = async (over: Record<string, unknown>): Promise<void> => {
      const res = await call("put", "/crm/settings", UAE, "test-interiors")
        .send({ ...body, ...over })
        .expect(400);
      expect(res.body.error.code).toBe("validation_failed");
    };
    await bad({ calendar: { ...ALWAYS_OPEN, days: [] } });
    await bad({ calendar: { ...ALWAYS_OPEN, start: "19:00", end: "09:00" } });
    await bad({ calendar: { ...ALWAYS_OPEN, holidays: ["Diwali"] } });
    await bad({ firstResponseMinutes: 0 });
    await bad({ timezone: "Asia/Kolkata" });

    const audit = await h.pool.query(
      "SELECT action, after FROM app.audit_events WHERE entity_type='crm_settings' AND actor_user_id=$1",
      [h.userId(UAE)],
    );
    expect(audit.rows).toEqual([{ action: "PUT /crm/settings", after: saved.body }]);
  });

  it("gives a new lead a time to answer by, counted in the workspace's working time", async () => {
    const before = Date.now();
    // Test Interiors is now open round the clock with 30 minutes to answer, so the sum is plain.
    const uae = await call("post", "/leads", UAE, "test-interiors").send({ name: "Timer UAE" }).expect(201);
    expect(uae.body.firstResponseAt).toBeNull();
    const minutes = (new Date(uae.body.firstResponseDueAt as string).getTime() - before) / 60_000;
    expect(minutes).toBeGreaterThanOrEqual(29.9);
    expect(minutes).toBeLessThan(32); // a run across midnight adds the one closed minute
    // Blacker keeps office hours: two working hours are never less than two hours away.
    const blacker = await call("post", "/leads", EXEC).send({ name: "Timer Blacker" }).expect(201);
    expect(new Date(blacker.body.firstResponseDueAt as string).getTime() - before).toBeGreaterThanOrEqual(
      120 * 60_000 - 1_000,
    );
  });
});

describe("first response", () => {
  let mine = "";

  it("lists the leads still waiting for the person who owns them", async () => {
    mine = (await call("post", "/leads", EXEC).send({ name: "Waiting for Asha" }).expect(201)).body
      .id as string;
    await call("post", "/leads", EXEC2).send({ name: "Waiting for Ravi" }).expect(201);
    await call("post", "/leads", MANAGER).send({ name: "Waiting, nobody's" }).expect(201);

    const asha = (await waiting(EXEC)).map((w) => w.lead.name);
    expect(asha).toEqual(expect.arrayContaining(["Waiting for Asha", "Timer Blacker"]));
    expect(asha).not.toContain("Waiting for Ravi");
    expect(asha).not.toContain("Waiting, nobody's");
    const manager = await waiting(MANAGER);
    // The manager owns none of these, and also sees the ones nobody owns yet.
    expect(manager.map((w) => w.lead.name)).toContain("Waiting, nobody's");
    expect(manager.every((w) => w.owner === null)).toBe(true);
    expect(manager.find((w) => w.lead.name === "Waiting, nobody's")?.overdue).toBe(false);
    const uae = (await waiting(UAE, "test-interiors")).map((w) => w.lead.name);
    expect(uae).toContain("Timer UAE");
    expect(uae.some((name) => name.startsWith("Waiting"))).toBe(false); // nothing from the other workspace
    await call("get", "/leads/awaiting-response", DESIGNER).expect(403);
  });

  it("stops the timer at the first contact, not at a note or a plan", async () => {
    const log = (body: Record<string, unknown>) =>
      call("post", `/leads/${mine}/activities`, EXEC).send(body).expect(201);
    const firstResponseAt = async (): Promise<string | null> =>
      (await call("get", `/leads/${mine}`, EXEC).expect(200)).body.firstResponseAt as string | null;

    await log({ kind: "note", summary: "Found us through a neighbour" });
    const planned = await log({ kind: "call", dueAt: new Date(Date.now() + 3_600_000).toISOString() });
    expect(await firstResponseAt()).toBeNull();
    expect((await waiting(EXEC)).some((w) => w.lead.id === mine)).toBe(true);

    await call("post", `/activities/${planned.body.id as string}/complete`, EXEC)
      .send({})
      .expect(200);
    const answered = await firstResponseAt();
    expect(answered).not.toBeNull();
    expect((await waiting(EXEC)).some((w) => w.lead.id === mine)).toBe(false);
    await log({ kind: "whatsapp", summary: "Sent the brochure" });
    expect(await firstResponseAt()).toBe(answered);
  });

  it("marks a lead overdue once its time has passed, and drops it when the lead is closed", async () => {
    const late = (await call("post", "/leads", EXEC).send({ name: "Overdue for Asha" }).expect(201)).body
      .id as string;
    await h.pool.query("UPDATE app.leads SET first_response_due_at = now() - interval '1 hour' WHERE id=$1", [
      late,
    ]);
    const list = await waiting(EXEC);
    expect(list[0]).toMatchObject({ lead: { id: late }, overdue: true }); // most urgent first
    const pipeline = (await call("get", "/pipeline", EXEC).expect(200)).body as {
      stages: { id: string; kind: string }[];
      lostReasons: { id: string }[];
    };
    await call("post", `/leads/${late}/move`, EXEC)
      .send({
        stageId: pipeline.stages.find((s) => s.kind === "lost")?.id,
        lostReasonId: pipeline.lostReasons[0]?.id,
      })
      .expect(200);
    expect((await waiting(EXEC)).some((w) => w.lead.id === late)).toBe(false);
  });
});
