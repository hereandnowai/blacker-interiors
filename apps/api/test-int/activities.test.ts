import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const EXEC = "act-exec@blacker.example";
const EXEC2 = "act-exec2@blacker.example";
const MANAGER = "act-manager@blacker.example";
const DESIGNER = "designer@blacker.example";
const UAE = "admin@test-interiors.example";
let exec = "";
let exec2 = "";
let leadId = "";

interface Activity {
  id: string;
  kind: string;
  summary: string | null;
  dueAt: string | null;
  doneAt: string | null;
  assignee: { userId: string; name: string | null } | null;
  location: { text: string | null; latitude: number | null; longitude: number | null } | null;
  by: { name: string | null } | null;
}
interface FollowUp extends Activity {
  /** Null for a follow-up that sits on a project only (other suites share this database and create those). */
  lead: { id: string; name: string } | null;
  bucket: string;
}

const call = (method: "get" | "post" | "patch" | "delete", path: string, email: string, tenant = "blacker") =>
  h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
const inHours = (n: number): string => new Date(Date.now() + n * 3_600_000).toISOString();
const add = async (body: Record<string, unknown>, email = EXEC, lead = leadId): Promise<Activity> =>
  (await call("post", `/leads/${lead}/activities`, email).send(body).expect(201)).body as Activity;
const audits = async (id: string): Promise<string[]> =>
  (
    await h.pool.query(
      "SELECT action FROM app.audit_events WHERE entity_type='activity' AND entity_id=$1 ORDER BY created_at",
      [id],
    )
  ).rows.map((r) => r.action as string);

beforeAll(async () => {
  h = await startApp();
  exec = await h.addUser(EXEC, "Asha Exec", "blacker", "sales_executive");
  exec2 = await h.addUser(EXEC2, "Ravi Exec", "blacker", "sales_executive");
  await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
  leadId = (await call("post", "/leads", EXEC).send({ name: "Activity Lead" }).expect(201)).body.id as string;
});

afterAll(async () => {
  await h.close();
});

describe("activities: logging what happened", () => {
  it("logs a call as done now, by the caller, and audits it", async () => {
    const before = Date.now();
    const call1 = await add({ kind: "call", summary: "  Wants a modular kitchen  " });
    expect(call1).toMatchObject({
      kind: "call",
      summary: "Wants a modular kitchen",
      dueAt: null,
      assignee: null,
      location: null,
      by: { name: "Asha Exec" },
    });
    expect(new Date(call1.doneAt ?? "").getTime()).toBeGreaterThanOrEqual(before - 1_000);
    expect(await audits(call1.id)).toEqual(["POST /leads/:id/activities"]);
  });

  it("accepts a past time for something logged late, and refuses a future one", async () => {
    const yesterday = inHours(-24);
    const visit = await add({
      kind: "site_visit",
      doneAt: yesterday,
      locationText: "12 Lake View Road, Anna Nagar",
      latitude: 13.085,
      longitude: 80.2101,
    });
    expect(visit.doneAt).toBe(yesterday);
    expect(visit.location).toEqual({
      text: "12 Lake View Road, Anna Nagar",
      latitude: 13.085,
      longitude: 80.2101,
    });
    const refused = await call("post", `/leads/${leadId}/activities`, EXEC)
      .send({ kind: "call", doneAt: inHours(2) })
      .expect(400);
    expect(refused.body.error).toMatchObject({ code: "done_in_future", details: { field: "doneAt" } });
  });

  it("rejects what does not make sense", async () => {
    const bad = async (body: Record<string, unknown>): Promise<string[]> => {
      const res = await call("post", `/leads/${leadId}/activities`, EXEC).send(body).expect(400);
      expect(res.body.error.code).toBe("validation_failed");
      return (res.body.error.details as { path: string }[]).map((d) => d.path);
    };
    expect(await bad({ kind: "fax" })).toEqual(["kind"]);
    expect(await bad({ kind: "note" })).toEqual(["summary"]);
    expect(await bad({ kind: "note", summary: "Later", dueAt: inHours(1) })).toEqual(["dueAt"]);
    expect(await bad({ kind: "call", dueAt: inHours(1), doneAt: inHours(-1) })).toEqual(["doneAt"]);
    expect(await bad({ kind: "call", assigneeUserId: exec })).toEqual(["assigneeUserId"]);
    expect(await bad({ kind: "call", locationText: "Office" })).toEqual(["locationText"]);
    expect(await bad({ kind: "site_visit", latitude: 13.08 })).toEqual(["latitude"]);
    expect(await bad({ kind: "site_visit", latitude: 91, longitude: 80 })).toEqual(["latitude"]);
    expect(await bad({ kind: "call", dueAt: "tomorrow" })).toEqual(["dueAt"]);
    expect(await bad({ kind: "call", tenantId: "00000000-0000-4000-8000-000000000000" })).toEqual([""]);
  });
});

