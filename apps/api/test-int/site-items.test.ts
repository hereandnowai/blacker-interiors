import { createMemoryStore } from "@designos/integrations-storage";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { STORAGE } from "../src/tokens.js";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const SITE = "snag-supervisor@blacker.example";
const PM = "snag-pm@blacker.example";
const DESIGNER = "snag-designer@blacker.example";
const EXEC = "snag-exec@blacker.example";
const MANAGER = "snag-manager@blacker.example";
const UAE_ADMIN = "admin@test-interiors.example";
const RUN = String(Date.now()).slice(-6);
const store = createMemoryStore();
let projectId = "";
let otherProjectId = "";
let snagId = "";
let issueId = "";
const CHOSEN = "5a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const PHOTO = "6a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(RUN)]);

const call = (
  method: "get" | "post" | "put" | "patch" | "delete",
  path: string,
  email: string,
  tenant = "blacker",
) => h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
const raise = (body: Record<string, unknown>, email = SITE, project = projectId) =>
  call("post", `/projects/${project}/site-items`, email).send(body);
const step = (id: string, what: string, email: string, body: object = {}) =>
  call("post", `/site-items/${id}/${what}`, email).send(body);
const upload = (id: string, photo: string, email = SITE) =>
  call("post", `/site-items/${id}/photos/${photo}`, email)
    .set("Content-Type", "image/png")
    .set("X-File-Name", encodeURIComponent("Scratch.png"))
    .send(png);

beforeAll(async () => {
  h = await startApp({ configure: (b) => b.overrideProvider(STORAGE).useValue(store) });
  await h.addUser(SITE, "Siva Site", "blacker", "site_supervisor");
  await h.addUser(PM, "Prem Manager", "blacker", "project_manager");
  await h.addUser(DESIGNER, "Deepa Designer", "blacker", "designer");
  await h.addUser(EXEC, "Asha Exec", "blacker", "sales_executive");
  await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
  const client = await call("post", "/clients", MANAGER)
    .send({ kind: "individual", name: `Snag client ${RUN}` })
    .expect(201);
  const project = async (name: string): Promise<string> =>
    (
      await call("post", "/projects", MANAGER)
        .send({ name: `${name} ${RUN}`, clientId: client.body.id })
        .expect(201)
    ).body.id as string;
  projectId = await project("Snag 216/4");
  otherProjectId = await project("Snag other");
  for (const email of [SITE, DESIGNER])
    await call("post", `/projects/${projectId}/members`, MANAGER)
      .send({ userId: h.userId(email) })
      .expect(200);
});

afterAll(async () => {
  await h.close();
});

