import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const EXEC = "ntf-exec@blacker.example";
const EXEC2 = "ntf-exec2@blacker.example";
const MANAGER = "ntf-manager@blacker.example";
const DESIGNER = "ntf-designer@blacker.example";
const UAE = "admin@test-interiors.example";
let exec = "";
let exec2 = "";

interface Item {
  id: string;
  kind: string;
  subject: string;
  leadId: string | null;
  readAt: string | null;
  createdAt: string;
}
interface Inbox {
  items: Item[];
  unread: number;
  nextCursor: string | null;
  timezone: string;
}

const call = (method: "get" | "post" | "patch" | "put", path: string, email: string, tenant = "blacker") =>
  h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
const inbox = async (email: string, query = "", tenant = "blacker"): Promise<Inbox> =>
  (await call("get", `/notifications${query}`, email, tenant).expect(200)).body as Inbox;
const addLead = async (email: string, body: Record<string, unknown>): Promise<string> =>
  (
    await call("post", "/leads", email)
      .send({ source: "referral", ...body })
      .expect(201)
  ).body.id as string;

beforeAll(async () => {
  h = await startApp();
  exec = await h.addUser(EXEC, "Asha Exec", "blacker", "sales_executive");
  exec2 = await h.addUser(EXEC2, "Ravi Exec", "blacker", "sales_executive");
  await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
  await h.addUser(DESIGNER, "Dina Designer", "blacker", "designer");
});

afterAll(async () => {
  await h.close();
});

describe("notifications", () => {
  it("is every member's own inbox: empty to start with, closed to visitors", async () => {
    expect(await inbox(DESIGNER)).toEqual({
      items: [],
      unread: 0,
      nextCursor: null,
      timezone: "Asia/Kolkata",
    });
    expect((await call("get", "/notifications/unread-count", DESIGNER).expect(200)).body).toEqual({
      unread: 0,
    });
    await h.http().get("/t/blacker/notifications").set("Host", PLATFORM).expect(401);
    await call("get", "/notifications", UAE).expect(403); // not a member of this workspace
    const bad = await call("get", "/notifications?cursor=nonsense", DESIGNER).expect(400);
    expect(bad.body.error.code).toBe("invalid_cursor");
    await call("get", "/notifications?show=everything", DESIGNER).expect(400);
  });

  it("tells someone when a lead is given to them, not when they take it themselves", async () => {
    const own = await addLead(EXEC, { name: "Ntf Own Lead", phone: "98410 55001" });
    const given = await addLead(MANAGER, { name: "Ntf Given Lead", phone: "98410 55002", ownerUserId: exec });
    const moved = await addLead(MANAGER, { name: "Ntf Moved Lead", phone: "98410 55003" });
    await call("patch", `/leads/${moved}`, MANAGER).send({ ownerUserId: exec }).expect(200);
    // Saving the lead again with the same owner, or changing something else, is not news.
    await call("patch", `/leads/${moved}`, MANAGER).send({ ownerUserId: exec, city: "Chennai" }).expect(200);
    await call("patch", `/leads/${given}`, MANAGER).send({ ownerUserId: exec2 }).expect(200);

    const mine = await inbox(EXEC);
    expect(mine.unread).toBe(2);
    expect(mine.items.map((n) => [n.kind, n.subject, n.leadId, n.readAt])).toEqual([
      ["lead_assigned", "Ntf Moved Lead", moved, null],
      ["lead_assigned", "Ntf Given Lead", given, null],
    ]);
    expect(mine.items.some((n) => n.leadId === own)).toBe(false);
    expect((await inbox(EXEC2)).items.map((n) => n.subject)).toEqual(["Ntf Given Lead"]);
    expect((await inbox(MANAGER)).items).toEqual([]);
    const by = await h.pool.query("SELECT created_by FROM app.notifications WHERE lead_id=$1", [moved]);
    expect(by.rows).toEqual([{ created_by: h.userId(MANAGER) }]);
  });

  it("pages, filters and marks as read, each person only their own, with an audit event", async () => {
    const first = await inbox(EXEC, "?limit=1");
    expect(first.items.map((n) => n.subject)).toEqual(["Ntf Moved Lead"]);
    expect(first.nextCursor).not.toBeNull();
    const second = await inbox(EXEC, `?limit=1&cursor=${String(first.nextCursor)}`);
    expect(second.items.map((n) => n.subject)).toEqual(["Ntf Given Lead"]);
    expect(second.nextCursor).toBeNull();

    const [newest] = first.items;
    if (!newest) throw new Error("expected a notification");
    // Someone else's notification is "not found", for a colleague and for another workspace alike.
    await call("post", `/notifications/${newest.id}/read`, EXEC2).expect(404);
    await call("post", `/notifications/${newest.id}/read`, UAE, "test-interiors").expect(404);
    await call("post", "/notifications/not-an-id/read", EXEC).expect(400);
    const read = await call("post", `/notifications/${newest.id}/read`, EXEC).expect(200);
    expect(read.body).toMatchObject({ id: newest.id, kind: "lead_assigned", subject: "Ntf Moved Lead" });
    expect(read.body.readAt).not.toBeNull();
    // Reading it again changes nothing.
    const again = await call("post", `/notifications/${newest.id}/read`, EXEC).expect(200);
    expect(again.body.readAt).toBe(read.body.readAt);

    expect((await call("get", "/notifications/unread-count", EXEC).expect(200)).body).toEqual({ unread: 1 });
    const unread = await inbox(EXEC, "?show=unread");
    expect(unread.items.map((n) => n.subject)).toEqual(["Ntf Given Lead"]);
    expect(unread.unread).toBe(1);
    expect((await inbox(EXEC)).items).toHaveLength(2);

    expect((await call("post", "/notifications/read-all", EXEC).expect(200)).body).toEqual({ marked: 1 });
    expect((await call("post", "/notifications/read-all", EXEC).expect(200)).body).toEqual({ marked: 0 });
    expect((await inbox(EXEC)).unread).toBe(0);
    expect((await inbox(EXEC2)).unread).toBe(1); // a colleague's inbox is untouched

    const audit = await h.pool.query(
      `SELECT action, entity_id FROM app.audit_events
        WHERE entity_type='notification' AND actor_user_id=$1 ORDER BY created_at, action COLLATE "C"`,
      [exec],
    );
    expect(audit.rows).toEqual([
      { action: "POST /notifications/:id/read", entity_id: newest.id },
      { action: "POST /notifications/:id/read", entity_id: newest.id },
      { action: "POST /notifications/read-all", entity_id: null },
      { action: "POST /notifications/read-all", entity_id: null },
    ]);
  });

  it("drops the notification when the lead it is about is deleted", async () => {
    const [left] = (await inbox(EXEC2)).items;
    await call("post", `/notifications/${String(left?.id)}/read`, EXEC2).expect(200);
    await h
      .http()
      .delete(`/t/blacker/leads/${String(left?.leadId)}`)
      .set("Host", PLATFORM)
      .set(h.as(MANAGER))
      .expect(200);
    expect((await inbox(EXEC2)).items).toEqual([]);
  });
});