describe("activities: follow-ups", () => {
  let followUp = "";

  it("plans a follow-up for the caller and lists it before what already happened", async () => {
    const due = inHours(48);
    const planned = await add({ kind: "site_visit", summary: "Measure the kitchen", dueAt: due });
    followUp = planned.id;
    expect(planned).toMatchObject({ dueAt: due, doneAt: null, assignee: { userId: exec } });
    const list = (await call("get", `/leads/${leadId}/activities`, EXEC).expect(200)).body
      .items as Activity[];
    expect(list[0]?.id).toBe(followUp);
    expect(list.slice(1).every((a) => a.doneAt !== null)).toBe(true);
    expect(list.length).toBeGreaterThanOrEqual(3);
  });

  it("gives a follow-up to someone else only with leads.assign, and only to an active member", async () => {
    const refused = await call("post", `/leads/${leadId}/activities`, EXEC)
      .send({ kind: "call", dueAt: inHours(3), assigneeUserId: exec2 })
      .expect(403);
    expect(refused.body.error.details).toEqual({ missing: ["leads.assign"] });
    const given = await add({ kind: "call", dueAt: inHours(3), assigneeUserId: exec2 }, MANAGER);
    expect(given.assignee).toMatchObject({ userId: exec2, name: "Ravi Exec" });
    const outsider = await call("post", `/leads/${leadId}/activities`, MANAGER)
      .send({ kind: "call", dueAt: inHours(3), assigneeUserId: h.userId(UAE) })
      .expect(400);
    expect(outsider.body.error.code).toBe("invalid_assignee");
  });

  it("shows My day by person, sorted into overdue, today and later, within the leads they may see", async () => {
    const late = await add({ kind: "call", summary: "Call back", dueAt: inHours(-2) });
    const mine = (await call("get", "/follow-ups", EXEC).expect(200)).body.items as FollowUp[];
    expect(mine.map((f) => f.id)).toEqual([late.id, followUp]); // soonest first
    expect(mine.map((f) => f.bucket)).toEqual(["overdue", "later"]);
    expect(mine[0]?.lead).toEqual({ id: leadId, name: "Activity Lead" });

    // Ravi was given a call on a lead he does not own: it is not on his list, because he cannot open that lead.
    expect((await call("get", "/follow-ups", EXEC2).expect(200)).body.items).toEqual([]);
    const all = (await call("get", "/follow-ups?scope=all", MANAGER).expect(200)).body.items as FollowUp[];
    expect(all.filter((f) => f.lead?.id === leadId)).toHaveLength(3);
    expect((await call("get", "/follow-ups", MANAGER).expect(200)).body.items).toEqual([]);
    await call("get", "/follow-ups?scope=everything", EXEC).expect(400);
  });

  it("reschedules and edits a follow-up, clearing a place with null", async () => {
    const due = inHours(72);
    const res = await call("patch", `/activities/${followUp}`, EXEC)
      .send({
        dueAt: due,
        summary: "Measure kitchen and wardrobes",
        locationText: "Flat 4B",
        latitude: 13.1,
        longitude: 80.2,
      })
      .expect(200);
    expect(res.body).toMatchObject({
      dueAt: due,
      summary: "Measure kitchen and wardrobes",
      location: { text: "Flat 4B", latitude: 13.1, longitude: 80.2 },
    });
    const cleared = await call("patch", `/activities/${followUp}`, EXEC)
      .send({ latitude: null, longitude: null })
      .expect(200);
    expect(cleared.body.location).toEqual({ text: "Flat 4B", latitude: null, longitude: null });
    await call("patch", `/activities/${followUp}`, EXEC).send({}).expect(400);
    await call("patch", `/activities/${followUp}`, EXEC).send({ latitude: 13.1 }).expect(400);
    await call("patch", `/activities/${followUp}`, EXEC).send({ assigneeUserId: exec2 }).expect(403);
    const handed = await call("patch", `/activities/${followUp}`, MANAGER)
      .send({ assigneeUserId: exec2 })
      .expect(200);
    expect(handed.body.assignee).toMatchObject({ userId: exec2 });
    await call("patch", `/activities/${followUp}`, MANAGER).send({ assigneeUserId: exec }).expect(200);
  });

  it("asks for a new reminder when the time changes", async () => {
    await h.pool.query("UPDATE app.activities SET reminded_at = now() WHERE id=$1", [followUp]);
    await call("patch", `/activities/${followUp}`, EXEC).send({ summary: "Same time" }).expect(200);
    const kept = await h.pool.query("SELECT reminded_at FROM app.activities WHERE id=$1", [followUp]);
    expect(kept.rows[0].reminded_at).not.toBeNull();
    await call("patch", `/activities/${followUp}`, EXEC)
      .send({ dueAt: inHours(80) })
      .expect(200);
    const reset = await h.pool.query("SELECT reminded_at FROM app.activities WHERE id=$1", [followUp]);
    expect(reset.rows[0].reminded_at).toBeNull();
  });

  it("marks a follow-up done once, keeps it on the timeline and takes it off My day", async () => {
    const done = await call("post", `/activities/${followUp}/complete`, EXEC)
      .send({ summary: "Measured; kitchen is 3.2 m wide" })
      .expect(200);
    expect(done.body.summary).toBe("Measured; kitchen is 3.2 m wide");
    expect(done.body.doneAt).not.toBeNull();
    expect(done.body.dueAt).not.toBeNull();
    const again = await call("post", `/activities/${followUp}/complete`, EXEC).send({}).expect(409);
    expect(again.body.error.code).toBe("already_done");
    const late = await call("patch", `/activities/${followUp}`, EXEC)
      .send({ dueAt: inHours(5) })
      .expect(409);
    expect(late.body.error.code).toBe("already_done");
    await call("patch", `/activities/${followUp}`, EXEC).send({ summary: "Measured" }).expect(200);
    const mine = (await call("get", "/follow-ups", EXEC).expect(200)).body.items as FollowUp[];
    expect(mine.some((f) => f.id === followUp)).toBe(false);
    expect(await audits(followUp)).toEqual([
      "POST /leads/:id/activities",
      "PATCH /activities/:id",
      "PATCH /activities/:id",
      "PATCH /activities/:id",
      "PATCH /activities/:id",
      "PATCH /activities/:id",
      "PATCH /activities/:id",
      "POST /activities/:id/complete",
      "PATCH /activities/:id",
    ]); // refused changes leave no event
  });
});

