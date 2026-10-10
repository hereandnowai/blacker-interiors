import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const SITE = "insp-supervisor@blacker.example";
const PM = "insp-pm@blacker.example";
const DESIGNER = "insp-designer@blacker.example";
const EXEC = "insp-exec@blacker.example";
const MANAGER = "insp-manager@blacker.example";
const UAE_ADMIN = "admin@test-interiors.example";
const RUN = String(Date.now()).slice(-6);
const NAME = `Kitchen check ${RUN}`;
const CHOSEN = "4a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
let projectId = "";
let otherProjectId = "";
let templateId = "";
let inspectionId = "";
interface Point {
  id: string;
  point: string;
  result: string | null;
  note: string | null;
  snag: { id: string; number: number; status: string } | null;
  canRaiseSnag: boolean;
}

const call = (
  method: "get" | "post" | "put" | "patch" | "delete",
  path: string,
  email: string,
  tenant = "blacker",
) => h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
const start = (body: Record<string, unknown>, email = SITE, project = projectId) =>
  call("post", `/projects/${project}/inspections`, email).send(body);
const answer = (id: string, body: Record<string, unknown>, email = SITE) =>
  call("put", `/inspections/${id}/answers`, email).send(body);

beforeAll(async () => {
  h = await startApp();
  await h.addUser(SITE, "Siva Site", "blacker", "site_supervisor");
  await h.addUser(PM, "Prem Manager", "blacker", "project_manager");
  await h.addUser(DESIGNER, "Deepa Designer", "blacker", "designer");
  await h.addUser(EXEC, "Asha Exec", "blacker", "sales_executive");
  await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
  const client = await call("post", "/clients", MANAGER)
    .send({ kind: "individual", name: `Inspection client ${RUN}` })
    .expect(201);
  const project = async (name: string): Promise<string> =>
    (
      await call("post", "/projects", MANAGER)
        .send({ name: `${name} ${RUN}`, clientId: client.body.id })
        .expect(201)
    ).body.id as string;
  projectId = await project("Inspection 216/4");
  otherProjectId = await project("Inspection other");
  for (const email of [SITE, DESIGNER])
    await call("post", `/projects/${projectId}/members`, MANAGER)
      .send({ userId: h.userId(email) })
      .expect(200);
});

afterAll(async () => {
  await h.close();
});

describe("checklists", () => {
  it("are kept by whoever inspects, by name, and come with a starter", async () => {
    const body = { name: NAME, points: ["Shutters line up", " Hob is level ", "Sink does not leak"] };
    await call("post", "/inspection-templates", SITE).send(body).expect(403);
    const made = await call("post", "/inspection-templates", PM).send(body).expect(201);
    templateId = made.body.id as string;
    expect(
      (
        await call("post", "/inspection-templates", PM)
          .send({ ...body, name: NAME.toUpperCase() })
          .expect(409)
      ).body.error.code,
    ).toBe("template_name_taken");
    await call("post", "/inspection-templates", PM).send({ name: NAME, points: [] }).expect(400);
    await call("post", "/inspection-templates", PM)
      .send({ name: " ", points: ["A"] })
      .expect(400);
    const listed = await call("get", "/inspection-templates", SITE).expect(200);
    expect(listed.body.canManage).toBe(false);
    expect(listed.body.items).toContainEqual({
      id: templateId,
      name: NAME,
      pointCount: 3,
      points: ["Shutters line up", "Hob is level", "Sink does not leak"],
    });
    expect(listed.body.items).toContainEqual({ id: "starter", name: null, pointCount: 10, points: [] });
    await call("put", `/inspection-templates/${templateId}`, PM)
      .send({ name: NAME, points: ["Shutters line up", "Hob is level"] })
      .expect(200);
    await call("put", `/inspection-templates/${templateId}`, SITE).send(body).expect(403);
    // Everyone who sees projects sees the checklists.
    await call("get", "/inspection-templates", EXEC).expect(200);
  });
});

