import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const EXEC = "conv-exec@blacker.example";
const EXEC2 = "conv-exec2@blacker.example";
const MANAGER = "conv-manager@blacker.example";
const DESIGNER = "conv-designer@blacker.example";
const PM = "conv-pm@blacker.example";
const UAE = "admin@test-interiors.example";
let exec = "";
let designer = "";

interface Converted {
  id: string;
  projectId: string;
  clientId: string;
  propertyId: string | null;
}
interface Timeline {
  items: {
    id: string;
    summary: string | null;
    leadId: string | null;
    projectId: string | null;
    doneAt: string | null;
  }[];
  stageEvents: { to: { key: string | null } }[];
  timezone: string;
}

const call = (method: "get" | "post" | "patch" | "delete", path: string, email: string, tenant = "blacker") =>
  h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
const stage = async (kind: string, email: string, tenant = "blacker"): Promise<string> =>
  (
    (await call("get", "/pipeline", email, tenant).expect(200)).body.stages as {
      id: string;
      kind: string;
      key: string;
    }[]
  ).find((s) => s.kind === kind || s.key === kind)?.id ?? "";
const win = async (leadId: string, email: string, tenant = "blacker"): Promise<void> => {
  // Looked up before the request is built: supertest binds a request to the server when it is created.
  const stageId = await stage("won", email, tenant);
  await call("post", `/leads/${leadId}/move`, email, tenant).send({ stageId }).expect(200);
};

beforeAll(async () => {
  h = await startApp();
  exec = await h.addUser(EXEC, "Asha Exec", "blacker", "sales_executive");
  await h.addUser(EXEC2, "Ravi Exec", "blacker", "sales_executive");
  await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
  designer = await h.addUser(DESIGNER, "Dina Designer", "blacker", "designer");
  await h.addUser(PM, "Priya PM", "blacker", "project_manager");
});

afterAll(async () => {
  await h.close();
});