describe("activities: who may see and remove them", () => {
  it("follows the lead: hidden from someone who cannot see the lead, and from the other workspace", async () => {
    const note = await add({ kind: "note", summary: "Prefers teak" });
    await call("get", `/leads/${leadId}/activities`, EXEC2).expect(404);
    await call("post", `/leads/${leadId}/activities`, EXEC2).send({ kind: "call" }).expect(404);
    await call("patch", `/activities/${note.id}`, EXEC2).send({ summary: "mine" }).expect(404);
    await call("post", `/activities/${note.id}/complete`, EXEC2).send({}).expect(404);
    await call("delete", `/activities/${note.id}`, EXEC2).expect(404);
    await call("get", `/leads/${leadId}/activities`, UAE, "test-interiors").expect(404);
    await call("patch", `/activities/${note.id}`, UAE, "test-interiors").send({ summary: "x" }).expect(404);
    await call("get", `/leads/${leadId}/activities`, DESIGNER).expect(403);
    // A designer has no leads, but may be on a project team: their own list is simply empty.
    expect((await call("get", "/follow-ups", DESIGNER).expect(200)).body.items).toEqual([]);
    await call("get", "/leads/not-a-uuid/activities", MANAGER).expect(400);
    await call("patch", `/activities/${note.id}`, EXEC).send({ summary: null }).expect(400); // a note keeps its text
    await call("patch", `/activities/${note.id}`, EXEC).send({ locationText: "Office" }).expect(400);
  });

  it("lets the author or someone with leads.delete remove an entry, and audits it", async () => {
    const byManager = await add({ kind: "call", summary: "Manager's call" }, MANAGER);
    const refused = await call("delete", `/activities/${byManager.id}`, EXEC).expect(403);
    expect(refused.body.error.details).toEqual({ missing: ["leads.delete"] });
    const mine = await add({ kind: "call", summary: "My call" });
    await call("delete", `/activities/${mine.id}`, EXEC).expect(200, { id: mine.id });
    await call("delete", `/activities/${mine.id}`, EXEC).expect(404);
    const byExec = await add({ kind: "email", summary: "Sent the brochure" });
    await call("delete", `/activities/${byExec.id}`, MANAGER).expect(200);
    expect(await audits(mine.id)).toEqual(["POST /leads/:id/activities", "DELETE /activities/:id"]);
  });

  it("removes a lead's activities with the lead", async () => {
    const gone = (await call("post", "/leads", EXEC).send({ name: "Short-lived" }).expect(201)).body
      .id as string;
    const entry = await add({ kind: "call" }, EXEC, gone);
    await call("delete", `/leads/${gone}`, MANAGER).expect(200);
    await call("patch", `/activities/${entry.id}`, MANAGER).send({ summary: "x" }).expect(404);
  });
});
