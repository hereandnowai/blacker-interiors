import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const EXEC = "prj-exec@blacker.example";
const MANAGER = "prj-manager@blacker.example";
const PM = "prj-pm@blacker.example";
const DESIGNER = "prj-designer@blacker.example";
const UAE = "admin@test-interiors.example";
let exec = "";
let designer = "";
let manager = "";

interface Project {
  id: string;
  name: string;
  status: string;
  client: { id: string; name: string };
  property: { id: string; label: string | null; city: string | null } | null;
  carpetArea: string | null;
  builtUpArea: string | null;
  areaUnit: string;
  budgetMinMinor: number | null;
  budgetMaxMinor: number | null;
  budgetCurrency: string | null;
  stylePreferences: string[];
  scope: string | null;
  members: number;
  team: { userId: string; name: string | null; role: string }[];
}

const call = (method: "get" | "post" | "patch" | "delete", path: string, email: string, tenant = "blacker") =>
  h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
const audits = async (id: string): Promise<string[]> =>
  (
    await h.pool.query(
      "SELECT action FROM app.audit_events WHERE entity_type='project' AND entity_id=$1 ORDER BY created_at",
      [id],
    )
  ).rows.map((r) => r.action as string);

beforeAll(async () => {
  h = await startApp();
  exec = await h.addUser(EXEC, "Asha Exec", "blacker", "sales_executive");
  manager = await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
  await h.addUser(PM, "Priya PM", "blacker", "project_manager");
  designer = await h.addUser(DESIGNER, "Dina Designer", "blacker", "designer");
});

afterAll(async () => {
  await h.close();
});

