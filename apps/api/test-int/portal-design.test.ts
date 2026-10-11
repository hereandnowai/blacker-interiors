import { createMemoryStore } from "@designos/integrations-storage";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { JobQueue } from "../src/imports/job-queue.js";
import type { RateLimiter } from "../src/public/rate-limiter.js";
import { JOB_QUEUE, RATE_LIMITER, STORAGE } from "../src/tokens.js";
import { PLATFORM, startApp, type Harness } from "./harness.js";

/** Stands in for the worker's queue, the object store and the rate limiter. */
const queue: JobQueue = { enqueue: () => Promise.resolve(), close: () => Promise.resolve() };
const store = createMemoryStore();
const limiter: RateLimiter = { hit: () => Promise.resolve(true), once: () => Promise.resolve(true) };

let h: Harness;
const RUN = String(Date.now()).slice(-6);
const MANAGER = `pd-manager-${RUN}@blacker.example`;
const DESIGNER = `pd-designer-${RUN}@blacker.example`;
// Enough of a file to be recognised as what it is.
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`design ${RUN}`)]);
const SHOWN = "5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8d";
const HIDDEN = "6b7c8d9e-0f1a-4b2c-9d3e-4f5a6b7c8d9e";

const call = (method: "get" | "post" | "put" | "patch", path: string, email: string) =>
  h.http()[method](`/t/blacker${path}`).set("Host", PLATFORM).set(h.as(email));
const portal = (method: "get" | "post", path: string, secret?: string) => {
  const req = h.http()[method](`/t/blacker/public/portal${path}`).set("Host", PLATFORM);
  return secret ? req.set("x-portal-session", secret) : req;
};
async function signIn(clientId: string): Promise<string> {
  const token = (await call("post", `/clients/${clientId}/portal-links`, MANAGER).send().expect(201)).body
    .token as string;
  return (await portal("post", "/sessions").send({ token }).expect(201)).body.secret as string;
}
async function clientWithProject(name: string): Promise<{ clientId: string; projectId: string }> {
  const client = await call("post", "/clients", MANAGER).send({ kind: "individual", name }).expect(201);
  const project = await call("post", "/projects", MANAGER)
    .send({ name: `${name}'s home`, clientId: client.body.id })
    .expect(201);
  return { clientId: client.body.id as string, projectId: project.body.id as string };
}
const DESIGN = {
  name: "Warm and plain",
  style: "indian_contemporary",
  budgetTier: "premium",
  palette: ["#FBF3E4", "#1f5c4d"],
  brief: "Warm wood, brass handles.",
  rooms: [
    {
      name: "Bed room",
      type: "bedroom",
      finishes: "Walnut veneer",
      lighting: "Warm cove light",
      notes: "A calm room.",
      items: [{ description: "Sliding wardrobe", quantity: "2" }],
    },
    { name: "Living", type: "living", flooring: "Vitrified tile", items: [] },
  ],
};

let asha = { clientId: "", projectId: "" };
let ravi = { clientId: "", projectId: "" };
let ashaSecret = "";
let raviSecret = "";
let designId = "";
const at = (): string => `/projects/${asha.projectId}/designs/${designId}`;

beforeAll(async () => {
  h = await startApp({
    configure: (b) =>
      b
        .overrideProvider(JOB_QUEUE)
        .useValue(queue)
        .overrideProvider(STORAGE)
        .useValue(store)
        .overrideProvider(RATE_LIMITER)
        .useValue(limiter),
  });
  const designer = await h.addUser(DESIGNER, "Dina Designer", "blacker", "designer");
  await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
  asha = await clientWithProject(`Asha Design ${RUN}`);
  ravi = await clientWithProject(`Ravi Design ${RUN}`);
  await call("post", `/projects/${asha.projectId}/members`, MANAGER).send({ userId: designer }).expect(200);
  designId = (
    await call("post", `/projects/${asha.projectId}/designs`, DESIGNER)
      .send({ name: DESIGN.name })
      .expect(201)
  ).body.id as string;
  await call("put", `/designs/${designId}`, DESIGNER).send(DESIGN).expect(200);
  const upload = (pictureId: string, title: string) =>
    call("post", `/designs/${designId}/pictures/${pictureId}`, DESIGNER)
      .set("Content-Type", "image/jpeg")
      .set("X-File-Name", encodeURIComponent(`${title}.jpg`))
      .set("X-Picture-Title", encodeURIComponent(title))
      .send(jpeg)
      .expect(200);
  await upload(SHOWN, "Bed room, the wardrobe wall");
  await upload(HIDDEN, "A sketch for us");
  await call("put", `/designs/${designId}/pictures`, DESIGNER)
    .send({
      pictures: [
        { id: SHOWN, title: "Bed room, the wardrobe wall", inDeck: true },
        { id: HIDDEN, title: "A sketch for us", inDeck: false },
      ],
    })
    .expect(200);
  ashaSecret = await signIn(asha.clientId);
  raviSecret = await signIn(ravi.clientId);
});

