import { createMemoryStore } from "@designos/integrations-storage";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { STORAGE } from "../src/tokens.js";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const DESIGNER = "plan-designer@blacker.example";
const EXEC = "plan-exec@blacker.example";
const SITE = "plan-site@blacker.example";
const MANAGER = "plan-manager@blacker.example";
const PM = "plan-pm@blacker.example";
const UAE_ADMIN = "admin@test-interiors.example";
const RUN = String(Date.now()).slice(-6);
let projectId = "";
let otherProjectId = "";
let planId = "";
const store = createMemoryStore();
/** The first bytes say what a file is: a PNG, a JPEG, and a PDF. */
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(RUN)]);
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(RUN)]);
const pdf = Buffer.from(`%PDF-1.7 ${RUN}`);
const PICTURE = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const OTHER_PICTURE = "1b2c3d4e-5f6a-4b7c-9d8e-0f1a2b3c4d5e";

const call = (
  method: "get" | "post" | "put" | "patch" | "delete",
  path: string,
  email: string,
  tenant = "blacker",
) => h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
const room = (name: string, type: string, width: string, length: string) => ({ name, type, width, length });
/** Three rooms of the reference plan 213/4, as its drawing states them. */
const ROOMS = [
  room("Bed room", "bedroom", `10'0"`, `12'0"`),
  room("Living", "living", `11'6"`, `14'4.5"`),
  room("Kitchen", "kitchen", `9'0"`, `9'6"`),
];

beforeAll(async () => {
  h = await startApp({ configure: (b) => b.overrideProvider(STORAGE).useValue(store) });
  await h.addUser(DESIGNER, "Deepa Designer", "blacker", "designer");
  await h.addUser(EXEC, "Asha Exec", "blacker", "sales_executive");
  await h.addUser(SITE, "Siva Site", "blacker", "site_supervisor");
  await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
  await h.addUser(PM, "Prem Manager", "blacker", "project_manager");
  const client = await call("post", "/clients", MANAGER)
    .send({ kind: "individual", name: `Plan client ${RUN}` })
    .expect(201);
  const project = async (name: string): Promise<string> =>
    (
      await call("post", "/projects", MANAGER)
        .send({ name: `${name} ${RUN}`, clientId: client.body.id })
        .expect(201)
    ).body.id as string;
  projectId = await project("Plan 213/4");
  otherProjectId = await project("Plan other");
  for (const email of [DESIGNER, SITE])
    await call("post", `/projects/${projectId}/members`, MANAGER)
      .send({ userId: h.userId(email) })
      .expect(200);
});

afterAll(async () => {
  await h.close();
});

