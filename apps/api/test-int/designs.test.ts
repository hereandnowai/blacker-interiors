import { createMemoryStore } from "@designos/integrations-storage";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { JobQueue } from "../src/imports/job-queue.js";
import { JOB_QUEUE, STORAGE } from "../src/tokens.js";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const DESIGNER = "design-designer@blacker.example";
const PM = "design-pm@blacker.example";
const MANAGER = "design-manager@blacker.example";
const EXEC = "design-exec@blacker.example";
const SITE = "design-site@blacker.example";
const ESTIMATOR = "design-estimator@blacker.example";
const UAE_ADMIN = "admin@test-interiors.example";
const RUN = String(Date.now()).slice(-6);
let projectId = "";
let otherProjectId = "";
let planId = "";
let otherPlanId = "";
let designId = "";
let wardrobeId = "";
const store = createMemoryStore();
// Enough of a file to be recognised as what it is.
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(RUN)]);
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(RUN)]);
const PICTURE = "2c3d4e5f-6a7b-4c8d-8e9f-0a1b2c3d4e5f";
const OTHER_PICTURE = "3d4e5f6a-7b8c-4d9e-9f0a-1b2c3d4e5f6a";
const THIRD_PICTURE = "4e5f6a7b-8c9d-4e0f-8a1b-2c3d4e5f6a7b";
const queued: { name: string; data: Record<string, unknown> }[] = [];
const queue: JobQueue = {
  enqueue: (name, data) => {
    queued.push({ name, data });
    return Promise.resolve();
  },
  close: () => Promise.resolve(),
};

const call = (
  method: "get" | "post" | "put" | "patch" | "delete",
  path: string,
  email: string,
  tenant = "blacker",
) => h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
const room = (name: string, type: string, width: string, length: string) => ({ name, type, width, length });
/** The design as its page saves it: a style, a palette, and the bedroom with what goes into it. */
const saved = (items: Record<string, unknown>[]) => ({
  name: "Warm and plain",
  style: "indian_contemporary",
  budgetTier: "premium",
  palette: ["#FBF3E4", "#1f5c4d"],
  brief: "Warm wood, brass handles.",
  rooms: [
    {
      roomKey: "r1",
      name: "Bed room",
      type: "bedroom",
      finishes: "Walnut veneer",
      lighting: "Warm cove light",
      ceiling: "",
      items,
    },
    { roomKey: "r2", name: "Living", type: "living", flooring: "Vitrified tile", items: [] },
  ],
});

beforeAll(async () => {
  h = await startApp({
    configure: (b) => b.overrideProvider(JOB_QUEUE).useValue(queue).overrideProvider(STORAGE).useValue(store),
  });
  await h.addUser(DESIGNER, "Deepa Designer", "blacker", "designer");
  await h.addUser(PM, "Prem Manager", "blacker", "project_manager");
  await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
  await h.addUser(EXEC, "Asha Exec", "blacker", "sales_executive");
  await h.addUser(SITE, "Siva Site", "blacker", "site_supervisor");
  await h.addUser(ESTIMATOR, "Esha Estimator", "blacker", "estimator");
  const client = await call("post", "/clients", MANAGER)
    .send({ kind: "individual", name: `Design client ${RUN}` })
    .expect(201);
  const project = async (name: string): Promise<string> =>
    (
      await call("post", "/projects", MANAGER)
        .send({ name: `${name} ${RUN}`, clientId: client.body.id })
        .expect(201)
    ).body.id as string;
  projectId = await project("Design 213/4");
  otherProjectId = await project("Design other");
  for (const email of [DESIGNER, SITE])
    await call("post", `/projects/${projectId}/members`, MANAGER)
      .send({ userId: h.userId(email) })
      .expect(200);
  const plan = async (id: string): Promise<string> =>
    (
      await call("post", `/projects/${id}/floor-plans`, PM)
        .send({
          name: "Flat",
          rooms: [
            room("Bed room", "bedroom", `10'0"`, `12'0"`),
            room("Living", "living", `11'6"`, `14'4.5"`),
          ],
        })
        .expect(201)
    ).body.id as string;
  planId = await plan(projectId);
  otherPlanId = await plan(otherProjectId);
  wardrobeId = (
    await call("post", "/catalog/items", ESTIMATOR)
      .send({ name: `Wardrobe ${RUN}`, category: "module", pricing: "unit", unit: "no" })
      .expect(201)
  ).body.id as string;
});

afterAll(async () => {
  await h.close();
});

