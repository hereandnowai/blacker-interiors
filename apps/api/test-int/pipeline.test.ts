import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const EXEC = "pipe-exec@blacker.example";
const MANAGER = "pipe-manager@blacker.example";
const UAE = "admin@test-interiors.example";

interface Stage {
  id: string;
  key: string | null;
  name: string | null;
  kind: string;
  position: number;
  leads: number;
}
interface Pipeline {
  stages: Stage[];
  lostReasons: { id: string; key: string | null; name: string | null; active: boolean }[];
}

const call = (method: "get" | "post" | "patch" | "delete", path: string, email: string, tenant = "blacker") =>
  h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
const pipeline = async (email = MANAGER, tenant = "blacker"): Promise<Pipeline> =>
  (await call("get", "/pipeline", email, tenant).expect(200)).body as Pipeline;
const stage = async (key: string): Promise<Stage> => {
  const found = (await pipeline()).stages.find((s) => s.key === key);
  if (!found) throw new Error(`no stage ${key}`);
  return found;
};

beforeAll(async () => {
  h = await startApp();
  await h.addUser(EXEC, "Pia Exec", "blacker", "sales_executive");
  await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
});

afterAll(async () => {
  await h.close();
});

describe("pipeline: reading and moving leads", () => {
  let leadId = "";

  it("starts every workspace with the PRD stages and starter lost reasons", async () => {
    const p = await pipeline();
    expect(p.stages.map((s) => s.key)).toEqual([
      "new",
      "contacted",
      "site_visit_scheduled",
      "site_visit_done",
      "design_shared",
      "quote_sent",
      "negotiation",
      "won",
      "lost",
    ]);
    expect(p.stages.map((s) => s.position)).toEqual(
      [...p.stages.map((s) => s.position)].sort((a, b) => a - b),
    );
    expect(p.lostReasons.every((r) => r.active && r.key)).toBe(true);
    const uae = await pipeline(UAE, "test-interiors");
    expect(uae.stages).toHaveLength(9);
    expect(uae.stages.some((s) => p.stages.some((b) => b.id === s.id))).toBe(false); // each workspace has its own rows
  });

  it("puts a new lead in the first stage and moves it, keeping status and history in step", async () => {
    const created = await call("post", "/leads", EXEC).send({ name: "Pipeline Lead" }).expect(201);
    leadId = created.body.id as string;
    expect(created.body).toMatchObject({
      status: "open",
      stage: { key: "new", kind: "open" },
      lostReason: null,
    });

    const contacted = await stage("contacted");
    const moved = await call("post", `/leads/${leadId}/move`, EXEC)
      .send({ stageId: contacted.id })
      .expect(200);
    expect(moved.body.stage).toMatchObject({ id: contacted.id, key: "contacted" });

    const lost = await stage("lost");
    const noReason = await call("post", `/leads/${leadId}/move`, EXEC).send({ stageId: lost.id }).expect(400);
    expect(noReason.body.error).toMatchObject({
      code: "lost_reason_required",
      details: { field: "lostReasonId" },
    });
    const reason = (await pipeline()).lostReasons.find((r) => r.key === "price");
    const asLost = await call("post", `/leads/${leadId}/move`, EXEC)
      .send({ stageId: lost.id, lostReasonId: reason?.id })
      .expect(200);
    expect(asLost.body).toMatchObject({
      status: "lost",
      stage: { key: "lost" },
      lostReason: { key: "price" },
    });

    const won = await stage("won");
    const asWon = await call("post", `/leads/${leadId}/move`, EXEC).send({ stageId: won.id }).expect(200);
    expect(asWon.body).toMatchObject({ status: "won", lostReason: null });

    const history = await call("get", `/leads/${leadId}/history`, EXEC).expect(200);
    expect(
      (
        history.body.items as { from: { key: string } | null; to: { key: string }; by: { name: string } }[]
      ).map((e) => [e.from?.key ?? null, e.to.key, e.by.name]),
    ).toEqual([
      ["lost", "won", "Pia Exec"],
      ["contacted", "lost", "Pia Exec"],
      ["new", "contacted", "Pia Exec"],
    ]);
    const audits = await h.pool.query(
      "SELECT count(*)::int AS n FROM app.audit_events WHERE entity_type='lead' AND entity_id=$1 AND action='POST /leads/:id/move'",
      [leadId],
    );
    expect(audits.rows[0].n).toBe(3); // the refused move left no event
  });

  it("rejects unknown stages and reasons, and other workspaces' stages", async () => {
    const uaeStage = (await pipeline(UAE, "test-interiors")).stages[1]?.id;
    for (const stageId of ["00000000-0000-4000-8000-000000000000", uaeStage]) {
      const res = await call("post", `/leads/${leadId}/move`, EXEC).send({ stageId }).expect(400);
      expect(res.body.error.code).toBe("invalid_stage");
    }
    const lost = await stage("lost");
    const bad = await call("post", `/leads/${leadId}/move`, EXEC)
      .send({ stageId: lost.id, lostReasonId: "00000000-0000-4000-8000-000000000000" })
      .expect(400);
    expect(bad.body.error.code).toBe("invalid_lost_reason");
    await call("post", `/leads/${leadId}/move`, EXEC).send({ stageId: "nope" }).expect(400);
  });

  it("counts only the caller's leads for a sales executive, and filters the lead list by stage", async () => {
    await call("post", "/leads", MANAGER).send({ name: "Unassigned in New" }).expect(201);
    const mine = await pipeline(EXEC);
    const all = await pipeline(MANAGER);
    const count = (p: Pipeline, key: string): number => p.stages.find((s) => s.key === key)?.leads ?? -1;
    expect(count(mine, "won")).toBe(1);
    expect(count(mine, "new")).toBe(0);
    expect(count(all, "new")).toBeGreaterThanOrEqual(1);
    const won = await stage("won");
    const inWon = await call("get", `/leads?stageId=${won.id}`, EXEC).expect(200);
    expect((inWon.body.items as { name: string }[]).map((l) => l.name)).toEqual(["Pipeline Lead"]);
  });
});