describe("notification preferences", () => {
  const ALL_ON = [
    { kind: "follow_up_due", email: true, push: true },
    { kind: "first_response_overdue", email: true, push: true },
    { kind: "lead_assigned", email: true, push: true },
    { kind: "quota_warning", email: true, push: true },
  ];

  it("starts with everything on, and says that e-mail is not set up here", async () => {
    const res = await call("get", "/notifications/preferences", DESIGNER).expect(200);
    expect(res.body).toEqual({ items: ALL_ON, emailAvailable: false });
    await h.http().get("/t/blacker/notifications/preferences").set("Host", PLATFORM).expect(401);
    await call("get", "/notifications/preferences", UAE).expect(403);
  });

  it("lets a person change their own choices only, validated and audited", async () => {
    const saved = await call("put", "/notifications/preferences", EXEC)
      .send({
        items: [
          { kind: "lead_assigned", email: false },
          { kind: "follow_up_due", push: false },
        ],
      })
      .expect(200);
    const expected = ALL_ON.map((p) =>
      p.kind === "lead_assigned"
        ? { ...p, email: false }
        : p.kind === "follow_up_due"
          ? { ...p, push: false }
          : p,
    );
    expect(saved.body).toEqual({ items: expected, emailAvailable: false });
    expect((await call("get", "/notifications/preferences", EXEC).expect(200)).body.items).toEqual(expected);
    expect((await call("get", "/notifications/preferences", EXEC2).expect(200)).body.items).toEqual(ALL_ON);

    const bad = async (body: unknown): Promise<void> => {
      const res = await call("put", "/notifications/preferences", EXEC)
        .send(body as object)
        .expect(400);
      expect(res.body.error.code).toBe("validation_failed");
    };
    await bad({ items: [] });
    await bad({ items: [{ kind: "lead_assigned" }] });
    await bad({ items: [{ kind: "birthday", email: false }] });
    await bad({ items: [{ kind: "lead_assigned", email: "no" }] });
    await bad({ items: [{ kind: "lead_assigned", email: false, sms: true }] });
    await bad({
      items: [
        { kind: "lead_assigned", email: false },
        { kind: "lead_assigned", push: false },
      ],
    });
    await bad({ items: [{ kind: "lead_assigned", email: true }], userId: exec2 });

    const audit = await h.pool.query(
      "SELECT action, after->'items'->2 AS third FROM app.audit_events WHERE entity_type='notification_preferences' AND actor_user_id=$1",
      [exec],
    );
    expect(audit.rows).toEqual([
      {
        action: "PUT /notifications/preferences",
        third: { kind: "lead_assigned", email: false, push: true },
      },
    ]);
  });

  it("says e-mail is available once the installation has it switched on", async () => {
    const withMail = await startApp({
      env: { EMAIL_PROVIDER: "mock", EMAIL_FROM: "no-reply@example.test" },
    });
    try {
      const res = await withMail
        .http()
        .get("/t/blacker/notifications/preferences")
        .set("Host", PLATFORM)
        .set(withMail.as("designer@blacker.example"))
        .expect(200);
      expect(res.body.emailAvailable).toBe(true);
    } finally {
      await withMail.close();
      delete process.env.EMAIL_PROVIDER;
      delete process.env.EMAIL_FROM;
    }
  });
});
