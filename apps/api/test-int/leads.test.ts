import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
let exec = "";
let exec2 = "";
const EXEC = "exec@blacker.example";
const EXEC2 = "exec2@blacker.example";
const MANAGER = "manager@blacker.example";
const DESIGNER = "designer@blacker.example";
const UAE = "admin@test-interiors.example";

const call = (method: "get" | "post" | "patch" | "delete", path: string, email: string, tenant = "blacker") =>
  h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));

beforeAll(async () => {
  h = await startApp();
  exec = await h.addUser(EXEC, "Esha Exec", "blacker", "sales_executive");
  exec2 = await h.addUser(EXEC2, "Ravi Exec", "blacker", "sales_executive");
  await h.addUser(MANAGER, "Mala Manager", "blacker", "sales_manager");
});

afterAll(async () => {
  await h.close();
});

describe("leads: access", () => {
  it("refuses a role without leads.read and an unauthenticated caller", async () => {
    const res = await call("get", "/leads", DESIGNER).expect(403);
    expect(res.body.error).toMatchObject({
      code: "missing_permission",
      details: { missing: ["leads.read"] },
    });
    await h.http().get("/t/blacker/leads").set("Host", PLATFORM).expect(401);
  });

  it("lists the workspace's members for the owner picker, and only this workspace's", async () => {
    const res = await call("get", "/members", EXEC).expect(200);
    const emails = (res.body.items as { email: string }[]).map((m) => m.email);
    expect(emails).toEqual(expect.arrayContaining([EXEC, EXEC2, MANAGER, "admin@blacker.example"]));
    expect(emails).not.toContain(UAE);
    expect(res.body.items.find((m: { email: string }) => m.email === EXEC)).toMatchObject({
      name: "Esha Exec",
      role: "sales_executive",
      userId: exec,
    });
  });
});

describe("leads: create", () => {
  it("stores the phone in E.164 with the workspace's country, the budget in the base currency, and audits it", async () => {
    const res = await call("post", "/leads", EXEC)
      .send({
        name: "  Meena Subramanian ",
        phone: "98842 25678",
        email: "Meena@Example.com",
        source: "referral",
        propertyType: "apartment",
        configuration: "3BHK",
        locality: "Anna Nagar",
        city: "Chennai",
        budgetMinMinor: 150000000,
        budgetMaxMinor: 250000000,
        notes: "Kitchen and two wardrobes first.",
      })
      .expect(201);
    expect(res.body).toMatchObject({
      name: "Meena Subramanian",
      phone: "+919884225678",
      email: "meena@example.com",
      source: "referral",
      propertyType: "apartment",
      budgetMinMinor: 150000000,
      budgetMaxMinor: 250000000,
      budgetCurrency: "INR",
      status: "open",
      owner: { userId: exec, name: "Esha Exec" },
    });
    const audit = await h.pool.query(
      "SELECT action, actor_user_id, after FROM app.audit_events WHERE entity_type='lead' AND entity_id=$1",
      [res.body.id],
    );
    expect(audit.rows).toEqual([{ action: "POST /leads", actor_user_id: exec, after: null }]);
  });

  it("uses the other workspace's country and currency there", async () => {
    const res = await call("post", "/leads", UAE, "test-interiors")
      .send({ name: "Farid Hussain", phone: "050 123 4567", budgetMaxMinor: 20000000 })
      .expect(201);
    expect(res.body).toMatchObject({
      phone: "+971501234567",
      budgetCurrency: "AED",
      source: "other",
      owner: null,
    });
  });

  it("rejects an invalid phone, unknown fields, a reversed budget and a non-integer amount", async () => {
    const bad = async (body: Record<string, unknown>) =>
      (await call("post", "/leads", EXEC).send(body).expect(400)).body.error;
    expect(await bad({ name: "X", phone: "12345" })).toMatchObject({
      code: "invalid_phone",
      details: { field: "phone" },
    });
    expect((await bad({ name: "X", tenantId: "00000000-0000-4000-8000-000000000000" })).code).toBe(
      "validation_failed",
    );
    expect((await bad({ name: "X", budgetMinMinor: 9, budgetMaxMinor: 1 })).code).toBe("validation_failed");
    expect((await bad({ name: "X", budgetMinMinor: 10.5 })).code).toBe("validation_failed");
    expect((await bad({ name: "   " })).code).toBe("validation_failed");
  });

  it("lets a sales executive create only for themselves; assigning needs leads.assign and an active member", async () => {
    const refused = await call("post", "/leads", EXEC)
      .send({ name: "For Ravi", ownerUserId: exec2 })
      .expect(403);
    expect(refused.body.error.details).toEqual({ missing: ["leads.assign"] });
    const ok = await call("post", "/leads", MANAGER)
      .send({ name: "For Ravi", ownerUserId: exec2 })
      .expect(201);
    expect(ok.body.owner).toMatchObject({ userId: exec2 });
    const unassigned = await call("post", "/leads", MANAGER)
      .send({ name: "Walk-in, nobody yet", source: "walk_in" })
      .expect(201);
    expect(unassigned.body.owner).toBeNull();
    const outsider = await call("post", "/leads", MANAGER)
      .send({ name: "X", ownerUserId: h.userId(UAE) })
      .expect(400);
    expect(outsider.body.error.code).toBe("invalid_owner");
  });
});