afterAll(async () => {
  await h.close();
});

describe("a design is shown to the client, and the client answers", () => {
  it("cannot be shown before the firm has approved it, and is not the client's to see until it is shown", async () => {
    expect((await call("get", `/designs/${designId}`, MANAGER).expect(200)).body.client).toMatchObject({
      shared: false,
      canShare: false,
      canUnshare: false,
      decision: null,
    });
    expect((await call("post", `/designs/${designId}/share`, MANAGER).expect(409)).body.error.code).toBe(
      "design_wrong_state",
    );
    await call("post", `/designs/${designId}/submit`, DESIGNER).expect(200);
    await call("post", `/designs/${designId}/share`, MANAGER).expect(409);
    await call("post", `/designs/${designId}/approve`, MANAGER).expect(200);
    // Approved inside the firm, but not shown: the client's page does not know of it.
    expect((await portal("get", `/projects/${asha.projectId}`, ashaSecret).expect(200)).body.designs).toEqual(
      [],
    );
    await portal("get", at(), ashaSecret).expect(404);
    // Showing it is for someone who may review designs.
    await call("post", `/designs/${designId}/share`, DESIGNER).expect(403);
    const shown = await call("post", `/designs/${designId}/share`, MANAGER).expect(200);
    expect(shown.body.client).toMatchObject({
      shared: true,
      canShare: false,
      canUnshare: true,
      decision: null,
    });
    await call("post", `/designs/${designId}/share`, MANAGER).expect(409);
  });

  it("is seen by the client in the designer's words and pictures, without a price or a size for building", async () => {
    expect((await portal("get", `/projects/${asha.projectId}`, ashaSecret).expect(200)).body.designs).toEqual(
      [{ id: designId, name: "Warm and plain", version: 1, decision: null }],
    );
    const seen = (await portal("get", at(), ashaSecret).expect(200)).body;
    expect(seen).toEqual({
      id: designId,
      name: "Warm and plain",
      version: 1,
      style: "indian_contemporary",
      palette: ["#fbf3e4", "#1f5c4d"],
      brief: "Warm wood, brass handles.",
      rooms: [
        {
          name: "Bed room",
          type: "bedroom",
          finishes: "Walnut veneer",
          lighting: "Warm cove light",
          ceiling: null,
          flooring: null,
          walls: null,
          notes: "A calm room.",
          items: [{ description: "Sliding wardrobe", quantity: "2" }],
        },
        {
          name: "Living",
          type: "living",
          finishes: null,
          lighting: null,
          ceiling: null,
          flooring: "Vitrified tile",
          walls: null,
          notes: null,
          items: [],
        },
      ],
      // Only the picture the designer put into the deck.
      pictures: [{ id: SHOWN, title: "Bed room, the wardrobe wall" }],
      deck: false,
      decision: null,
    });
    expect(JSON.stringify(seen)).not.toMatch(/budget|price|rate|minor/i);
    const picture = await portal("get", `${at()}/pictures/${SHOWN}`, ashaSecret).expect(200);
    expect(picture.headers["content-type"]).toBe("image/jpeg");
    expect(Buffer.from(picture.body as Buffer).equals(jpeg)).toBe(true);
    await portal("get", `${at()}/pictures/${HIDDEN}`, ashaSecret).expect(404);
    expect((await portal("get", `${at()}/deck`, ashaSecret).expect(409)).body.error.code).toBe("not_ready");
  });

  it("is nobody else's: another client, no session, or the design named under another project", async () => {
    await portal("get", at()).expect(401);
    await portal("get", at(), raviSecret).expect(404);
    await portal("get", `/projects/${ravi.projectId}/designs/${designId}`, raviSecret).expect(404);
    await portal("get", `${at()}/pictures/${SHOWN}`, raviSecret).expect(404);
    await portal("post", `${at()}/decision`, raviSecret).send({ decision: "approved" }).expect(404);
    await portal("post", `/projects/${ravi.projectId}/designs/${designId}/decision`, raviSecret)
      .send({ decision: "approved" })
      .expect(404);
  });

  it("is answered once: asking for changes needs words, and the firm reads them on the design", async () => {
    await portal("post", `${at()}/decision`, ashaSecret).send({ decision: "changes_requested" }).expect(400);
    await portal("post", `${at()}/decision`, ashaSecret).send({ decision: "maybe" }).expect(400);
    const answered = await portal("post", `${at()}/decision`, ashaSecret)
      .send({ decision: "changes_requested", note: "A lighter wardrobe, please." })
      .expect(200);
    expect(answered.body.decision).toMatchObject({
      decision: "changes_requested",
      note: "A lighter wardrobe, please.",
    });
    // Said again, it is refused: the answer stands.
    expect(
      (await portal("post", `${at()}/decision`, ashaSecret).send({ decision: "approved" }).expect(409)).body
        .error.code,
    ).toBe("design_answered");
    expect((await call("get", `/designs/${designId}`, DESIGNER).expect(200)).body.client).toMatchObject({
      shared: true,
      decision: "changes_requested",
      decisionVersion: 1,
      note: "A lighter wardrobe, please.",
    });
    // The firm is told: the person who showed it and the designer who sent it for review, each once.
    const told = await h.pool.query(
      `SELECT u.email, n.subject, n.project_id, n.detail FROM app.notifications n
         JOIN platform.users u ON u.id = n.user_id
        WHERE n.kind = 'design_answered' AND n.detail->>'designId' = $1 ORDER BY u.email`,
      [designId],
    );
    expect(told.rows).toEqual(
      [DESIGNER, MANAGER].sort().map((email) => ({
        email,
        subject: "Warm and plain",
        project_id: asha.projectId,
        detail: { designId, note: "changes_requested" },
      })),
    );
    const inbox = (await call("get", "/notifications", DESIGNER).expect(200)).body.items as {
      kind: string;
      designId: string | null;
      note: string | null;
    }[];
    expect(inbox.find((n) => n.kind === "design_answered")).toMatchObject({
      designId,
      note: "changes_requested",
    });
    // Written down as the client's own doing: who and which version, not what they wrote.
    const audit = await h.pool.query(
      "SELECT actor_kind, action, after FROM app.audit_events WHERE entity_type = 'design' AND entity_id = $1 AND action LIKE 'portal.design.%'",
      [designId],
    );
    expect(audit.rows).toEqual([
      {
        actor_kind: "client",
        action: "portal.design.changes_requested",
        after: { clientId: asha.clientId, version: 1, withNote: true },
      },
    ]);
  });

  it("is revised as its next version: the client's words stay for the designer, and the client sees nothing until it is shown again", async () => {
    const reopened = await call("post", `/designs/${designId}/reopen`, MANAGER).expect(200);
    expect(reopened.body).toMatchObject({ status: "draft", version: 2 });
    expect(reopened.body.client).toMatchObject({
      shared: false,
      decision: "changes_requested",
      decisionVersion: 1,
      note: "A lighter wardrobe, please.",
    });
    await portal("get", at(), ashaSecret).expect(404);
    expect((await portal("get", `/projects/${asha.projectId}`, ashaSecret).expect(200)).body.designs).toEqual(
      [],
    );

    await call("post", `/designs/${designId}/submit`, DESIGNER).expect(200);
    await call("post", `/designs/${designId}/approve`, MANAGER).expect(200);
    const again = await call("post", `/designs/${designId}/share`, MANAGER).expect(200);
    // A new round: the earlier answer no longer stands.
    expect(again.body.client).toMatchObject({ shared: true, decision: null, note: null });
    expect((await portal("get", at(), ashaSecret).expect(200)).body).toMatchObject({
      version: 2,
      decision: null,
    });
    const yes = await portal("post", `${at()}/decision`, ashaSecret)
      .send({ decision: "approved" })
      .expect(200);
    expect(yes.body.decision).toMatchObject({ decision: "approved", note: null });
    expect((await portal("get", `/projects/${asha.projectId}`, ashaSecret).expect(200)).body.designs).toEqual(
      [{ id: designId, name: "Warm and plain", version: 2, decision: "approved" }],
    );
  });

  it("can be taken back from the client's view; their answer stays on record", async () => {
    await call("post", `/designs/${designId}/unshare`, DESIGNER).expect(403);
    const taken = await call("post", `/designs/${designId}/unshare`, MANAGER).expect(200);
    expect(taken.body.client).toMatchObject({ shared: false, canShare: true, decision: "approved" });
    await portal("get", at(), ashaSecret).expect(404);
    await call("post", `/designs/${designId}/unshare`, MANAGER).expect(409);
  });
});
