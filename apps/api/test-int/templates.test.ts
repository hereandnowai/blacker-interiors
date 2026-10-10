import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const MANAGER = "tpl-manager@test-interiors.example";
const EXEC = "tpl-exec@test-interiors.example";
const DESIGNER = "tpl-designer@test-interiors.example";
const BLACKER_ADMIN = "admin@blacker.example";

interface Template {
  id: string;
  key: string | null;
  name: string | null;
  bodies: Record<string, string>;
  active: boolean;
  position: number;
}

// Test Interiors is used so that Blacker, which other suites share, keeps the templates it starts with.
const call = (
  method: "get" | "post" | "patch" | "delete",
  path: string,
  email: string,
  tenant = "test-interiors",
) => h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
const list = async (email: string, tenant = "test-interiors"): Promise<Template[]> =>
  (await call("get", "/message-templates", email, tenant).expect(200)).body.items as Template[];

beforeAll(async () => {
  h = await startApp();
  await h.addUser(MANAGER, "Mani Manager", "test-interiors", "sales_manager");
  await h.addUser(EXEC, "Asha Exec", "test-interiors", "sales_executive");
  await h.addUser(DESIGNER, "Dina Designer", "test-interiors", "designer");
});

afterAll(async () => {
  await h.close();
});

describe("message templates", () => {
  it("shows every member the built-in templates; visitors and other workspaces get nothing", async () => {
    const items = await list(DESIGNER);
    expect(items.map((t) => [t.key, t.name, t.bodies, t.active])).toEqual([
      ["hello", null, {}, true],
      ["site_visit", null, {}, true],
      ["follow_up", null, {}, true],
    ]);
    await h.http().get("/t/test-interiors/message-templates").set("Host", PLATFORM).expect(401);
    await call("get", "/message-templates", BLACKER_ADMIN).expect(403);
  });

  it("lets a manager add, reword, switch off and delete; others only read", async () => {
    const body = {
      name: "Festival greeting",
      bodies: { en: "Happy Eid, {name}!", ar: "عيد مبارك يا {name}!" },
    };
    for (const email of [EXEC, DESIGNER]) {
      const res = await call("post", "/message-templates", email).send(body).expect(403);
      expect(res.body.error.details).toEqual({ missing: ["templates.manage"] });
    }
    const made = await call("post", "/message-templates", MANAGER).send(body).expect(201);
    expect(made.body).toMatchObject({
      key: null,
      name: "Festival greeting",
      bodies: body.bodies,
      position: 3,
    });
    const id = made.body.id as string;

    const hello = (await list(MANAGER)).find((t) => t.key === "hello");
    const reworded = await call("patch", `/message-templates/${String(hello?.id)}`, MANAGER)
      .send({ name: "Welcome", bodies: { en: "Hi {name}, {me} here from {workspace}." } })
      .expect(200);
    expect(reworded.body).toMatchObject({ key: "hello", name: "Welcome" });
    expect(reworded.body.bodies).toEqual({ en: "Hi {name}, {me} here from {workspace}." });
    // Back to the built-in name and wording.
    const reset = await call("patch", `/message-templates/${String(hello?.id)}`, MANAGER)
      .send({ name: null, bodies: { en: null } })
      .expect(200);
    expect(reset.body).toMatchObject({ name: null, bodies: {} });

    await call("patch", `/message-templates/${id}`, EXEC).send({ active: false }).expect(403);
    expect(
      (await call("patch", `/message-templates/${id}`, MANAGER).send({ active: false }).expect(200)).body
        .active,
    ).toBe(false);
    expect((await list(EXEC)).map((t) => [t.name ?? t.key, t.active])).toEqual([
      ["hello", true],
      ["site_visit", true],
      ["follow_up", true],
      ["Festival greeting", false],
    ]);
    // Blacker's list is its own.
    expect((await list(BLACKER_ADMIN, "blacker")).some((t) => t.name === "Festival greeting")).toBe(false);
    await call("patch", `/message-templates/${id}`, BLACKER_ADMIN, "blacker")
      .send({ active: true })
      .expect(404);

    const refused = await call("delete", `/message-templates/${String(hello?.id)}`, MANAGER).expect(409);
    expect(refused.body.error.code).toBe("builtin_template");
    await call("delete", `/message-templates/${id}`, EXEC).expect(403);
    await call("delete", `/message-templates/${id}`, BLACKER_ADMIN, "blacker").expect(404);
    expect((await call("delete", `/message-templates/${id}`, MANAGER).expect(200)).body).toEqual({ id });
    await call("delete", `/message-templates/${id}`, MANAGER).expect(404);

    const audit = await h.pool.query(
      `SELECT action, entity_id, after->>'name' AS name FROM app.audit_events
        WHERE entity_type='message_template' AND actor_user_id=$1 AND entity_id=$2 ORDER BY created_at`,
      [h.userId(MANAGER), id],
    );
    expect(audit.rows).toEqual([
      { action: "POST /message-templates", entity_id: id, name: "Festival greeting" },
      { action: "PATCH /message-templates/:id", entity_id: id, name: "Festival greeting" },
      { action: "DELETE /message-templates/:id", entity_id: id, name: null },
    ]);
  });

  it("refuses a template that would be sent with a blank or a stray placeholder", async () => {
    const bad = async (body: unknown, code = "validation_failed"): Promise<void> => {
      const res = await call("post", "/message-templates", MANAGER)
        .send(body as object)
        .expect(400);
      expect(res.body.error.code).toBe(code);
    };
    await bad({ name: "", bodies: { en: "Hello" } });
    await bad({ name: "No text", bodies: {} }, "text_required");
    await bad({ name: "No text", bodies: { en: null } }, "text_required");
    await bad({ name: "Stray", bodies: { en: "Your total is {price}" } });
    await bad({ name: "Long", bodies: { en: "x".repeat(1001) } });
    await bad({ name: "French", bodies: { fr: "Bonjour {name}" } });
    await bad({ name: "Extra", bodies: { en: "Hello" }, channel: "sms" });

    const made = await call("post", "/message-templates", MANAGER)
      .send({ name: "One language", bodies: { en: "Hello {name}" } })
      .expect(201);
    const id = made.body.id as string;
    const patch = (body: object) => call("patch", `/message-templates/${id}`, MANAGER).send(body);
    expect((await patch({}).expect(400)).body.error.code).toBe("validation_failed");
    expect((await patch({ name: null }).expect(400)).body.error.code).toBe("name_required");
    expect((await patch({ bodies: { en: null } }).expect(400)).body.error.code).toBe("text_required");
    expect((await patch({ bodies: { en: "Hello {you}" } }).expect(400)).body.error.code).toBe(
      "validation_failed",
    );
    await call("patch", "/message-templates/not-an-id", MANAGER).send({ active: false }).expect(400);
    await call("delete", `/message-templates/${id}`, MANAGER).expect(200);
  });
});