describe("leads: read", () => {
  it("shows a sales executive only their own leads and a manager all of them", async () => {
    const mine = await call("get", "/leads", EXEC).expect(200);
    expect((mine.body.items as { owner: { userId: string } }[]).every((l) => l.owner.userId === exec)).toBe(
      true,
    );
    expect(mine.body.items.length).toBeGreaterThanOrEqual(1);
    const all = await call("get", "/leads?limit=100", MANAGER).expect(200);
    const names = (all.body.items as { name: string }[]).map((l) => l.name);
    expect(names).toEqual(expect.arrayContaining(["Meena Subramanian", "For Ravi", "Walk-in, nobody yet"]));
    expect(names).not.toContain("Farid Hussain"); // the other workspace's lead
  });

  it("hides another person's lead from a sales executive as not found, for read, update and delete", async () => {
    const all = await call("get", "/leads?q=for+ravi", MANAGER).expect(200);
    const id = all.body.items[0].id as string;
    await call("get", `/leads/${id}`, EXEC).expect(404);
    await call("patch", `/leads/${id}`, EXEC).send({ notes: "mine now" }).expect(404);
    await call("get", `/leads/${id}`, EXEC2).expect(200);
    await call("get", `/leads/${id}`, UAE, "test-interiors").expect(404);
    await call("get", "/leads/not-a-uuid", MANAGER).expect(400);
  });

  it("searches by word prefix and phone digits, filters, and pages", async () => {
    const q = async (query: string, email = MANAGER) =>
      ((await call("get", `/leads?${query}`, email).expect(200)).body.items as { name: string }[]).map(
        (l) => l.name,
      );
    expect(await q("q=anna+nag")).toEqual(["Meena Subramanian"]);
    expect(await q("q=98842")).toEqual(["Meena Subramanian"]);
    expect(await q("source=walk_in")).toEqual(["Walk-in, nobody yet"]);
    // Other suites share this database and leave unassigned leads of their own, so the filters are combined.
    expect(await q("owner=unassigned&source=walk_in")).toEqual(["Walk-in, nobody yet"]);
    expect(await q("owner=unassigned&source=referral")).toEqual([]);
    expect(await q("owner=me", EXEC2)).toEqual(["For Ravi"]);
    const first = await call("get", "/leads?limit=1", MANAGER).expect(200);
    expect(first.body.items).toHaveLength(1);
    expect(first.body.nextCursor).toBeTruthy();
    const second = await call(
      "get",
      `/leads?limit=1&cursor=${first.body.nextCursor as string}`,
      MANAGER,
    ).expect(200);
    expect(second.body.items[0].id).not.toBe(first.body.items[0].id);
    await call("get", "/leads?cursor=garbage", MANAGER).expect(400);
    await call("get", "/leads?status=nonsense", MANAGER).expect(400);
  });
});

describe("leads: update and delete", () => {
  it("updates fields, clears them with null and re-normalises the phone", async () => {
    const created = await call("post", "/leads", EXEC)
      .send({ name: "Edit Me", phone: "9840011223", city: "Chennai", budgetMaxMinor: 5000 })
      .expect(201);
    const id = created.body.id as string;
    const res = await call("patch", `/leads/${id}`, EXEC)
      .send({ name: "Edited", phone: "+971 50 765 4321", city: null, budgetMaxMinor: null })
      .expect(200);
    expect(res.body).toMatchObject({
      name: "Edited",
      phone: "+971507654321",
      city: null,
      budgetMaxMinor: null,
      budgetCurrency: null,
      status: "open",
      stage: { key: "new", kind: "open" },
    });
    // The status follows the pipeline stage now; it cannot be set directly.
    await call("patch", `/leads/${id}`, EXEC).send({ status: "won" }).expect(400);
    expect(new Date(res.body.updatedAt as string).getTime()).toBeGreaterThanOrEqual(
      new Date(created.body.updatedAt as string).getTime(),
    );
    await call("patch", `/leads/${id}`, EXEC).send({}).expect(400);
    await call("patch", `/leads/${id}`, EXEC).send({ phone: "nope" }).expect(400);
    await call("patch", `/leads/${id}`, EXEC).send({ budgetMinMinor: 10, budgetMaxMinor: 1 }).expect(400);
    const audits = await h.pool.query(
      "SELECT action FROM app.audit_events WHERE entity_type='lead' AND entity_id=$1 ORDER BY created_at",
      [id],
    );
    expect(audits.rows.map((r) => r.action)).toEqual(["POST /leads", "PATCH /leads/:id"]); // failed updates leave no event
  });

  it("reassigns only with leads.assign", async () => {
    const created = await call("post", "/leads", EXEC).send({ name: "Hand Over" }).expect(201);
    const id = created.body.id as string;
    await call("patch", `/leads/${id}`, EXEC).send({ ownerUserId: exec2 }).expect(403);
    const moved = await call("patch", `/leads/${id}`, MANAGER).send({ ownerUserId: exec2 }).expect(200);
    expect(moved.body.owner).toMatchObject({ userId: exec2, name: "Ravi Exec" });
    await call("get", `/leads/${id}`, EXEC).expect(404);
    const freed = await call("patch", `/leads/${id}`, MANAGER).send({ ownerUserId: null }).expect(200);
    expect(freed.body.owner).toBeNull();
  });

  it("deletes only with leads.delete, and the deletion is audited", async () => {
    const created = await call("post", "/leads", EXEC).send({ name: "Remove Me" }).expect(201);
    const id = created.body.id as string;
    await call("delete", `/leads/${id}`, EXEC).expect(403);
    await call("delete", `/leads/${id}`, MANAGER).expect(200, { id });
    await call("get", `/leads/${id}`, MANAGER).expect(404);
    await call("delete", `/leads/${id}`, MANAGER).expect(404);
    const audits = await h.pool.query(
      "SELECT action, actor_user_id FROM app.audit_events WHERE entity_type='lead' AND entity_id=$1 ORDER BY created_at",
      [id],
    );
    expect(audits.rows.map((r) => r.action)).toEqual(["POST /leads", "DELETE /leads/:id"]);
  });
});