describe("a project's designs", () => {
  it("start on a floor plan of the project, with that plan's rooms", async () => {
    const empty = await call("get", `/projects/${projectId}/designs`, DESIGNER).expect(200);
    expect(empty.body).toMatchObject({
      project: { id: projectId },
      canWrite: true,
      plans: [{ id: planId, name: "Flat", status: "draft", roomCount: 2 }],
      items: [],
    });
    const made = await call("post", `/projects/${projectId}/designs`, DESIGNER)
      .send({ name: " First look ", floorPlanId: planId })
      .expect(201);
    designId = made.body.id as string;
    expect(made.body).toMatchObject({
      name: "First look",
      style: null,
      budgetTier: "standard",
      status: "draft",
      version: 1,
      roomCount: 2,
      itemCount: 0,
      areaUnit: "sqft",
      lengthUnit: "ft",
      // The plan has not been checked by a person yet; the design says so.
      plan: { id: planId, name: "Flat", verified: false },
      palette: [],
      rooms: [
        { roomKey: "r1", name: "Bed room", type: "bedroom", area: "120.00", finishes: null, items: [] },
        { roomKey: "r2", name: "Living", type: "living", area: "165.31", items: [] },
      ],
      steps: ["save", "submit", "delete"],
    });
    // The nine styles, each with the palette it starts with.
    expect(made.body.styles).toHaveLength(9);
    expect(made.body.styles[0]).toMatchObject({ key: "modern" });
    expect(made.body.styles[0].palette).toHaveLength(5);
    expect(made.body.budgetTiers).toEqual(["essential", "standard", "premium"]);
    // A plan of another project, or one that is not there, is not this project's.
    for (const floorPlanId of [otherPlanId, "5b0c7f0e-8d1a-4c3b-9e2f-1a2b3c4d5e6f"])
      expect(
        (
          await call("post", `/projects/${projectId}/designs`, DESIGNER)
            .send({ name: "x", floorPlanId })
            .expect(400)
        ).body.error.code,
      ).toBe("no_such_plan");
    await call("post", `/projects/${projectId}/designs`, DESIGNER).send({}).expect(400);
  });

  it("are written as a whole: style, palette, what was chosen room by room, and the modules with their sizes", async () => {
    const done = await call("put", `/designs/${designId}`, DESIGNER)
      .send(
        saved([
          {
            catalogItemId: wardrobeId,
            description: "Sliding wardrobe",
            width: "7",
            height: "2.1 m",
            depth: `2'`,
            quantity: "1",
          },
          { description: "Bedside table", quantity: "2" },
        ]),
      )
      .expect(200);
    expect(done.body).toMatchObject({
      name: "Warm and plain",
      style: "indian_contemporary",
      budgetTier: "premium",
      palette: ["#fbf3e4", "#1f5c4d"],
      brief: "Warm wood, brass handles.",
      roomCount: 2,
      itemCount: 2,
    });
    expect(done.body.rooms[0]).toMatchObject({
      finishes: "Walnut veneer",
      lighting: "Warm cove light",
      ceiling: null,
      area: "120.00",
      items: [
        {
          catalogItemId: wardrobeId,
          catalogItemName: `Wardrobe ${RUN}`,
          description: "Sliding wardrobe",
          // A bare number is feet here; 2.1 m is 6 feet and 10.7 inches.
          width: `7'0"`,
          height: `6'10.7"`,
          depth: `2'0"`,
          quantity: "1",
        },
        {
          catalogItemId: null,
          catalogItemName: null,
          description: "Bedside table",
          width: null,
          quantity: "2",
        },
      ],
    });
    expect(done.body.rooms[1]).toMatchObject({ flooring: "Vitrified tile", items: [] });
    const listed = await call("get", `/projects/${projectId}/designs`, SITE).expect(200);
    expect(listed.body).toMatchObject({
      canWrite: false,
      items: [
        { id: designId, name: "Warm and plain", style: "indian_contemporary", roomCount: 2, itemCount: 2 },
      ],
    });
  });

  it("say what in a design cannot be read, and then keep none of it", async () => {
    const wrong = await call("put", `/designs/${designId}`, DESIGNER)
      .send(
        saved([
          { description: "Wardrobe", width: "wide", height: "2 mm", depth: "200 m" },
          { catalogItemId: "5b0c7f0e-8d1a-4c3b-9e2f-1a2b3c4d5e6f", description: "From nowhere" },
        ]),
      )
      .expect(400);
    expect(wrong.body.error).toMatchObject({
      code: "design_item_invalid",
      details: [
        { room: 0, item: 0, field: "width", code: "not_a_length" },
        { room: 0, item: 0, field: "height", code: "too_small" },
        { room: 0, item: 0, field: "depth", code: "too_large" },
        { room: 0, item: 1, field: "catalogItemId", code: "unknown_item" },
      ],
    });
    await call("put", `/designs/${designId}`, DESIGNER).send({ name: "x", style: "baroque" }).expect(400);
    const after = await call("get", `/designs/${designId}`, DESIGNER).expect(200);
    expect(after.body).toMatchObject({ name: "Warm and plain", itemCount: 2 });
  });

  it("go to review, are sent back with the reason, approved by someone who may, and opened again as the next version", async () => {
    await call("post", `/designs/${designId}/approve`, PM).expect(409); // not in review yet
    const waiting = await call("post", `/designs/${designId}/submit`, DESIGNER).expect(200);
    expect(waiting.body).toMatchObject({ status: "in_review", submittedBy: "Deepa Designer", steps: [] });
    expect(waiting.body.submittedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    // In review it does not change, and whoever designs does not approve.
    expect(
      (await call("put", `/designs/${designId}`, DESIGNER).send(saved([])).expect(409)).body.error.code,
    ).toBe("design_wrong_state");
    await call("delete", `/designs/${designId}`, DESIGNER).expect(409);
    await call("post", `/designs/${designId}/approve`, DESIGNER).expect(403);
    expect((await call("get", `/designs/${designId}`, MANAGER).expect(200)).body.steps).toEqual([
      "approve",
      "send_back",
    ]);
    await call("post", `/designs/${designId}/send-back`, MANAGER).send({ note: " " }).expect(400);
    const back = await call("post", `/designs/${designId}/send-back`, MANAGER)
      .send({ note: "The living room has no lighting yet." })
      .expect(200);
    expect(back.body).toMatchObject({
      status: "draft",
      reviewedBy: "Mani Manager",
      reviewNote: "The living room has no lighting yet.",
    });
    await call("post", `/designs/${designId}/submit`, DESIGNER).expect(200);
    const approved = await call("post", `/designs/${designId}/approve`, PM).expect(200);
    expect(approved.body).toMatchObject({
      status: "approved",
      version: 1,
      reviewedBy: "Prem Manager",
      reviewNote: null,
      steps: ["reopen"],
    });
    await call("post", `/designs/${designId}/submit`, DESIGNER).expect(409);
    await call("post", `/designs/${designId}/reopen`, DESIGNER).expect(403);
    const again = await call("post", `/designs/${designId}/reopen`, MANAGER).expect(200);
    expect(again.body).toMatchObject({ status: "draft", version: 2, submittedBy: null, reviewedBy: null });
    // What was in it is still there, to be changed.
    expect(again.body.itemCount).toBe(2);
  });

  it("say where a module stands, against which wall and how far from the corner, and whether it fits there", async () => {
    const before = await call("get", `/designs/${designId}`, DESIGNER).expect(200);
    const walls = before.body.rooms[0].planWalls as { key: string; facing: string | null }[];
    // The bedroom's four walls, round its outline, each with the side of the room it is on in the drawing.
    expect(walls.map((w) => w.facing)).toEqual(["top", "right", "bottom", "left"]);
    const top = walls[0]?.key ?? "";
    const wardrobe = {
      catalogItemId: wardrobeId,
      description: "Sliding wardrobe",
      width: "7",
      height: "2.1 m",
      depth: `2'`,
      quantity: "1",
    };
    const tried = await call("put", `/designs/${designId}`, DESIGNER)
      .send(
        saved([
          // A foot from the corner of a ten-foot wall: it fits.
          { ...wardrobe, wallKey: top, fromCorner: "1" },
          // Five feet along, seven wide: past the end of the wall, and over the first.
          { ...wardrobe, description: "Second wardrobe", wallKey: top, fromCorner: "5" },
          // Against a wall, but without a size there is nothing to stand there.
          { description: "Bedside table", quantity: "2", wallKey: top },
          { ...wardrobe, description: "Lost", wallKey: "no-such-wall", fromCorner: "0" },
          // Only listed: it stands nowhere, and nothing is wrong with that.
          { ...wardrobe, description: "Somewhere" },
        ]),
      )
      .expect(200);
    const items = tried.body.rooms[0].items as {
      description: string;
      wallKey: string | null;
      fromCorner: string | null;
      footprint: { points: { x: number; y: number }[]; heightUm: number | null } | null;
      problems: string[];
    }[];
    expect(items.map((i) => [i.description, i.wallKey, i.fromCorner, i.problems])).toEqual([
      ["Sliding wardrobe", top, `1'0"`, []],
      [
        "Second wardrobe",
        top,
        `5'0"`,
        ["wider_than_wall", "outside_room", "overlaps_module", "no_clearance"],
      ],
      // No distance typed: in the corner.
      ["Bedside table", top, `0'0"`, ["no_size"]],
      ["Lost", "no-such-wall", `0'0"`, ["not_on_a_wall"]],
      ["Somewhere", null, null, []],
    ]);
    // The outline on the floor, flush against the wall's face, and the height for the 3D view.
    expect(items[0]?.footprint).toEqual({
      points: [
        { x: 454_800, y: 150_000 },
        { x: 2_588_400, y: 150_000 },
        { x: 2_588_400, y: 759_600 },
        { x: 454_800, y: 759_600 },
      ],
      heightUm: 2_100_000,
    });
    expect(items[2]?.footprint).toBeNull();
    // A distance that is not a length is refused like any other size.
    const wrong = await call("put", `/designs/${designId}`, DESIGNER)
      .send(saved([{ ...wardrobe, wallKey: top, fromCorner: "near the door" }]))
      .expect(400);
    expect(wrong.body.error.details).toEqual([
      { room: 0, item: 0, field: "fromCorner", code: "not_a_length" },
    ]);
    // How a line is built and where it hangs: a wardrobe with its doors in its colour, a wall unit up the wall.
    const built = await call("put", `/designs/${designId}`, DESIGNER)
      .send(
        saved([
          { ...wardrobe, wallKey: top, fromCorner: "1", kind: "wardrobe", finish: "#B8693D" },
          {
            description: "Wall unit",
            width: "2",
            depth: "1",
            wallKey: top,
            fromCorner: "8",
            kind: "wall_unit",
            fromFloor: "4'6",
          },
          { description: "Bedside table", quantity: "2" },
        ]),
      )
      .expect(200);
    expect(
      built.body.rooms[0].items.map(
        (i: { kind: string; fromFloor: string | null; finish: string | null }) => [
          i.kind,
          i.fromFloor,
          i.finish,
        ],
      ),
    ).toEqual([
      ["wardrobe", null, "#b8693d"],
      ["wall_unit", `4'6"`, null],
      ["box", null, null],
    ]);
    // The design as one scene, for whoever sees it: walls, floors, and each placed line built from its parts.
    const scene = await call("get", `/designs/${designId}/scene`, SITE).expect(200);
    expect(scene.body).toMatchObject({ version: 1, height: 3 });
    expect(scene.body.floors.map((floor: { name: string }) => floor.name)).toEqual(["Bed room", "Living"]);
    // Two rooms side by side share the wall between them: seven walls, none cut by a door.
    expect(scene.body.walls).toHaveLength(7);
    const modules = scene.body.modules as {
      key: string;
      kind: string;
      finish: string | null;
      parts: { role: string; centre: { z: number }; size: { height: number } }[];
    }[];
    expect(modules.map((module) => [module.key, module.kind, module.finish])).toEqual([
      ["1.1", "wardrobe", "#b8693d"],
      ["1.2", "wall_unit", null],
    ]);
    expect([...new Set(modules[0]?.parts.map((part) => part.role))]).toEqual([
      "skirting",
      "carcass",
      "shutter",
      "handle",
    ]);
    // The wall unit's foot is 4'6" (1.3716 m) from the floor; no height typed, so it is the usual 0.7 m.
    expect(modules[1]?.parts[0]?.size.height).toBe(0.7);
    expect(modules[1]?.parts[0]?.centre.z).toBeCloseTo(1.7216, 6);
    expect(scene.body.cameras.some((camera: { kind: string }) => camera.kind === "top")).toBe(true);
    await call("get", `/designs/${designId}/scene`, EXEC).expect(404);
    // A kind that is not known, and a finish that is not a colour, are refused.
    await call("put", `/designs/${designId}`, DESIGNER)
      .send(saved([{ ...wardrobe, kind: "spaceship" }]))
      .expect(400);
    await call("put", `/designs/${designId}`, DESIGNER)
      .send(saved([{ ...wardrobe, finish: "walnut" }]))
      .expect(400);
    // The furnishing screen: what it works from, in whole micrometres, for whoever sees the design.
    const furnishing = await call("get", `/designs/${designId}/furnishing`, SITE).expect(200);
    expect(furnishing.body).toMatchObject({ lengthUnit: "ft", canPlace: false });
    expect(furnishing.body.plan.levels[0].rooms).toHaveLength(2);
    expect(
      furnishing.body.lines.map(
        (l: {
          room: number;
          item: number;
          description: string;
          wallKey: string | null;
          fromCornerUm: number | null;
          widthUm: number | null;
        }) => [l.room, l.item, l.description, l.wallKey, l.fromCornerUm, l.widthUm],
      ),
    ).toEqual([
      [0, 0, "Sliding wardrobe", top, 304_800, 2_133_600],
      [0, 1, "Wall unit", top, 2_438_400, 609_600],
      [0, 2, "Bedside table", null, null, null],
    ]);
    expect((await call("get", `/designs/${designId}/furnishing`, DESIGNER).expect(200)).body.canPlace).toBe(
      true,
    );
    await call("get", `/designs/${designId}/furnishing`, EXEC).expect(404);
    // Where lines stand is saved on its own: the wardrobe goes to the right wall, the wall unit off its wall.
    const right = walls[1]?.key ?? "";
    const places = (list: unknown[], email = DESIGNER) =>
      call("put", `/designs/${designId}/places`, email).send({ places: list });
    const moved = await places([
      { room: 0, item: 0, wallKey: right, fromCornerUm: 500_000 },
      { room: 0, item: 1, wallKey: null, fromCornerUm: null },
    ]).expect(200);
    expect(
      moved.body.rooms[0].items.map(
        (i: { description: string; wallKey: string | null; fromCorner: string | null; kind: string }) => [
          i.description,
          i.wallKey,
          i.fromCorner,
          i.kind,
        ],
      ),
    ).toEqual([
      ["Sliding wardrobe", right, `1'7.7"`, "wardrobe"],
      ["Wall unit", null, null, "wall_unit"],
      ["Bedside table", null, null, "box"],
    ]);
    // Nothing else of the design changed.
    expect(moved.body).toMatchObject({ name: "Warm and plain", style: "indian_contemporary" });
    expect(moved.body.rooms[0]).toMatchObject({ finishes: "Walnut veneer" });
    // A line that is not there changes nothing, not even the lines named before it.
    expect(
      (
        await places([
          { room: 0, item: 0, wallKey: top, fromCornerUm: 0 },
          { room: 0, item: 9, wallKey: top, fromCornerUm: 0 },
        ]).expect(409)
      ).body.error.code,
    ).toBe("lines_changed");
    expect(
      (await call("get", `/designs/${designId}`, DESIGNER).expect(200)).body.rooms[0].items[0].wallKey,
    ).toBe(right);
    await places([{ room: 0, item: 0, wallKey: top, fromCornerUm: -1 }]).expect(400);
    await places([{ room: 0, item: 0, wallKey: top, fromCornerUm: 0 }], SITE).expect(403);
    // Pieces that stand free on the floor: measured from the room's own corner, and turned by quarters.
    const floored = await call("put", `/designs/${designId}`, DESIGNER)
      .send(
        saved([
          { ...wardrobe, wallKey: top, fromCorner: "1", kind: "wardrobe" },
          {
            description: "Table",
            width: "4",
            depth: "3",
            height: "2'6",
            kind: "table",
            floor: { x: "5", y: "7", turn: 90 },
          },
          // A rug lies under the table: neither is in the other's way.
          { description: "Rug", width: "6", depth: "5", kind: "rug", floor: { x: "5", y: "7", turn: 0 } },
          // On the floor wins over a wall. Six feet wide about nine feet across a ten-foot room: it sticks out.
          {
            description: "Sofa",
            width: "6",
            depth: "3",
            kind: "sofa",
            floor: { x: "9", y: "6", turn: 0 },
            wallKey: top,
          },
        ]),
      )
      .expect(200);
    expect(
      floored.body.rooms[0].items.map(
        (i: { kind: string; wallKey: string | null; floor: unknown; problems: string[] }) => [
          i.kind,
          i.wallKey,
          i.floor,
          i.problems,
        ],
      ),
    ).toEqual([
      ["wardrobe", top, null, []],
      ["table", null, { x: `5'0"`, y: `7'0"`, turn: 90 }, []],
      ["rug", null, { x: `5'0"`, y: `7'0"`, turn: 0 }, []],
      ["sofa", null, { x: `9'0"`, y: `6'0"`, turn: 0 }, ["outside_room", "overlaps_module"]],
    ]);
    const furnished = await call("get", `/designs/${designId}/scene`, SITE).expect(200);
    expect(
      furnished.body.modules.map((module: { key: string; kind: string }) => [module.key, module.kind]),
    ).toEqual([
      ["1.1", "wardrobe"],
      ["1.2", "table"],
      ["1.3", "rug"],
      ["1.4", "sofa"],
    ]);
    // The table's top: five feet across and seven down from the room's corner (150 mm in), a quarter turned.
    const tableTop = furnished.body.modules[1].parts.at(-1) as {
      role: string;
      centre: { x: number; y: number };
      angleDeg: number;
    };
    expect(tableTop).toMatchObject({ role: "top", angleDeg: 90 });
    expect(tableTop.centre.x).toBeCloseTo(1.674, 6);
    expect(tableTop.centre.y).toBeCloseTo(2.2836, 6);
    const working = await call("get", `/designs/${designId}/furnishing`, DESIGNER).expect(200);
    expect(working.body.lines[1]).toMatchObject({
      wallKey: null,
      floor: { xUm: 1_524_000, yUm: 2_133_600, turnDeg: 90 },
    });
    // The furnishing screen moves the sofa on the floor and takes the table to a wall.
    const shifted = await places([
      {
        room: 0,
        item: 3,
        wallKey: null,
        fromCornerUm: null,
        floor: { xUm: 2_000_000, yUm: 1_500_000, turnDeg: 180 },
      },
      { room: 0, item: 1, wallKey: right, fromCornerUm: 0, floor: null },
    ]).expect(200);
    expect(shifted.body.rooms[0].items[3]).toMatchObject({
      wallKey: null,
      floor: { x: `6'6.7"`, y: `4'11.1"`, turn: 180 },
    });
    expect(shifted.body.rooms[0].items[1]).toMatchObject({ wallKey: right, fromCorner: `0'0"`, floor: null });
    // What is not a length, or not a quarter turn, is refused.
    const lost = await call("put", `/designs/${designId}`, DESIGNER)
      .send(saved([{ ...wardrobe, floor: { x: "far", y: "1", turn: 0 } }]))
      .expect(400);
    expect(lost.body.error.details).toEqual([{ room: 0, item: 0, field: "floor", code: "not_a_length" }]);
    await call("put", `/designs/${designId}`, DESIGNER)
      .send(saved([{ ...wardrobe, floor: { x: "1", y: "1", turn: 45 } }]))
      .expect(400);
    // Left as the tests after this one expect it: the wardrobe where it fits, and the bedside tables listed.
    await call("put", `/designs/${designId}`, DESIGNER)
      .send(
        saved([
          { ...wardrobe, wallKey: top, fromCorner: "1" },
          { description: "Bedside table", quantity: "2" },
        ]),
      )
      .expect(200);
  });

  it("can start furnished: every room gets what a room of its kind usually gets, placed where it fits", async () => {
    // The firm's own item for a kind of piece is used where there is one: its name, and later its rate.
    const own = (
      await call("post", "/catalog/items", ESTIMATOR)
        .send({
          name: `Sliding wardrobe ${RUN}`,
          category: "module",
          pricing: "area",
          unit: "sqft",
          shapeKind: "wardrobe",
        })
        .expect(201)
    ).body.id as string;
    const made = await call("post", `/projects/${projectId}/designs`, DESIGNER)
      .send({
        name: "A first look",
        floorPlanId: planId,
        furnish: true,
        style: "indian_contemporary",
        budgetTier: "premium",
      })
      .expect(201);
    expect(made.body).toMatchObject({ status: "draft", style: "indian_contemporary", budgetTier: "premium" });
    expect(made.body.palette.length).toBeGreaterThan(0);
    interface Line {
      description: string;
      kind: string;
      catalogItemId: string | null;
      wallKey: string | null;
      floor: { x: string; y: string; turn: number } | null;
      problems: string[];
    }
    const [bed, living] = made.body.rooms as { name: string; items: Line[] }[];
    expect(bed?.items.map((i) => i.kind)).toEqual(["wardrobe", "loft", "cot", "study_table"]);
    expect(living?.items.map((i) => i.kind)).toEqual(["tv_unit", "sofa", "rug", "shoe_rack"]);
    // Nothing stands where it does not fit, and a loft over its wardrobe is not called "in the way".
    for (const item of [...(bed?.items ?? []), ...(living?.items ?? [])])
      expect(item.problems, item.description).toEqual([]);
    const wardrobe = bed?.items[0];
    expect(wardrobe).toMatchObject({ catalogItemId: own, description: `Sliding wardrobe ${RUN}` });
    expect(bed?.items[1]).toMatchObject({ kind: "loft", wallKey: wardrobe?.wallKey });
    // A kind the firm has no item for is named in plain words and has no catalogue item (and so no price yet).
    expect(bed?.items[2]).toMatchObject({ description: "Cot", catalogItemId: null });
    // The rug lies free in the middle of the living room.
    expect(living?.items[2]).toMatchObject({ kind: "rug", wallKey: null });
    expect(living?.items[2]?.floor).not.toBeNull();
    // The 3D scene has every piece of it.
    const scene = (await call("get", `/designs/${made.body.id as string}/scene`, DESIGNER).expect(200)).body;
    expect((scene.modules as unknown[]).length).toBe(8);

    // It needs a plan to furnish, and one of this project.
    await call("post", `/projects/${projectId}/designs`, DESIGNER)
      .send({ name: "No plan", furnish: true })
      .expect(400);
    await call("post", `/projects/${projectId}/designs`, DESIGNER)
      .send({ name: "Not ours", floorPlanId: otherPlanId, furnish: true })
      .expect(400);
    await call("delete", `/designs/${made.body.id as string}`, DESIGNER).expect(204);
    await call("patch", `/catalog/items/${own}`, ESTIMATOR).send({ active: false }).expect(200);
  });

  it("can start without a plan; an empty one has nothing to review and can be removed", async () => {
    const bare = await call("post", `/projects/${projectId}/designs`, DESIGNER)
      .send({ name: "No plan yet" })
      .expect(201);
    expect(bare.body).toMatchObject({ plan: null, rooms: [], roomCount: 0 });
    expect(
      (await call("post", `/designs/${bare.body.id as string}/submit`, DESIGNER).expect(409)).body.error.code,
    ).toBe("design_empty");
    // A room typed by hand, with no plan behind it, has no area.
    const typed = await call("put", `/designs/${bare.body.id as string}`, DESIGNER)
      .send({ name: "No plan yet", rooms: [{ name: "Foyer", items: [] }] })
      .expect(200);
    expect(typed.body.rooms).toMatchObject([{ roomKey: null, name: "Foyer", type: "other", area: null }]);
    // Rendering is off unless the server switches it on: the page is told, and a request is refused.
    expect(
      (await call("get", `/designs/${bare.body.id as string}/renders`, DESIGNER).expect(200)).body,
    ).toEqual({
      enabled: false,
      canRender: false,
      items: [],
    });
    expect(
      (
        await call("post", `/designs/${bare.body.id as string}/renders`, DESIGNER)
          .send({
            title: "x",
            camera: { from: { x: 0, y: 0, z: 1 }, to: { x: 1, y: 1, z: 1 }, fovDeg: 70 },
          })
          .expect(409)
      ).body.error.code,
    ).toBe("render_off");
    // Without a plan there is nothing to raise.
    await call("get", `/designs/${bare.body.id as string}/scene`, DESIGNER).expect(404);
    await call("delete", `/designs/${bare.body.id as string}`, DESIGNER).expect(204);
    await call("get", `/designs/${bare.body.id as string}`, DESIGNER).expect(404);
  });

  it("keep the plan they stand on from being removed", async () => {
    expect((await call("delete", `/floor-plans/${planId}`, PM).expect(409)).body.error.code).toBe(
      "plan_in_use",
    );
    await call("get", `/floor-plans/${planId}`, PM).expect(200);
    // Without a design on it, a plan goes as before.
    await call("delete", `/floor-plans/${otherPlanId}`, PM).expect(204);
  });

  it("become a first estimate: a draft quote with a section for every room that has something in it", async () => {
    const start = (email: string, body: Record<string, unknown>) =>
      call("post", `/projects/${projectId}/quotes`, email).send(body);
    // The plan under the design has not been checked by a person: it feeds no estimate yet.
    expect((await start(MANAGER, { designId }).expect(409)).body.error.code).toBe("plan_not_verified");
    await call("post", `/floor-plans/${planId}/verify`, PM).expect(200);
    const quote = await start(MANAGER, { designId }).expect(201);
    const version = quote.body.version as {
      sections: { title: string; lines: Record<string, unknown>[] }[];
    };
    // The living room has nothing in it and is left out; the title is the design's.
    expect(quote.body.title).toBe("Warm and plain");
    expect(version.sections.map((s) => s.title)).toEqual(["Bed room"]);
    expect(version.sections[0]?.lines).toMatchObject([
      // Picked from the catalogue, priced per unit; no rate is set for it, so a person prices it.
      {
        description: "Sliding wardrobe",
        kind: "count",
        statedQuantity: "1",
        unit: "no",
        catalogItemId: wardrobeId,
        missing: "rate",
      },
      {
        description: "Bedside table",
        kind: "count",
        statedQuantity: "2",
        unit: "no",
        catalogItemId: null,
        missing: "rate",
      },
    ]);
    // A title of its own, when one is given.
    expect((await start(MANAGER, { designId, title: "Estimate A" }).expect(201)).body.title).toBe(
      "Estimate A",
    );
    // Not from a template and a design at once; not from another project's design; not from an empty one.
    await start(MANAGER, { designId, templateId: designId }).expect(400);
    const other = await call("post", `/projects/${otherProjectId}/designs`, PM)
      .send({ name: "Elsewhere" })
      .expect(201);
    expect((await start(MANAGER, { designId: other.body.id as string }).expect(400)).body.error.code).toBe(
      "no_such_design",
    );
    const bare = await call("post", `/projects/${projectId}/designs`, DESIGNER)
      .send({ name: "Bare" })
      .expect(201);
    expect((await start(MANAGER, { designId: bare.body.id as string }).expect(409)).body.error.code).toBe(
      "design_nothing_to_estimate",
    );
    await call("delete", `/designs/${bare.body.id as string}`, DESIGNER).expect(204);
    await call("delete", `/designs/${other.body.id as string}`, PM).expect(204);
    // What was refused left no quote behind: two were made, two are there.
    const listed = await call("get", `/projects/${projectId}/quotes`, MANAGER).expect(200);
    expect(listed.body.items).toHaveLength(2);
    // Whoever does not write quotes does not start one from a design either.
    await start(SITE, { designId }).expect(403);
  });

  it("carry pictures of the rooms: added to a draft, named, put in order, left out of the deck, and removed with their files", async () => {
    const upload = (
      id: string,
      pictureId: string,
      body: Buffer,
      type: string,
      o: { title?: string; name?: string; email?: string } = {},
    ) => {
      const sent = call("post", `/designs/${id}/pictures/${pictureId}`, o.email ?? DESIGNER)
        .set("Content-Type", type)
        .set("X-File-Name", encodeURIComponent(o.name ?? "living 1.jpg"));
      return (o.title === undefined ? sent : sent.set("X-Picture-Title", encodeURIComponent(o.title))).send(
        body,
      );
    };
    const kept = (id: string): string[] => store.keys().filter((k) => k.includes(`design_picture/${id}`));
    expect((await call("get", `/designs/${designId}`, SITE).expect(200)).body.pictures).toEqual([]);
    const first = await upload(designId, PICTURE, jpeg, "image/jpeg", {
      title: "  Living –  TV unit ",
    }).expect(200);
    expect(first.body.pictures).toEqual([
      { id: PICTURE, title: "Living – TV unit", fileName: "living 1.jpg", inDeck: true, source: "upload" },
    ]);
    // Without a title the file's name stands in; a new picture goes to the end.
    const second = await upload(designId, OTHER_PICTURE, png, "image/png", {
      name: "Master bedroom.png",
    }).expect(200);
    expect(
      second.body.pictures.map((p: { title: string; fileName: string }) => [p.title, p.fileName]),
    ).toEqual([
      ["Living – TV unit", "living 1.jpg"],
      ["Master bedroom", "Master bedroom.png"],
    ]);
    expect(kept(designId)).toHaveLength(2);
    // Sent again, nothing changes.
    expect((await upload(designId, PICTURE, jpeg, "image/jpeg").expect(200)).body.pictures).toHaveLength(2);
    expect(kept(designId)).toHaveLength(2);
    // A picture comes back as it was sent, to whoever sees the project.
    const file = await call("get", `/designs/${designId}/pictures/${OTHER_PICTURE}/file`, SITE)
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
    // What is not a picture is refused by what it is; so is whoever may not change designs. Who does not see the
    // design does not see its pictures.
    const refused = await upload(designId, THIRD_PICTURE, Buffer.from(`%PDF-1.7 ${RUN}`), "image/png");
    expect(refused.status).toBe(400);
    expect(refused.body.error.code).toBe("file_kind");
    expect(
      (await upload(designId, THIRD_PICTURE, Buffer.alloc(0), "image/png").expect(400)).body.error.code,
    ).toBe("file_missing");
    await upload(designId, THIRD_PICTURE, png, "image/png", { email: SITE }).expect(403);
    await upload(designId, THIRD_PICTURE, png, "image/png", { email: EXEC }).expect(403);
    await call("get", `/designs/${designId}/pictures/${PICTURE}/file`, EXEC).expect(404);

    // The list as a whole: another order, another name, and one left out of the deck.
    const arrange = (pictures: unknown[], email = DESIGNER) =>
      call("put", `/designs/${designId}/pictures`, email).send({ pictures });
    const arranged = await arrange([
      { id: OTHER_PICTURE, title: "Bedroom 1", inDeck: false },
      { id: PICTURE, title: "Living", inDeck: true },
    ]).expect(200);
    expect(
      arranged.body.pictures.map((p: { id: string; title: string; inDeck: boolean }) => [
        p.id,
        p.title,
        p.inDeck,
      ]),
    ).toEqual([
      [OTHER_PICTURE, "Bedroom 1", false],
      [PICTURE, "Living", true],
    ]);
    // A list that leaves a picture out, names one twice or names one that is not there changes nothing.
    for (const list of [
      [{ id: PICTURE, title: "Living", inDeck: true }],
      [
        { id: PICTURE, title: "Living", inDeck: true },
        { id: PICTURE, title: "Living", inDeck: true },
      ],
      [
        { id: PICTURE, title: "Living", inDeck: true },
        { id: THIRD_PICTURE, title: "Kitchen", inDeck: true },
      ],
    ])
      expect((await arrange(list).expect(409)).body.error.code).toBe("pictures_changed");
    await arrange([
      { id: OTHER_PICTURE, title: " ", inDeck: false },
      { id: PICTURE, title: "Living", inDeck: true },
    ]).expect(400);
    await arrange([], SITE).expect(403);
    // A picture is taken out, and its file with it.
    // A picture taken from the 3D view says so; a caller cannot pass one off as a render.
    const taken = await call("post", `/designs/${designId}/pictures/${THIRD_PICTURE}`, DESIGNER)
      .set("Content-Type", "image/png")
      .set("X-File-Name", "view.png")
      .set("X-Picture-Title", "Kitchen")
      .set("X-Picture-Source", "view")
      .send(png)
      .expect(200);
    expect(taken.body.pictures.at(-1)).toMatchObject({ id: THIRD_PICTURE, title: "Kitchen", source: "view" });
    await call("delete", `/designs/${designId}/pictures/${THIRD_PICTURE}`, DESIGNER).expect(200);
    const claimed = await call("post", `/designs/${designId}/pictures/${THIRD_PICTURE}`, DESIGNER)
      .set("Content-Type", "image/png")
      .set("X-File-Name", "view.png")
      .set("X-Picture-Title", "Kitchen")
      .set("X-Picture-Source", "render")
      .send(png)
      .expect(200);
    expect(claimed.body.pictures.at(-1)).toMatchObject({ id: THIRD_PICTURE, source: "upload" });
    expect(kept(designId)).toHaveLength(3);
    const without = await call("delete", `/designs/${designId}/pictures/${THIRD_PICTURE}`, DESIGNER).expect(
      200,
    );
    expect(without.body.pictures.map((p: { title: string }) => p.title)).toEqual(["Bedroom 1", "Living"]);
    expect(kept(designId)).toHaveLength(2);
    await call("delete", `/designs/${designId}/pictures/${THIRD_PICTURE}`, DESIGNER).expect(404);
    await call("get", `/designs/${designId}/pictures/${THIRD_PICTURE}/file`, DESIGNER).expect(404);

    // Only a draft's pictures change; what went to review is shown as it stands. A removed draft takes its files.
    const other = (
      await call("post", `/projects/${projectId}/designs`, DESIGNER)
        .send({ name: "Pictured", floorPlanId: planId })
        .expect(201)
    ).body.id as string;
    await upload(other, THIRD_PICTURE, jpeg, "image/jpeg", { title: "Foyer" }).expect(200);
    await call("post", `/designs/${other}/submit`, DESIGNER).expect(200);
    const late = await upload(other, "5f6a7b8c-9d0e-4f1a-9b2c-3d4e5f6a7b8c", png, "image/png");
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe("design_wrong_state");
    await call("put", `/designs/${other}/pictures`, DESIGNER)
      .send({ pictures: [{ id: THIRD_PICTURE, title: "Entrance", inDeck: true }] })
      .expect(409);
    await call("delete", `/designs/${other}/pictures/${THIRD_PICTURE}`, DESIGNER).expect(409);
    expect((await call("get", `/designs/${other}`, SITE).expect(200)).body.pictures).toMatchObject([
      { id: THIRD_PICTURE, title: "Foyer" },
    ]);
    expect(kept(other)).toHaveLength(1);
    await call("post", `/designs/${other}/send-back`, MANAGER).send({ note: "Not this one." }).expect(200);
    await call("delete", `/designs/${other}`, DESIGNER).expect(204);
    expect(kept(other)).toHaveLength(0);
    expect(kept(designId)).toHaveLength(2);
  });

  it("are printed as a deck for the client: asked for once per content and language, by whoever sees the design", async () => {
    const asked = await call("post", `/designs/${designId}/pdf`, SITE).send({ locale: "en" }).expect(202);
    expect(asked.body).toMatchObject({ status: "pending", fileName: "design-deck-en.pdf" });
    expect(queued.at(-1)).toMatchObject({ name: "document-pdf", data: { documentId: asked.body.id } });
    // What the printer is handed: the design as it stands, with the plan as lines to draw.
    const kept = await h.pool.query("SELECT kind, input FROM app.documents WHERE id = $1", [asked.body.id]);
    expect(kept.rows[0].kind).toBe("design_deck");
    // The pictures that go into the deck, a page each in their order; where each file is, with its checksum.
    expect(kept.rows[0].input.document.pictures).toEqual([{ title: "Living", src: null }]);
    expect(kept.rows[0].input.document).toMatchObject({ appendix: true, planPicture: null });
    expect(kept.rows[0].input.pictures).toMatchObject([
      {
        key: expect.stringContaining(`design_picture/${designId}/${PICTURE}.jpg`),
        contentType: "image/jpeg",
      },
    ]);
    expect(kept.rows[0].input.pictures[0].sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(kept.rows[0].input.planPicture).toBeNull();
    const document = kept.rows[0].input.document as Record<string, unknown> & {
      plan: { rooms: Record<string, unknown>[]; walls: unknown[] };
      rooms: Record<string, unknown>[];
    };
    expect(document).toMatchObject({
      locale: "en",
      project: `Design 213/4 ${RUN}`,
      client: `Design client ${RUN}`,
      // Opened again as version 2 and not approved since: the deck will say so.
      design: {
        name: "Warm and plain",
        version: 2,
        style: "indian_contemporary",
        budgetTier: "premium",
        approved: false,
      },
      areaUnit: "sqft",
    });
    expect(document.plan).toMatchObject({ name: "Flat", totalArea: "285.31" });
    expect(document.plan.rooms).toMatchObject([
      { name: "Bed room", area: "120.00" },
      { name: "Living", area: "165.31" },
    ]);
    expect(document.plan.walls.length).toBeGreaterThan(3);
    expect(document.rooms[0]).toMatchObject({
      name: "Bed room",
      type: "bedroom",
      area: "120.00",
      choices: [
        { aspect: "finishes", text: "Walnut veneer" },
        { aspect: "lighting", text: "Warm cove light" },
      ],
      items: [
        { description: "Sliding wardrobe", size: `7'0" x 6'10.7" x 2'0"`, quantity: "1" },
        { description: "Bedside table", size: null, quantity: "2" },
      ],
    });
    // Asked for again, the same content is the same document; another language is another.
    const again = await call("post", `/designs/${designId}/pdf`, PM).send({ locale: "en" }).expect(202);
    expect(again.body.id).toBe(asked.body.id);
    const arabic = await call("post", `/designs/${designId}/pdf`, PM).send({ locale: "ar" }).expect(202);
    expect(arabic.body).toMatchObject({ fileName: "design-deck-ar.pdf" });
    expect(arabic.body.id).not.toBe(asked.body.id);
    // Without the pages that list the look, the choices and the sizes it is another document.
    const short = await call("post", `/designs/${designId}/pdf`, PM)
      .send({ locale: "en", appendix: false })
      .expect(202);
    expect(short.body.id).not.toBe(asked.body.id);
    const shortKept = await h.pool.query("SELECT input FROM app.documents WHERE id = $1", [short.body.id]);
    expect(shortKept.rows[0].input.document.appendix).toBe(false);
    const state = await call("get", `/designs/${designId}/pdf/${asked.body.id as string}`, SITE).expect(200);
    expect(state.body).toMatchObject({ id: asked.body.id, status: "pending" });
    // Not for someone who does not see the project, and not for a design with nothing in it.
    await call("post", `/designs/${designId}/pdf`, EXEC).send({ locale: "en" }).expect(404);
    await call("get", `/designs/${designId}/pdf/${asked.body.id as string}`, EXEC).expect(404);
    const bare = await call("post", `/projects/${projectId}/designs`, DESIGNER)
      .send({ name: "Bare" })
      .expect(201);
    expect(
      (
        await call("post", `/designs/${bare.body.id as string}/pdf`, DESIGNER)
          .send({ locale: "en" })
          .expect(409)
      ).body.error.code,
    ).toBe("design_empty");
    await call("delete", `/designs/${bare.body.id as string}`, DESIGNER).expect(204);
  });

  it("are seen by whoever sees the project, and changed only by those who may", async () => {
    expect((await call("get", `/designs/${designId}`, SITE).expect(200)).body.steps).toEqual([]);
    await call("post", `/projects/${projectId}/designs`, SITE).send({ name: "x" }).expect(403);
    await call("put", `/designs/${designId}`, SITE).send(saved([])).expect(403);
    // Sees projects, but is not on this one's team: as if it were not there.
    await call("get", `/projects/${projectId}/designs`, EXEC).expect(404);
    await call("get", `/designs/${designId}`, EXEC).expect(404);
    // Someone who sees every project, without being on the team, may write and review.
    expect((await call("get", `/designs/${designId}`, PM).expect(200)).body.steps).toEqual([
      "save",
      "submit",
      "delete",
    ]);
    expect((await call("get", `/projects/${otherProjectId}/designs`, PM).expect(200)).body.items).toEqual([]);
    await call("get", `/designs/${designId}`, UAE_ADMIN, "test-interiors").expect(404);
    await call("get", `/projects/${projectId}/designs`, UAE_ADMIN, "test-interiors").expect(404);
    await call("get", "/designs/not-an-id", DESIGNER).expect(400);
  });
});