describe("projects", () => {
  let clientId = "";
  let propertyId = "";
  let otherProperty = "";
  let projectId = "";

  beforeAll(async () => {
    clientId = (await call("post", "/clients", EXEC).send({ name: "Project Client" }).expect(201)).body
      .id as string;
    propertyId = (
      await call("post", `/clients/${clientId}/properties`, EXEC)
        .send({ label: "Anna Nagar flat", configuration: "3BHK", city: "Chennai" })
        .expect(201)
    ).body.id as string;
    const other = (await call("post", "/clients", MANAGER).send({ name: "Another Client" }).expect(201)).body
      .id as string;
    otherProperty = (
      await call("post", `/clients/${other}/properties`, MANAGER).send({ label: "Their office" }).expect(201)
    ).body.id as string;
  });

  it("creates a project for a client the caller can see, with exact areas and money, led by its creator", async () => {
    const res = await call("post", "/projects", EXEC)
      .send({
        name: "Anna Nagar flat interiors",
        clientId,
        propertyId,
        carpetArea: "1250.5",
        builtUpArea: "1400",
        budgetMinMinor: 150_000_000,
        budgetMaxMinor: 250_000_000,
        stylePreferences: ["modern", "minimal"],
        scope: "Kitchen and three wardrobes",
      })
      .expect(201);
    const project = res.body as Project;
    projectId = project.id;
    expect(project).toMatchObject({
      name: "Anna Nagar flat interiors",
      status: "planning",
      client: { id: clientId, name: "Project Client" },
      property: { id: propertyId, label: "Anna Nagar flat", city: "Chennai" },
      carpetArea: "1250.5",
      builtUpArea: "1400",
      areaUnit: "sqft",
      budgetMinMinor: 150_000_000,
      budgetMaxMinor: 250_000_000,
      budgetCurrency: "INR",
      stylePreferences: ["modern", "minimal"],
      scope: "Kitchen and three wardrobes",
      members: 1,
      team: [{ userId: exec, name: "Asha Exec", role: "lead" }],
    });
    const stored = await h.pool.query("SELECT carpet_area_mm2 FROM app.projects WHERE id=$1", [projectId]);
    expect(stored.rows[0].carpet_area_mm2).toBe("116175251.520"); // 1250.5 sq.ft, to the square millimetre
    expect(await audits(projectId)).toEqual(["POST /projects"]);
  });

  it("uses the other workspace's area unit and currency there", async () => {
    const c = (await call("post", "/clients", UAE, "test-interiors").send({ name: "Noor" }).expect(201)).body
      .id as string;
    const res = await call("post", "/projects", UAE, "test-interiors")
      .send({ name: "Marina apartment", clientId: c, carpetArea: "116.18", budgetMaxMinor: 30_000_000 })
      .expect(201);
    expect(res.body).toMatchObject({ carpetArea: "116.18", areaUnit: "sqm", budgetCurrency: "AED" });
  });

  it("rejects a client the caller cannot see, someone else's property and malformed values", async () => {
    const bad = async (body: Record<string, unknown>, email = EXEC): Promise<string> =>
      (
        await call("post", "/projects", email)
          .send({ name: "X", clientId, ...body })
          .expect(400)
      ).body.error.code as string;
    expect(await bad({ propertyId: otherProperty })).toBe("invalid_property");
    expect(await bad({ carpetArea: "1,250" })).toBe("validation_failed");
    expect(await bad({ carpetArea: 1250.5 })).toBe("validation_failed"); // text, never a float
    expect(await bad({ stylePreferences: ["baroque"] })).toBe("validation_failed");
    expect(await bad({ stylePreferences: ["modern", "modern"] })).toBe("validation_failed");
    expect(await bad({ status: "paused" })).toBe("validation_failed");
    expect(await bad({ budgetMinMinor: 9, budgetMaxMinor: 1 })).toBe("validation_failed");
    expect(await bad({ budgetMaxMinor: 10.5 })).toBe("validation_failed");
    // The executive does not look after this client, so it is not theirs to start a project for.
    const others = (await call("get", "/clients?q=another", MANAGER).expect(200)).body.items[0].id as string;
    expect(await bad({ clientId: others })).toBe("invalid_client");
    await call("post", "/projects", DESIGNER).send({ name: "X", clientId }).expect(403);
  });

  it("shows people the projects they are on, and managers every project", async () => {
    const names = async (email: string, query = ""): Promise<string[]> =>
      ((await call("get", `/projects?limit=100${query}`, email).expect(200)).body.items as Project[]).map(
        (p) => p.name,
      );
    expect(await names(EXEC)).toEqual(["Anna Nagar flat interiors"]);
    expect(await names(DESIGNER)).toEqual([]);
    expect(await names(MANAGER)).toContain("Anna Nagar flat interiors");
    expect(await names(PM)).toContain("Anna Nagar flat interiors");
    expect(await names(MANAGER)).not.toContain("Marina apartment");
    expect(await names(MANAGER, "&q=project+client")).toEqual(["Anna Nagar flat interiors"]); // by the client's name
    expect(await names(MANAGER, "&status=completed")).toEqual([]);
    expect(await names(MANAGER, `&clientId=${clientId}`)).toEqual(["Anna Nagar flat interiors"]);
    await call("get", `/projects/${projectId}`, DESIGNER).expect(404);
    await call("get", `/projects/${projectId}`, UAE, "test-interiors").expect(404);
    await call("get", "/projects?cursor=garbage", MANAGER).expect(400);
  });

  it("puts people on the team: they then see the project, and there is one lead at a time", async () => {
    await call("post", `/projects/${projectId}/members`, DESIGNER).send({ userId: designer }).expect(403);
    const added = await call("post", `/projects/${projectId}/members`, EXEC)
      .send({ userId: designer })
      .expect(200);
    expect((added.body as Project).team.map((m) => [m.name, m.role])).toEqual([
      ["Asha Exec", "lead"],
      ["Dina Designer", "member"],
    ]);
    await call("get", `/projects/${projectId}`, DESIGNER).expect(200);
    // A designer on the team reads the project but may not change it.
    await call("patch", `/projects/${projectId}`, DESIGNER).send({ status: "design" }).expect(403);

    const led = await call("post", `/projects/${projectId}/members`, MANAGER)
      .send({ userId: manager, role: "lead" })
      .expect(200);
    expect((led.body as Project).team.map((m) => [m.name, m.role])).toEqual([
      ["Mani Manager", "lead"],
      ["Asha Exec", "member"],
      ["Dina Designer", "member"],
    ]);
    const outsider = await call("post", `/projects/${projectId}/members`, MANAGER)
      .send({ userId: h.userId(UAE) })
      .expect(400);
    expect(outsider.body.error.code).toBe("invalid_member");

    const removed = await call("delete", `/projects/${projectId}/members/${designer}`, MANAGER).expect(200);
    expect((removed.body as Project).members).toBe(2);
    await call("get", `/projects/${projectId}`, DESIGNER).expect(404);
    await call("delete", `/projects/${projectId}/members/${designer}`, MANAGER).expect(404);
  });

  it("updates a project, clears values with null, and keeps the budget's currency in step", async () => {
    const res = await call("patch", `/projects/${projectId}`, EXEC)
      .send({
        name: "Anna Nagar flat",
        status: "design",
        carpetArea: "1300",
        builtUpArea: null,
        budgetMinMinor: null,
        stylePreferences: ["indian_contemporary"],
        scope: null,
      })
      .expect(200);
    expect(res.body).toMatchObject({
      name: "Anna Nagar flat",
      status: "design",
      carpetArea: "1300",
      builtUpArea: null,
      budgetMinMinor: null,
      budgetMaxMinor: 250_000_000,
      budgetCurrency: "INR",
      stylePreferences: ["indian_contemporary"],
      scope: null,
    });
    const cleared = await call("patch", `/projects/${projectId}`, EXEC)
      .send({ budgetMaxMinor: null })
      .expect(200);
    expect(cleared.body.budgetCurrency).toBeNull();
    await call("patch", `/projects/${projectId}`, EXEC).send({}).expect(400);
    await call("patch", `/projects/${projectId}`, EXEC).send({ clientId }).expect(400); // the client is fixed
    await call("patch", `/projects/${projectId}`, EXEC).send({ propertyId: otherProperty }).expect(400);
    const detached = await call("patch", `/projects/${projectId}`, EXEC)
      .send({ propertyId: null })
      .expect(200);
    expect(detached.body.property).toBeNull();
    await call("patch", `/projects/${projectId}`, EXEC).send({ propertyId }).expect(200);
  });

  it("keeps a client and a property that have a project, and deletes a project only for those who may", async () => {
    const kept = await call("delete", `/clients/${clientId}`, MANAGER).expect(409);
    expect(kept.body.error.code).toBe("client_has_projects");
    const keptProperty = await call("delete", `/properties/${propertyId}`, EXEC).expect(409);
    expect(keptProperty.body.error.code).toBe("property_has_projects");

    await call("delete", `/projects/${projectId}`, EXEC).expect(403);
    await call("delete", `/projects/${projectId}`, MANAGER).expect(403); // a sales manager does not delete projects
    await call("delete", `/projects/${projectId}`, PM).expect(200, { id: projectId });
    await call("get", `/projects/${projectId}`, PM).expect(404);
    expect((await audits(projectId)).at(-1)).toBe("DELETE /projects/:id");
    await call("delete", `/clients/${clientId}`, MANAGER).expect(200); // nothing holds the client any more
  });
});