describe("inspections", () => {
  it("start from a checklist, once however often they are sent", async () => {
    await start({ templateId }, DESIGNER).expect(403);
    const started = await start({ id: CHOSEN, templateId, inspectedOn: "2026-09-01" }).expect(200);
    inspectionId = started.body.id as string;
    expect(started.body).toMatchObject({
      id: CHOSEN,
      project: { id: projectId },
      title: NAME,
      inspectedOn: "2026-09-01",
      status: "open",
      startedBy: "Siva Site",
      counts: { pass: 0, fail: 0, na: 0, open: 2 },
      // The supervisor fills it in; saying it is done is for whoever inspects.
      actions: ["answer"],
    });
    expect((started.body.points as Point[]).map((p) => [p.point, p.result])).toEqual([
      ["Shutters line up", null],
      ["Hob is level", null],
    ]);
    await start({ id: CHOSEN, templateId }).expect(200);
    const kept = await h.pool.query("SELECT count(*)::int AS n FROM app.inspections WHERE project_id = $1", [
      projectId,
    ]);
    expect(kept.rows[0].n).toBe(1);
    expect((await start({ id: CHOSEN, templateId }, PM, otherProjectId).expect(409)).body.error.code).toBe(
      "id_taken",
    );
    expect(
      (await start({ templateId: "018f4e6a-0000-7000-8000-000000000001" }).expect(400)).body.error.code,
    ).toBe("no_such_template");
    expect((await start({ templateId, inspectedOn: "2999-01-01" }).expect(409)).body.error.code).toBe(
      "day_in_future",
    );
    await start({ templateId: "mine" }).expect(400);
    // The starter, in the language that is asked for.
    const starter = await start({ templateId: "starter", locale: "en" }, PM).expect(200);
    expect(starter.body).toMatchObject({ title: "Before handover", counts: { open: 10 } });
    expect((starter.body.points as Point[])[0]?.point).toBe(
      "Doors and shutters line up and close without rubbing",
    );
    expect(starter.body.actions).toEqual(["answer", "done", "delete"]);
    await call("delete", `/inspections/${starter.body.id as string}`, SITE).expect(403);
    await call("delete", `/inspections/${starter.body.id as string}`, PM).expect(200);
    await call("get", `/inspections/${starter.body.id as string}`, PM).expect(404);
  });

  it("are read by those on the project, and by nobody else", async () => {
    const list = await call("get", `/projects/${projectId}/inspections`, DESIGNER).expect(200);
    expect(list.body).toMatchObject({ canStart: false, items: [{ id: inspectionId, title: NAME }] });
    expect((await call("get", `/inspections/${inspectionId}`, DESIGNER).expect(200)).body.actions).toEqual(
      [],
    );
    await call("get", `/projects/${projectId}/inspections`, EXEC).expect(404);
    await call("get", `/projects/${otherProjectId}/inspections`, SITE).expect(404);
    await call("get", `/inspections/${inspectionId}`, UAE_ADMIN, "test-interiors").expect(404);
  });

  it("keep what was found point by point; a point that fails becomes a snag, once", async () => {
    const before = (await call("get", `/inspections/${inspectionId}`, SITE).expect(200)).body
      .points as Point[];
    const [shutters, hob] = before.map((p) => p.id) as [string, string];
    await answer(inspectionId, { points: [{ id: shutters, result: "pass" }] }, DESIGNER).expect(403);
    const first = await answer(inspectionId, { points: [{ id: shutters, result: "pass" }] }).expect(200);
    // The other point stays as it was.
    expect(first.body.counts).toEqual({ pass: 1, fail: 0, na: 0, open: 1 });
    const failed = await answer(inspectionId, {
      notes: "Checked with the client present",
      points: [{ id: hob, result: "fail", note: "Tilts to the left" }],
    }).expect(200);
    expect(failed.body).toMatchObject({
      notes: "Checked with the client present",
      counts: { pass: 1, fail: 1, na: 0, open: 0 },
    });
    expect((failed.body.points as Point[])[1]).toMatchObject({
      result: "fail",
      note: "Tilts to the left",
      snag: null,
      canRaiseSnag: true,
    });
    for (const bad of [
      { points: [{ id: shutters, result: "maybe" }] },
      {
        points: [
          { id: shutters, result: "pass" },
          { id: shutters, result: "fail" },
        ],
      },
      { points: [{ id: "x", result: "pass" }] },
    ])
      await answer(inspectionId, bad).expect(400);
    expect(
      (
        await answer(inspectionId, {
          points: [{ id: "018f4e6a-0000-7000-8000-000000000001", result: "pass" }],
        }).expect(400)
      ).body.error.code,
    ).toBe("no_such_point");

    // Only a point that failed becomes a snag.
    const snag = (point: string, email = SITE) =>
      call("post", `/inspections/${inspectionId}/points/${point}/snag`, email);
    expect((await snag(shutters).expect(409)).body.error.code).toBe("point_not_failed");
    await snag(hob, DESIGNER).expect(403);
    const raised = await snag(hob).expect(200);
    const point = (raised.body.points as Point[])[1];
    expect(point).toMatchObject({ snag: { number: 1, status: "open" }, canRaiseSnag: false });
    await snag(hob).expect(200);
    const snags = await call("get", `/projects/${projectId}/site-items?kind=snag`, SITE).expect(200);
    expect(snags.body.items).toMatchObject([
      { id: point?.snag?.id, title: "Hob is level", details: "Tilts to the left", status: "open" },
    ]);
  });

  it("are done when whoever inspects says so, with every point looked at, and can be opened again", async () => {
    const points = (await call("get", `/inspections/${inspectionId}`, PM).expect(200)).body.points as Point[];
    const hob = points[1]?.id ?? "";
    // A finding taken away leaves a point that has not been looked at.
    await answer(inspectionId, { points: [{ id: hob, result: null }] }).expect(200);
    await call("post", `/inspections/${inspectionId}/done`, SITE).expect(403);
    expect((await call("post", `/inspections/${inspectionId}/done`, PM).expect(409)).body.error.code).toBe(
      "points_unanswered",
    );
    await answer(inspectionId, { points: [{ id: hob, result: "fail", note: "Tilts to the left" }] }).expect(
      200,
    );
    const done = await call("post", `/inspections/${inspectionId}/done`, PM).expect(200);
    expect(done.body).toMatchObject({ status: "done", doneBy: "Prem Manager", actions: ["reopen"] });
    expect(done.body.doneAt).not.toBeNull();
    // Done: nothing is answered, and it is not removed.
    expect(
      (await answer(inspectionId, { points: [{ id: hob, result: "pass" }] }).expect(409)).body.error.code,
    ).toBe("inspection_done");
    expect((await call("post", `/inspections/${inspectionId}/done`, PM).expect(409)).body.error.code).toBe(
      "inspection_done",
    );
    const open = await call("post", `/inspections/${inspectionId}/reopen`, PM).expect(200);
    // A snag was raised from it, so it stays even while it is open.
    expect(open.body).toMatchObject({ status: "open", doneBy: null, actions: ["answer", "done"] });
    expect((await call("delete", `/inspections/${inspectionId}`, PM).expect(409)).body.error.code).toBe(
      "inspection_in_use",
    );
    expect((await call("post", `/inspections/${inspectionId}/reopen`, PM).expect(409)).body.error.code).toBe(
      "inspection_open",
    );
    // The checklist can go; the inspection keeps its points.
    await call("delete", `/inspection-templates/${templateId}`, SITE).expect(403);
    await call("delete", `/inspection-templates/${templateId}`, PM).expect(200);
    await call("delete", `/inspection-templates/${templateId}`, PM).expect(404);
    expect((await call("get", `/inspections/${inspectionId}`, PM).expect(200)).body.points).toHaveLength(2);
    const audit = await h.pool.query(
      "SELECT count(*)::int AS n FROM app.audit_events WHERE entity_type = 'inspection' AND entity_id = $1",
      [inspectionId],
    );
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(8);
  });
});