describe("a project's floor plans", () => {
  it("start from a typed room list, with every area worked out from the stated size", async () => {
    const empty = await call("get", `/projects/${projectId}/floor-plans`, DESIGNER).expect(200);
    expect(empty.body).toMatchObject({
      project: { id: projectId },
      areaUnit: "sqft",
      lengthUnit: "ft",
      canWrite: true,
      items: [],
    });
    expect(empty.body.roomTypes).toContain("master_bedroom");
    const made = await call("post", `/projects/${projectId}/floor-plans`, DESIGNER)
      .send({ name: "  Flat 213/4  ", rooms: [...ROOMS, room("", "other", "", "")] })
      .expect(201);
    planId = made.body.id as string;
    expect(made.body).toMatchObject({
      name: "Flat 213/4",
      sourceKind: "form",
      status: "draft",
      roomCount: 3,
      // 120 + 165.3125 + 85.5 sq.ft.
      area: "370.81",
      areaUnit: "sqft",
      verifiedBy: null,
      verifiedAt: null,
      rooms: [
        { key: "r1", name: "Bed room", type: "bedroom", area: "120.00", stated: `10'0" x 12'0"` },
        { key: "r2", name: "Living", type: "living", area: "165.31", stated: `11'6" x 14'4.5"` },
        { key: "r3", name: "Kitchen", type: "kitchen", area: "85.50", stated: `9'0" x 9'6"` },
      ],
      actions: ["edit", "edit_rooms", "picture", "delete", "verify"],
    });
    // The document is the plan itself: whole micrometres, the rooms as rectangles with walls around them.
    expect(made.body.data).toMatchObject({
      schemaVersion: 1,
      id: planId,
      units: "um",
      source: { kind: "form" },
      verification: { status: "draft" },
    });
    expect(made.body.data.levels[0].rooms[0]).toMatchObject({
      polygon: [
        { x: 150_000, y: 150_000 },
        { x: 3_198_000, y: 150_000 },
        { x: 3_198_000, y: 3_807_600 },
        { x: 150_000, y: 3_807_600 },
      ],
      statedDimensions: { widthUm: 3_048_000, heightUm: 3_657_600 },
    });
    expect((made.body.data.levels[0].walls as unknown[]).length).toBeGreaterThan(3);
    const listed = await call("get", `/projects/${projectId}/floor-plans`, SITE).expect(200);
    expect(listed.body).toMatchObject({
      canWrite: false,
      items: [{ id: planId, name: "Flat 213/4", status: "draft", roomCount: 3, area: "370.81" }],
    });
    const audit = await call("get", "/audit-events?entityType=floor_plan", MANAGER);
    if (audit.status === 200)
      expect((audit.body.items as { entityId: string }[]).some((e) => e.entityId === planId)).toBe(true);
  });

  it("read a bare number in the workspace's own unit, and say what in a list cannot be read", async () => {
    const bare = await call("post", `/projects/${projectId}/floor-plans`, DESIGNER)
      .send({
        name: "Bare numbers",
        rooms: [room("Study", "study", "10", "8.5"), room("Store", "other", "2 m", "1500mm")],
      })
      .expect(201);
    expect(bare.body.rooms).toMatchObject([
      { name: "Study", area: "85.00", stated: "10 x 8.5" },
      // 2 m by 1.5 m is 3 sq.m, which is 32.29 sq.ft.
      { name: "Store", area: "32.29" },
    ]);
    await call("delete", `/floor-plans/${bare.body.id as string}`, DESIGNER).expect(204);
    const wrong = await call("post", `/projects/${projectId}/floor-plans`, DESIGNER)
      .send({
        name: "Wrong",
        rooms: [ROOMS[0], room("", "garage", "ten", `5'12"`), room("Tiny", "other", "1 cm", "500 m")],
      })
      .expect(400);
    expect(wrong.body.error).toMatchObject({
      code: "room_list_invalid",
      details: [
        { index: 1, field: "name", code: "missing" },
        { index: 1, field: "type", code: "unknown_type" },
        { index: 1, field: "width", code: "not_a_length" },
        { index: 1, field: "length", code: "not_a_length" },
        { index: 2, field: "width", code: "too_small" },
        { index: 2, field: "length", code: "too_large" },
      ],
    });
    await call("post", `/projects/${projectId}/floor-plans`, DESIGNER).send({ rooms: ROOMS }).expect(400);
    await call("post", `/projects/${projectId}/floor-plans`, DESIGNER)
      .send({ name: "Too many", rooms: Array.from({ length: 61 }, () => ROOMS[0]) })
      .expect(400);
    const after = await call("get", `/projects/${projectId}/floor-plans`, DESIGNER).expect(200);
    expect(after.body.items).toHaveLength(1);
  });

  it("start blank when no room is typed, to be drawn", async () => {
    const blank = await call("post", `/projects/${projectId}/floor-plans`, DESIGNER)
      .send({ name: "To trace" })
      .expect(201);
    expect(blank.body).toMatchObject({
      sourceKind: "manual",
      status: "draft",
      roomCount: 0,
      area: "0.00",
      rooms: [],
      actions: ["edit", "picture", "delete", "verify"],
    });
    expect(blank.body.data).toMatchObject({ source: { kind: "manual" }, scale: { status: "uncalibrated" } });
    // Nothing to check yet, and no room list to type again.
    expect(
      (await call("post", `/floor-plans/${blank.body.id as string}/verify`, DESIGNER).expect(409)).body.error
        .code,
    ).toBe("plan_empty");
    expect(
      (
        await call("put", `/floor-plans/${blank.body.id as string}/rooms`, DESIGNER)
          .send({ name: "To trace", rooms: ROOMS })
          .expect(409)
      ).body.error.code,
    ).toBe("plan_not_from_list");
    await call("delete", `/floor-plans/${blank.body.id as string}`, DESIGNER).expect(204);
    await call("get", `/floor-plans/${blank.body.id as string}`, DESIGNER).expect(404);
    await call("delete", `/floor-plans/${blank.body.id as string}`, DESIGNER).expect(404);
  });

  it("are verified by someone who may, and are a draft again when they change", async () => {
    await call("post", `/floor-plans/${planId}/verify`, EXEC).expect(403);
    await call("post", `/floor-plans/${planId}/verify`, SITE).expect(403);
    const verified = await call("post", `/floor-plans/${planId}/verify`, DESIGNER).expect(200);
    expect(verified.body).toMatchObject({
      status: "verified",
      verifiedBy: "Deepa Designer",
      actions: ["edit", "edit_rooms", "picture", "delete", "unverify"],
    });
    expect(verified.body.verifiedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(verified.body.data.verification).toMatchObject({
      status: "verified",
      verifiedBy: h.userId(DESIGNER),
    });
    // The room list typed again: the kitchen is wider. What was checked is no longer what is there.
    const changed = await call("put", `/floor-plans/${planId}/rooms`, DESIGNER)
      .send({
        name: "Flat 213/4, as built",
        rooms: [ROOMS[0], ROOMS[1], room("Kitchen", "kitchen", `10'0"`, `9'6"`)],
      })
      .expect(200);
    expect(changed.body).toMatchObject({
      name: "Flat 213/4, as built",
      status: "draft",
      verifiedBy: null,
      verifiedAt: null,
      area: "380.31",
      rooms: [{ area: "120.00" }, { area: "165.31" }, { area: "95.00" }],
    });
    expect(
      (
        await call("put", `/floor-plans/${planId}/rooms`, DESIGNER)
          .send({ name: "Empty", rooms: [] })
          .expect(400)
      ).body.error.code,
    ).toBe("room_list_empty");
    await call("post", `/floor-plans/${planId}/verify`, PM).expect(200);
    const back = await call("post", `/floor-plans/${planId}/unverify`, PM).expect(200);
    expect(back.body).toMatchObject({ status: "draft", verifiedBy: null });
    expect(back.body.data.verification).toEqual({ status: "draft" });
  });

  it("are written again as a whole by the editor, checked against the schema and by what can be drawn", async () => {
    const before = await call("get", `/floor-plans/${planId}`, DESIGNER).expect(200);
    const data = before.body.data as {
      id: string;
      levels: { rooms: { name: string; polygon: { x: number; y: number }[] }[]; openings: unknown[] }[];
      verification: unknown;
    };
    await call("post", `/floor-plans/${planId}/verify`, DESIGNER).expect(200);
    // The bed room is made a metre deeper, and a door is put in its first wall.
    const room0 = data.levels[0]?.rooms[0];
    if (room0)
      room0.polygon = [
        room0.polygon[0],
        room0.polygon[1],
        { x: 3_198_000, y: 4_807_600 },
        { x: 150_000, y: 4_807_600 },
      ] as typeof room0.polygon;
    data.levels[0]?.openings.push({
      id: "d1",
      wallId: "w1",
      kind: "door",
      offsetUm: 300_000,
      widthUm: 900_000,
      provenance: { by: "manual" },
    });
    // Whatever the document says of itself, a saved plan is a draft.
    data.verification = { status: "verified" };
    const saved = await call("put", `/floor-plans/${planId}`, DESIGNER)
      .send({ name: "Flat 213/4, drawn", data })
      .expect(200);
    expect(saved.body).toMatchObject({ name: "Flat 213/4, drawn", status: "draft", verifiedBy: null });
    // 3.048 m by 4.6576 m is 152.81 sq.ft.
    expect(saved.body.rooms[0]).toMatchObject({ area: "152.81" });
    expect(saved.body.data.levels[0].openings).toHaveLength(1);
    expect(saved.body.data.verification).toEqual({ status: "draft" });

    const refused = async (body: object): Promise<string> =>
      (
        await call("put", `/floor-plans/${planId}`, DESIGNER)
          .send(body)
          .expect((r) => [400, 409].includes(r.status))
      ).body.error.code as string;
    expect(await refused({ name: "x", data: { ...data, extra: true } })).toBe("plan_invalid");
    expect(await refused({ name: "x", data: { ...data, schemaVersion: 2 } })).toBe("plan_unknown_version");
    expect(await refused({ name: "x", data: "a plan" })).toBe("plan_not_a_plan");
    expect(await refused({ name: "x", data: { ...data, id: "5b0c7f0e-8d1a-4c3b-9e2f-1a2b3c4d5e6f" } })).toBe(
      "plan_other_id",
    );
    const undrawable = JSON.parse(JSON.stringify(data)) as typeof data;
    undrawable.levels[0]?.openings.push({
      id: "d2",
      wallId: "nowhere",
      kind: "door",
      offsetUm: 0,
      widthUm: 900_000,
      provenance: { by: "manual" },
    });
    const cannot = await call("put", `/floor-plans/${planId}`, DESIGNER)
      .send({ name: "x", data: undrawable })
      .expect(400);
    expect(cannot.body.error).toMatchObject({
      code: "plan_invalid",
      details: [{ code: "opening_unknown_wall", id: "d2" }],
    });
    // Nothing of what was refused was kept.
    const after = await call("get", `/floor-plans/${planId}`, DESIGNER).expect(200);
    expect(after.body).toMatchObject({ name: "Flat 213/4, drawn" });
    expect(after.body.data.levels[0].openings).toHaveLength(1);
  });

  it("are seen by whoever sees the project, and changed only by those who may", async () => {
    // On the team, reading only.
    expect((await call("get", `/floor-plans/${planId}`, SITE).expect(200)).body.actions).toEqual([]);
    await call("post", `/projects/${projectId}/floor-plans`, SITE).send({ name: "x" }).expect(403);
    await call("put", `/floor-plans/${planId}/rooms`, SITE).send({ name: "x", rooms: ROOMS }).expect(403);
    await call("delete", `/floor-plans/${planId}`, SITE).expect(403);
    // May write plans, but is not on this project's team: as if it were not there.
    await call("get", `/projects/${projectId}/floor-plans`, EXEC).expect(404);
    await call("get", `/floor-plans/${planId}`, EXEC).expect(404);
    await call("post", `/projects/${projectId}/floor-plans`, EXEC).send({ name: "x" }).expect(404);
    await call("delete", `/floor-plans/${planId}`, EXEC).expect(404);
    // Someone who sees every project, without being on the team.
    expect((await call("get", `/floor-plans/${planId}`, PM).expect(200)).body.actions).toEqual([
      "edit",
      "edit_rooms",
      "picture",
      "delete",
      "verify",
    ]);
    expect((await call("get", `/projects/${otherProjectId}/floor-plans`, PM).expect(200)).body.items).toEqual(
      [],
    );
    // Another workspace sees nothing of it.
    await call("get", `/floor-plans/${planId}`, UAE_ADMIN, "test-interiors").expect(404);
    await call("get", `/projects/${projectId}/floor-plans`, UAE_ADMIN, "test-interiors").expect(404);
    await call("get", "/floor-plans/not-an-id", DESIGNER).expect(400);
  });

  it("carry one picture of the drawing to trace over, which goes when it is replaced or the plan is removed", async () => {
    const made = await call("post", `/projects/${projectId}/floor-plans`, DESIGNER)
      .send({ name: "Traced" })
      .expect(201);
    const id = made.body.id as string;
    expect(made.body).toMatchObject({ picture: null, actions: ["edit", "picture", "delete", "verify"] });
    const upload = (pictureId: string, body: Buffer, type: string, email = DESIGNER) =>
      call("post", `/floor-plans/${id}/picture/${pictureId}`, email)
        .set("Content-Type", type)
        .set("X-File-Name", encodeURIComponent("Plan 213-4.png"))
        .send(body);
    const added = await upload(PICTURE, png, "image/png").expect(200);
    expect(added.body).toMatchObject({
      sourceKind: "image",
      status: "draft",
      picture: { id: PICTURE, fileName: "Plan 213-4.png" },
    });
    // Traced at a provisional scale until one known length says the true one.
    expect(added.body.data).toMatchObject({
      source: { kind: "image", assetId: PICTURE },
      scale: { status: "uncalibrated", umPerPixel: 10_000 },
    });
    expect(added.body.data.source.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(store.keys().filter((k) => k.includes("floor_plan_source"))).toHaveLength(1);
    // The picture comes back as it was sent, to whoever sees the project.
    const file = await call("get", `/floor-plans/${id}/picture/file`, SITE)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          done(null, Buffer.concat(chunks));
        });
      });
    expect(file.status).toBe(200);
    expect(file.headers["content-type"]).toBe("image/png");
    expect(Buffer.compare(file.body as Buffer, png)).toBe(0);
    // Sent again, nothing changes; another picture takes its place, and the first is gone from the store.
    await upload(PICTURE, png, "image/png").expect(200);
    const replaced = await upload(OTHER_PICTURE, jpeg, "image/jpeg").expect(200);
    expect(replaced.body.picture).toMatchObject({ id: OTHER_PICTURE, fileName: "Plan 213-4.jpg" });
    expect(store.keys().filter((k) => k.includes("floor_plan_source"))).toHaveLength(1);
    // What is not a picture is refused by what it is, not by what it says it is.
    expect((await upload(PICTURE, pdf, "image/png").expect(400)).body.error.code).toBe("file_kind");
    expect((await upload(PICTURE, Buffer.alloc(0), "image/png").expect(400)).body.error.code).toBe(
      "file_missing",
    );
    await upload(PICTURE, png, "image/png", SITE).expect(403);
    await upload(PICTURE, png, "image/png", EXEC).expect(404);
    // The picture is taken away: what was traced stays, as a plan that is drawn.
    const without = await call("delete", `/floor-plans/${id}/picture`, DESIGNER).expect(200);
    expect(without.body).toMatchObject({ sourceKind: "manual", picture: null });
    expect(without.body.data.source).toEqual({ kind: "manual" });
    expect(without.body.data.scale).toEqual({ status: "uncalibrated" });
    expect(store.keys().filter((k) => k.includes("floor_plan_source"))).toHaveLength(0);
    await call("delete", `/floor-plans/${id}/picture`, DESIGNER).expect(404);
    await call("get", `/floor-plans/${id}/picture/file`, DESIGNER).expect(404);
    // A plan that is removed takes its picture with it.
    await upload(PICTURE, png, "image/png").expect(200);
    await call("delete", `/floor-plans/${id}`, DESIGNER).expect(204);
    expect(store.keys().filter((k) => k.includes("floor_plan_source"))).toHaveLength(0);
  });

  it("work in the UAE workspace in metres and square metres", async () => {
    const uae = (method: "get" | "post", path: string) => call(method, path, UAE_ADMIN, "test-interiors");
    const client = await uae("post", "/clients")
      .send({ kind: "individual", name: `Plan villa client ${RUN}` })
      .expect(201);
    const project = await uae("post", "/projects")
      .send({ name: `Plan villa ${RUN}`, clientId: client.body.id })
      .expect(201);
    const made = await uae("post", `/projects/${project.body.id as string}/floor-plans`)
      .send({
        name: "Villa",
        rooms: [room("Majlis", "living", "6", "4.5"), room("Bedroom", "bedroom", `10'0"`, `12'0"`)],
      })
      .expect(201);
    expect(made.body).toMatchObject({
      areaUnit: "sqm",
      lengthUnit: "m",
      // 27 sq.m and 11.148 sq.m.
      area: "38.15",
      rooms: [{ area: "27.00" }, { area: "11.15" }],
    });
  });
});