describe("snags and issues", () => {
  it("are raised by whoever is on site, numbered per project and kind", async () => {
    const body = {
      kind: "snag",
      title: "Wardrobe door scratched",
      details: "Left door, near the handle",
      location: "Bedroom 1",
      priority: "high",
      assignedTo: "Murugan (carpenter)",
      dueOn: "2020-01-15",
    };
    await raise(body, DESIGNER).expect(403);
    await raise(body, EXEC).expect(403);
    const snag = await raise(body).expect(200);
    snagId = snag.body.id as string;
    expect(snag.body).toMatchObject({
      project: { id: projectId },
      kind: "snag",
      number: 1,
      title: "Wardrobe door scratched",
      location: "Bedroom 1",
      priority: "high",
      assignedTo: "Murugan (carpenter)",
      status: "open",
      // Its day has long passed.
      late: true,
      raisedBy: "Siva Site",
      photos: [],
      // The supervisor puts it right; closing is for whoever inspects.
      actions: ["edit", "photo", "fix"],
    });
    const second = await raise({ kind: "snag", title: "Skirting gap" }).expect(200);
    expect(second.body).toMatchObject({ number: 2, priority: "normal", dueOn: null, late: false });
    const issue = await raise({ kind: "issue", title: "Client has not chosen the tile" }, PM).expect(200);
    issueId = issue.body.id as string;
    // Issues are counted on their own; the manager may close at once.
    expect(issue.body).toMatchObject({ kind: "issue", number: 1, actions: ["edit", "photo", "close"] });
  });

  it("are raised once when the sender chooses the id and sends it twice", async () => {
    const body = { id: CHOSEN, kind: "snag", title: "Loft shutter out of line" };
    const first = await raise(body).expect(200);
    expect(first.body).toMatchObject({ id: CHOSEN, number: 3 });
    // The phone did not hear the answer and sends it again, perhaps with a word changed meanwhile.
    const again = await raise({ ...body, title: "Loft shutter out of line (sent again)" }).expect(200);
    expect(again.body).toMatchObject({ id: CHOSEN, number: 3, title: "Loft shutter out of line" });
    const kept = await h.pool.query("SELECT count(*)::int AS n FROM app.site_items WHERE project_id = $1", [
      projectId,
    ]);
    expect(kept.rows[0].n).toBe(4);
    // The same id for something else is refused.
    expect((await raise({ ...body, kind: "issue" }).expect(409)).body.error.code).toBe("id_taken");
    expect((await raise(body, PM, otherProjectId).expect(409)).body.error.code).toBe("id_taken");
  });

  it("refuse what does not add up", async () => {
    await raise({ kind: "snag", title: " " }).expect(400);
    await raise({ kind: "defect", title: "Door" }).expect(400);
    await raise({ kind: "snag", title: "Door", priority: "urgent" }).expect(400);
    await raise({ kind: "snag", title: "Door", dueOn: "soon" }).expect(400);
    await raise({ kind: "snag", title: "Door", id: "x" }).expect(400);
    await raise({ kind: "snag", title: "Door", status: "closed" }).expect(400);
  });

  it("are read by those on the project, and by nobody else", async () => {
    const list = await call("get", `/projects/${projectId}/site-items`, DESIGNER).expect(200);
    expect(list.body).toMatchObject({
      project: { id: projectId },
      counts: { snag: { open: 3, fixed: 0, closed: 0 }, issue: { open: 1, fixed: 0, closed: 0 } },
      canRaise: false,
    });
    expect(list.body.items).toHaveLength(4);
    expect((list.body.items as { actions: string[] }[]).every((item) => item.actions.length === 0)).toBe(
      true,
    );
    const snags = await call("get", `/projects/${projectId}/site-items?kind=snag&status=open`, SITE).expect(
      200,
    );
    expect((snags.body.items as { kind: string }[]).map((item) => item.kind)).toEqual([
      "snag",
      "snag",
      "snag",
    ]);
    await call("get", `/projects/${projectId}/site-items?kind=defect`, SITE).expect(400);
    // Someone who is not on the project does not find it.
    await call("get", `/projects/${projectId}/site-items`, EXEC).expect(404);
    await call("get", `/site-items/${snagId}`, EXEC).expect(404);
    // The site supervisor is not on the other project.
    await call("get", `/projects/${otherProjectId}/site-items`, SITE).expect(404);
    await raise({ kind: "snag", title: "Door" }, SITE, otherProjectId).expect(404);
    await call("get", `/site-items/${snagId}`, UAE_ADMIN, "test-interiors").expect(404);
  });

  it("carry photos, each added once however often it is sent", async () => {
    await upload(snagId, PHOTO, DESIGNER).expect(403);
    const added = await upload(snagId, PHOTO).expect(200);
    expect(added.body.photos).toMatchObject([
      { id: PHOTO, fileName: "Scratch.png", contentType: "image/png" },
    ]);
    expect((await upload(snagId, PHOTO).expect(200)).body.photos).toHaveLength(1);
    expect(store.keys()).toHaveLength(1);
    const pdf = await call("post", `/site-items/${snagId}/photos/7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d`, SITE)
      .set("Content-Type", "application/pdf")
      .send(Buffer.from("%PDF-1.7"))
      .expect(400);
    expect(pdf.body.error.code).toBe("file_kind");
    const file = await call("get", `/site-items/${snagId}/photos/${PHOTO}/file`, DESIGNER).expect(200);
    expect(file.headers["content-type"]).toBe("image/png");
    const listed = await call("get", `/projects/${projectId}/site-items?kind=snag`, SITE).expect(200);
    expect(
      (listed.body.items as { id: string; photoCount: number }[]).find((item) => item.id === snagId)
        ?.photoCount,
    ).toBe(1);
  });

  it("go from open to fixed to closed: the site fixes, whoever inspects closes or opens again", async () => {
    const changed = await call("put", `/site-items/${snagId}`, SITE)
      .send({ title: "Wardrobe door scratched and dented", priority: "high", location: "Bedroom 1" })
      .expect(200);
    expect(changed.body).toMatchObject({ title: "Wardrobe door scratched and dented", details: null });
    await call("put", `/site-items/${snagId}`, DESIGNER).send({ title: "Door" }).expect(403);
    // An issue is not fixed; a snag is not closed by the one who fixed it.
    expect((await step(issueId, "fix", SITE).expect(409)).body.error.code).toBe("site_item_wrong_state");
    await step(snagId, "close", SITE).expect(403);
    const fixed = await step(snagId, "fix", SITE, { note: "Door replaced" }).expect(200);
    expect(fixed.body).toMatchObject({
      status: "fixed",
      fixedBy: "Siva Site",
      fixNote: "Door replaced",
      // The change above gave it no day any more.
      dueOn: null,
      late: false,
      actions: ["edit", "photo"],
    });
    expect((await step(snagId, "fix", SITE).expect(409)).body.error.code).toBe("site_item_wrong_state");
    // The inspection finds it is not right yet.
    await step(snagId, "reopen", PM).expect(400);
    const reopened = await step(snagId, "reopen", PM, { reason: "The new door is a shade off" }).expect(200);
    expect(reopened.body).toMatchObject({
      status: "open",
      fixedBy: null,
      fixNote: null,
      reopenReason: "The new door is a shade off",
      actions: ["edit", "photo", "fix", "close"],
    });
    await step(snagId, "fix", SITE, { note: "Shutter matched and replaced" }).expect(200);
    const closed = await step(snagId, "close", PM, { note: "Checked with the client" }).expect(200);
    expect(closed.body).toMatchObject({
      status: "closed",
      late: false,
      closedBy: "Prem Manager",
      closeNote: "Checked with the client",
      fixNote: "Shutter matched and replaced",
      actions: ["reopen"],
    });
    // Closed: nothing is changed or added until it is opened again.
    expect(
      (await call("put", `/site-items/${snagId}`, SITE).send({ title: "Door" }).expect(409)).body.error.code,
    ).toBe("site_item_wrong_state");
    expect((await upload(snagId, "8a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d").expect(409)).body.error.code).toBe(
      "site_item_wrong_state",
    );
    expect(
      (await call("delete", `/site-items/${snagId}/photos/${PHOTO}`, SITE).expect(409)).body.error.code,
    ).toBe("site_item_wrong_state");
    // The photo that is there already can still be sent again without harm.
    await upload(snagId, PHOTO).expect(200);
    expect((await step(snagId, "close", PM).expect(409)).body.error.code).toBe("site_item_wrong_state");

    const issue = await step(issueId, "close", PM, { note: "Tile chosen: Kajaria 600 x 600" }).expect(200);
    expect(issue.body).toMatchObject({ status: "closed", fixedBy: null, actions: ["reopen"] });
    const counts = await call("get", `/projects/${projectId}/site-items`, PM).expect(200);
    expect(counts.body.counts).toEqual({
      snag: { open: 2, fixed: 0, closed: 1 },
      issue: { open: 0, fixed: 0, closed: 1 },
    });
    // What is open comes first.
    expect((counts.body.items as { status: string }[]).map((item) => item.status)).toEqual([
      "open",
      "open",
      "closed",
      "closed",
    ]);
    const audit = await h.pool.query(
      "SELECT count(*)::int AS n FROM app.audit_events WHERE entity_type = 'site_item' AND entity_id = $1",
      [snagId],
    );
    // Raised, changed, fixed, opened again, fixed, closed.
    expect(audit.rows[0].n).toBe(6);
  });

  it("let a photo be removed while the snag is open", async () => {
    const open = await raise({ kind: "snag", title: "Handle loose" }).expect(200);
    const id = open.body.id as string;
    await upload(id, PHOTO.replace(/^6/, "9")).expect(200);
    await call("delete", `/site-items/${id}/photos/${PHOTO.replace(/^6/, "9")}`, DESIGNER).expect(403);
    const removed = await call("delete", `/site-items/${id}/photos/${PHOTO.replace(/^6/, "9")}`, SITE).expect(
      200,
    );
    expect(removed.body.photos).toEqual([]);
    await call("delete", `/site-items/${id}/photos/${PHOTO.replace(/^6/, "9")}`, SITE).expect(404);
  });
});