describe("lead to project (the Phase 1 exit criterion)", () => {
  let leadId = "";
  let converted: Converted;

  it("refuses to convert a lead that is not won", async () => {
    leadId = (
      await call("post", "/leads", EXEC)
        .send({
          name: "Kavya Raman",
          phone: "97910 25671",
          email: "kavya.conv@example.com",
          source: "referral",
          propertyType: "apartment",
          configuration: "3BHK",
          locality: "Besant Nagar",
          city: "Chennai",
          budgetMinMinor: 150_000_000,
          budgetMaxMinor: 250_000_000,
          notes: "Kitchen and two wardrobes first.",
        })
        .expect(201)
    ).body.id as string;
    const refused = await call("post", `/leads/${leadId}/convert`, EXEC)
      .send({ projectName: "Too early" })
      .expect(409);
    expect(refused.body.error.code).toBe("lead_not_won");
  });

  it("schedules a site visit, wins the lead and converts it in one step, audited", async () => {
    await call("post", `/leads/${leadId}/activities`, EXEC)
      .send({ kind: "call", summary: "First call" })
      .expect(201);
    const visit = await call("post", `/leads/${leadId}/activities`, EXEC)
      .send({
        kind: "site_visit",
        summary: "Measure the kitchen",
        dueAt: new Date(Date.now() + 86_400_000).toISOString(),
        locationText: "12 Lake View Road",
      })
      .expect(201);
    await win(leadId, EXEC);
    expect((await call("get", `/leads/${leadId}/matching-clients`, EXEC).expect(200)).body.items).toEqual([]);

    const res = await call("post", `/leads/${leadId}/convert`, EXEC)
      .send({ projectName: "Besant Nagar flat interiors" })
      .expect(200);
    converted = res.body as Converted;
    expect(converted.id).toBe(leadId);
    expect(converted.propertyId).not.toBeNull();

    const project = (await call("get", `/projects/${converted.projectId}`, EXEC).expect(200)).body;
    expect(project).toMatchObject({
      name: "Besant Nagar flat interiors",
      status: "planning",
      client: { id: converted.clientId, name: "Kavya Raman", phone: "+919791025671" },
      property: {
        id: converted.propertyId,
        configuration: "3BHK",
        locality: "Besant Nagar",
        city: "Chennai",
      },
      budgetMinMinor: 150_000_000,
      budgetMaxMinor: 250_000_000,
      budgetCurrency: "INR",
      scope: "Kitchen and two wardrobes first.",
      sourceLeadId: leadId,
      team: [{ userId: exec, role: "lead" }],
    });
    const client = (await call("get", `/clients/${converted.clientId}`, EXEC).expect(200)).body;
    expect(client).toMatchObject({ sourceLeadId: leadId, owner: { userId: exec }, properties: 1 });
    const lead = (await call("get", `/leads/${leadId}`, EXEC).expect(200)).body;
    expect(lead).toMatchObject({ status: "won", project: { id: converted.projectId } });

    // One timeline: the lead's calls and the planned visit, and how the lead moved through the pipeline.
    const timeline = (await call("get", `/projects/${converted.projectId}/activities`, EXEC).expect(200))
      .body as Timeline;
    expect(timeline.items.map((a) => a.summary)).toEqual(["Measure the kitchen", "First call"]);
    expect(timeline.items.every((a) => a.leadId === leadId && a.projectId === converted.projectId)).toBe(
      true,
    );
    expect(timeline.stageEvents.map((e) => e.to.key)).toEqual(["won"]);
    expect(timeline.timezone).toBe("Asia/Kolkata");
    const mine = (await call("get", "/follow-ups", EXEC).expect(200)).body.items as {
      id: string;
      project: { id: string } | null;
    }[];
    expect(mine.find((f) => f.id === (visit.body.id as string))?.project).toMatchObject({
      id: converted.projectId,
    });

    const audit = await h.pool.query(
      "SELECT action, entity_type, entity_id, after FROM app.audit_events WHERE action IN ('POST /leads/:id/convert','lead.converted') AND entity_id = ANY($1) ORDER BY action COLLATE \"C\"",
      [[leadId, converted.projectId]],
    );
    expect(audit.rows).toEqual([
      { action: "POST /leads/:id/convert", entity_type: "lead", entity_id: leadId, after: null },
      {
        action: "lead.converted",
        entity_type: "project",
        entity_id: converted.projectId,
        after: { leadId, clientId: converted.clientId, propertyId: converted.propertyId },
      },
    ]);
  });

  it("converts a lead once, and keeps the converted lead from being deleted", async () => {
    const again = await call("post", `/leads/${leadId}/convert`, EXEC)
      .send({ projectName: "Twice" })
      .expect(409);
    expect(again.body.error).toMatchObject({
      code: "already_converted",
      details: { projectId: converted.projectId },
    });
    const kept = await call("delete", `/leads/${leadId}`, MANAGER).expect(409);
    expect(kept.body.error.code).toBe("lead_converted");
  });

  it("offers an existing client with the same phone or e-mail, and can put the project under it", async () => {
    const second = (
      await call("post", "/leads", EXEC)
        .send({ name: "Kavya R (second flat)", phone: "+91 97910 25671", city: "Coimbatore" })
        .expect(201)
    ).body.id as string;
    await win(second, EXEC);
    const matches = (await call("get", `/leads/${second}/matching-clients`, EXEC).expect(200)).body.items;
    expect(matches).toEqual([{ id: converted.clientId, name: "Kavya Raman", kind: "individual" }]);
    // Another executive does not look after that client: not offered, and not usable.
    const other = (
      await call("post", "/leads", EXEC2).send({ name: "Same number", phone: "97910 25671" }).expect(201)
    ).body.id as string;
    await win(other, EXEC2);
    expect((await call("get", `/leads/${other}/matching-clients`, EXEC2).expect(200)).body.items).toEqual([]);
    const refused = await call("post", `/leads/${other}/convert`, EXEC2)
      .send({ projectName: "X", clientId: converted.clientId })
      .expect(400);
    expect(refused.body.error.code).toBe("invalid_client");

    const res = await call("post", `/leads/${second}/convert`, EXEC)
      .send({ projectName: "Coimbatore flat", clientId: converted.clientId })
      .expect(200);
    expect(res.body.clientId).toBe(converted.clientId);
    const client = (await call("get", `/clients/${converted.clientId}`, EXEC).expect(200)).body;
    expect(client.properties).toBe(2); // the second flat was added to the same client
    await call("post", `/leads/${other}/convert`, EXEC2)
      .send({ projectName: "X", clientId: converted.clientId, clientKind: "company" })
      .expect(400);
  });

  it("needs the permissions for everything it creates", async () => {
    const lead = (await call("post", "/leads", MANAGER).send({ name: "Manager's win" }).expect(201)).body
      .id as string;
    await win(lead, MANAGER);
    await call("post", `/leads/${lead}/convert`, DESIGNER).send({ projectName: "X" }).expect(403);
    await call("post", `/leads/${lead}/convert`, PM).send({ projectName: "X" }).expect(403); // no access to leads
    await call("post", `/leads/${lead}/convert`, EXEC).send({ projectName: "X" }).expect(404); // not their lead
    await call("post", `/leads/${lead}/convert`, MANAGER).send({}).expect(400);
    const res = await call("post", `/leads/${lead}/convert`, MANAGER)
      .send({ projectName: "Manager's project", clientKind: "company" })
      .expect(200);
    expect(res.body.propertyId).toBeNull(); // the lead said nothing about the place
    const project = (await call("get", `/projects/${res.body.projectId as string}`, MANAGER).expect(200))
      .body;
    expect(project.team).toHaveLength(1);
    expect(project.client.kind).toBe("company");
  });

  it("works the same in the other workspace, with its currency", async () => {
    const lead = (
      await call("post", "/leads", UAE, "test-interiors")
        .send({ name: "Noor Al Mansoori", phone: "050 123 9001", city: "Dubai", budgetMaxMinor: 30_000_000 })
        .expect(201)
    ).body.id as string;
    await win(lead, UAE, "test-interiors");
    const res = await call("post", `/leads/${lead}/convert`, UAE, "test-interiors")
      .send({ projectName: "Marina apartment" })
      .expect(200);
    const project = (
      await call("get", `/projects/${res.body.projectId as string}`, UAE, "test-interiors").expect(200)
    ).body;
    expect(project).toMatchObject({
      budgetCurrency: "AED",
      areaUnit: "sqm",
      client: { phone: "+971501239001" },
      property: { city: "Dubai" },
    });
    await call("get", `/projects/${res.body.projectId as string}`, MANAGER).expect(404);
  });

  describe("work on the project", () => {
    it("lets the team log and plan on the project, and keeps others out", async () => {
      const p = converted.projectId;
      await call("get", `/projects/${p}/activities`, DESIGNER).expect(404);
      await call("post", `/projects/${p}/activities`, DESIGNER)
        .send({ kind: "note", summary: "x" })
        .expect(404);
      await call("post", `/projects/${p}/members`, EXEC).send({ userId: designer }).expect(200);

      const note = await call("post", `/projects/${p}/activities`, DESIGNER)
        .send({ kind: "note", summary: "Client likes teak" })
        .expect(201);
      expect(note.body).toMatchObject({ leadId: null, projectId: p, by: { name: "Dina Designer" } });
      const due = new Date(Date.now() - 3_600_000).toISOString();
      const visit = await call("post", `/projects/${p}/activities`, DESIGNER)
        .send({ kind: "site_visit", summary: "Check the false ceiling", dueAt: due })
        .expect(201);
      expect(visit.body.assignee).toMatchObject({ userId: designer });
      // Handing work to someone else on a project needs projects.write.
      await call("post", `/projects/${p}/activities`, DESIGNER)
        .send({ kind: "call", dueAt: due, assigneeUserId: exec })
        .expect(403);
      await call("post", `/projects/${p}/activities`, EXEC)
        .send({ kind: "call", summary: "Ask about the hob", dueAt: due, assigneeUserId: designer })
        .expect(201);

      // The designer's day: both follow-ups, each pointing at the project.
      const day = (await call("get", "/follow-ups", DESIGNER).expect(200)).body.items as {
        summary: string;
        bucket: string;
        lead: unknown;
        project: { id: string; name: string } | null;
      }[];
      expect(day.map((f) => f.summary).sort()).toEqual(["Ask about the hob", "Check the false ceiling"]);
      expect(day.every((f) => f.project?.id === p && f.lead === null && f.bucket === "overdue")).toBe(true);

      const done = await call("post", `/activities/${visit.body.id as string}/complete`, DESIGNER)
        .send({ summary: "Ceiling is level" })
        .expect(200);
      expect(done.body.doneAt).not.toBeNull();
      await call("patch", `/activities/${note.body.id as string}`, DESIGNER)
        .send({ summary: "Client likes teak a lot" })
        .expect(200);
      // The lead's own history is shared with the project, but a designer still cannot reach the lead itself.
      await call("get", `/leads/${leadId}/activities`, DESIGNER).expect(403);
      const timeline = (await call("get", `/projects/${p}/activities`, DESIGNER).expect(200))
        .body as Timeline;
      expect(timeline.items.map((a) => a.summary)).toEqual(
        expect.arrayContaining([
          "First call",
          "Client likes teak a lot",
          "Ceiling is level",
          "Measure the kitchen",
        ]),
      );
      // What is logged on the project does not appear on the lead.
      const onLead = (await call("get", `/leads/${leadId}/activities`, EXEC).expect(200)).body.items as {
        summary: string;
      }[];
      expect(onLead.map((a) => a.summary).sort()).toEqual(["First call", "Measure the kitchen"]);

      // An author removes their own entry; someone else's needs the right to delete.
      await call("delete", `/activities/${note.body.id as string}`, EXEC).expect(403);
      await call("delete", `/activities/${note.body.id as string}`, DESIGNER).expect(200);
      await call("delete", `/projects/${p}/members/${designer}`, EXEC).expect(200);
      await call("post", `/activities/${visit.body.id as string}/complete`, DESIGNER)
        .send({})
        .expect(404);
    });
  });
});