describe("pipeline: managing stages and lost reasons", () => {
  it("needs pipeline.manage", async () => {
    const res = await call("post", "/pipeline/stages", EXEC).send({ name: "Measurement" }).expect(403);
    expect(res.body.error.details).toEqual({ missing: ["pipeline.manage"] });
    await call("post", "/pipeline/lost-reasons", EXEC).send({ name: "Budget cut" }).expect(403);
  });

  it("adds a stage after the last open one, renames, reorders and removes it", async () => {
    const created = await call("post", "/pipeline/stages", MANAGER)
      .send({ name: "  Measurement " })
      .expect(201);
    const id = created.body.id as string;
    const keys = async (): Promise<string[]> => (await pipeline()).stages.map((s) => s.key ?? s.name ?? "");
    expect(await keys()).toEqual([
      "new",
      "contacted",
      "site_visit_scheduled",
      "site_visit_done",
      "design_shared",
      "quote_sent",
      "negotiation",
      "Measurement",
      "won",
      "lost",
    ]);
    await call("patch", `/pipeline/stages/${id}`, MANAGER).send({ move: "up" }).expect(200);
    expect((await keys()).slice(6, 8)).toEqual(["Measurement", "negotiation"]);
    await call("patch", `/pipeline/stages/${id}`, MANAGER)
      .send({ move: "down", name: "Site measurement" })
      .expect(200);
    expect((await keys()).slice(6, 8)).toEqual(["negotiation", "Site measurement"]);
    await call("patch", `/pipeline/stages/${id}`, MANAGER).send({ name: null }).expect(400); // an added stage needs a name
    await call("patch", `/pipeline/stages/${id}`, MANAGER).send({}).expect(400);

    // A starting stage can be renamed and reset to its translated label.
    const contacted = await stage("contacted");
    await call("patch", `/pipeline/stages/${contacted.id}`, MANAGER)
      .send({ name: "First call done" })
      .expect(200);
    expect((await stage("contacted")).name).toBe("First call done");
    await call("patch", `/pipeline/stages/${contacted.id}`, MANAGER).send({ name: null }).expect(200);
    expect((await stage("contacted")).name).toBeNull();

    await call("delete", `/pipeline/stages/${id}`, MANAGER).expect(200, { id });
    expect(await keys()).not.toContain("Site measurement");
    await call("delete", `/pipeline/stages/${id}`, MANAGER).expect(404);
  });

  it("keeps stages that have leads or history, and at least one stage of each kind", async () => {
    const won = await stage("won");
    const inUse = await call("delete", `/pipeline/stages/${won.id}`, MANAGER).expect(409);
    expect(inUse.body.error.code).toBe("last_stage_of_kind");
    const contacted = await stage("contacted");
    const used = await call("delete", `/pipeline/stages/${contacted.id}`, MANAGER).expect(409);
    expect(used.body.error).toMatchObject({ code: "stage_in_use" });
  });

  it("adds a lost reason and retires one without losing it from past leads", async () => {
    const created = await call("post", "/pipeline/lost-reasons", MANAGER)
      .send({ name: "Budget cut" })
      .expect(201);
    const id = created.body.id as string;
    const lost = await stage("lost");
    const lead = await call("post", "/leads", MANAGER).send({ name: "Lost For Budget" }).expect(201);
    await call("post", `/leads/${lead.body.id as string}/move`, MANAGER)
      .send({ stageId: lost.id, lostReasonId: id })
      .expect(200);

    await call("patch", `/pipeline/lost-reasons/${id}`, MANAGER).send({ active: false }).expect(200);
    expect((await pipeline()).lostReasons.find((r) => r.id === id)).toMatchObject({
      name: "Budget cut",
      active: false,
    });
    const again = await call("post", "/leads", MANAGER).send({ name: "Second Loss" }).expect(201);
    const refused = await call("post", `/leads/${again.body.id as string}/move`, MANAGER)
      .send({ stageId: lost.id, lostReasonId: id })
      .expect(400);
    expect(refused.body.error.code).toBe("invalid_lost_reason");
    const kept = await call("get", `/leads/${lead.body.id as string}`, MANAGER).expect(200);
    expect(kept.body.lostReason).toMatchObject({ id, name: "Budget cut" });
    await call("patch", `/pipeline/lost-reasons/${id}`, MANAGER).send({ name: null }).expect(400);
  });
});
