import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const EXEC = "cli-exec@blacker.example";
const EXEC2 = "cli-exec2@blacker.example";
const MANAGER = "cli-manager@blacker.example";
const ACCOUNTS = "cli-accounts@blacker.example";
const DESIGNER = "designer@blacker.example";
const UAE = "admin@test-interiors.example";
let exec = "";
let exec2 = "";

interface Detail {
  id: string;
  name: string;
  phone: string | null;
  owner: { userId: string; name: string | null } | null;
  contacts: number;
  properties: number;
  contactList: { id: string; name: string; isPrimary: boolean; phone: string | null }[];
  propertyList: { id: string; label: string | null; country: string | null; latitude: number | null }[];
}

const call = (method: "get" | "post" | "patch" | "delete", path: string, email: string, tenant = "blacker") =>
  h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
const create = async (email: string, body: Record<string, unknown>, tenant = "blacker"): Promise<Detail> =>
  (await call("post", "/clients", email, tenant).send(body).expect(201)).body as Detail;
const audits = async (type: string, id: string): Promise<string[]> =>
  (
    await h.pool.query(
      "SELECT action FROM app.audit_events WHERE entity_type=$1 AND entity_id=$2 ORDER BY created_at",
      [type, id],
    )
  ).rows.map((r) => r.action as string);

beforeAll(async () => {
  h = await startApp();
  exec = await h.addUser(EXEC, "Asha Exec", "blacker", "sales_executive");
  exec2 = await h.addUser(EXEC2, "Ravi Exec", "blacker", "sales_executive");
  await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
  await h.addUser(ACCOUNTS, "Anu Accounts", "blacker", "accounts");
});

afterAll(async () => {
  await h.close();
});

describe("clients", () => {
  let mine = "";
  let company = "";

  it("creates a person or a company, normalising the phone with the workspace's country", async () => {
    const person = await create(EXEC, {
      name: " Lakshmi Narayanan ",
      phone: "98410 55590",
      email: "L@Example.com",
    });
    mine = person.id;
    expect(person).toMatchObject({
      kind: "individual",
      name: "Lakshmi Narayanan",
      phone: "+919841055590",
      email: "l@example.com",
      owner: { userId: exec, name: "Asha Exec" }, // an executive's client is their own
      contacts: 0,
      properties: 0,
      contactList: [],
      propertyList: [],
    });
    const firm = await create(MANAGER, {
      kind: "company",
      name: "Kumar Hospitality Pvt Ltd",
      ownerUserId: exec2,
    });
    company = firm.id;
    expect(firm).toMatchObject({ kind: "company", owner: { userId: exec2 } });
    expect((await create(MANAGER, { name: "Nobody's yet" })).owner).toBeNull();
    const uae = await create(UAE, { name: "Farid Hussain", phone: "050 123 4567" }, "test-interiors");
    expect(uae.phone).toBe("+971501234567");
    expect(await audits("client", mine)).toEqual(["POST /clients"]);
  });

  it("rejects bad input and an owner the caller may not choose", async () => {
    const bad = async (body: Record<string, unknown>, email = MANAGER) =>
      (await call("post", "/clients", email).send(body).expect(400)).body.error.code as string;
    expect(await bad({ name: "X", phone: "12345" })).toBe("invalid_phone");
    expect(await bad({ name: "   " })).toBe("validation_failed");
    expect(await bad({ name: "X", kind: "charity" })).toBe("validation_failed");
    expect(await bad({ name: "X", tenantId: "00000000-0000-4000-8000-000000000000" })).toBe(
      "validation_failed",
    );
    expect(await bad({ name: "X", ownerUserId: h.userId(UAE) })).toBe("invalid_owner");
    const refused = await call("post", "/clients", EXEC)
      .send({ name: "For Ravi", ownerUserId: exec2 })
      .expect(403);
    expect(refused.body.error.details).toEqual({ missing: ["clients.read_all"] });
  });

  it("shows an executive their own clients, a manager and accounts all of them, and others none", async () => {
    const names = async (email: string, query = ""): Promise<string[]> =>
      (
        (await call("get", `/clients?limit=100${query}`, email).expect(200)).body.items as { name: string }[]
      ).map((c) => c.name);
    expect(await names(EXEC)).toEqual(["Lakshmi Narayanan"]);
    expect(await names(MANAGER)).toEqual(
      expect.arrayContaining(["Lakshmi Narayanan", "Kumar Hospitality Pvt Ltd", "Nobody's yet"]),
    );
    expect(await names(ACCOUNTS)).toEqual(expect.arrayContaining(["Lakshmi Narayanan", "Nobody's yet"]));
    expect(await names(MANAGER)).not.toContain("Farid Hussain");
    expect(await names(MANAGER, "&q=kumar+hosp")).toEqual(["Kumar Hospitality Pvt Ltd"]);
    expect(await names(MANAGER, "&q=98410")).toEqual(["Lakshmi Narayanan"]);
    // Other suites share this database and add companies of their own, so the filters are combined.
    expect(await names(MANAGER, "&kind=company&q=kumar")).toEqual(["Kumar Hospitality Pvt Ltd"]);
    expect(await names(MANAGER, "&kind=individual&q=kumar")).toEqual([]);
    await call("get", "/clients", DESIGNER).expect(403);
    await call("get", `/clients/${company}`, EXEC).expect(404);
    await call("get", `/clients/${company}`, EXEC2).expect(200);
    await call("get", `/clients/${mine}`, UAE, "test-interiors").expect(404);
    await call("post", "/clients", ACCOUNTS).send({ name: "Not allowed" }).expect(403);
    const first = await call("get", "/clients?limit=1", MANAGER).expect(200);
    const second = await call(
      "get",
      `/clients?limit=1&cursor=${first.body.nextCursor as string}`,
      MANAGER,
    ).expect(200);
    expect(second.body.items[0].id).not.toBe(first.body.items[0].id);
    await call("get", "/clients?cursor=garbage", MANAGER).expect(400);
  });

  it("updates a client, clears fields with null, and hands it over only through a manager", async () => {
    const res = await call("patch", `/clients/${mine}`, EXEC)
      .send({ name: "Lakshmi N", phone: "+971 50 765 4321", email: null, notes: "Prefers WhatsApp" })
      .expect(200);
    expect(res.body).toMatchObject({ name: "Lakshmi N", phone: "+971507654321", email: null });
    await call("patch", `/clients/${mine}`, EXEC).send({}).expect(400);
    await call("patch", `/clients/${mine}`, EXEC).send({ phone: "nope" }).expect(400);
    await call("patch", `/clients/${mine}`, EXEC).send({ ownerUserId: exec2 }).expect(403);
    await call("patch", `/clients/${company}`, EXEC).send({ name: "mine now" }).expect(404);
    const moved = await call("patch", `/clients/${mine}`, MANAGER).send({ ownerUserId: exec2 }).expect(200);
    expect(moved.body.owner).toMatchObject({ userId: exec2 });
    await call("get", `/clients/${mine}`, EXEC).expect(404);
    await call("patch", `/clients/${mine}`, MANAGER).send({ ownerUserId: exec }).expect(200);
    expect(await audits("client", mine)).toEqual([
      "POST /clients",
      "PATCH /clients/:id",
      "PATCH /clients/:id",
      "PATCH /clients/:id",
    ]);
  });

  const detail = async (id: string, email: string): Promise<Detail> =>
    (await call("get", `/clients/${id}`, email).expect(200)).body as Detail;

  it("keeps contacts with one main contact at a time", async () => {
    const one = await call("post", `/clients/${company}/contacts`, EXEC2)
      .send({ name: "Suresh Kumar", role: "Director", phone: "98111 00001", isPrimary: true })
      .expect(201);
    expect(one.body).toMatchObject({ name: "Suresh Kumar", phone: "+919811100001", isPrimary: true });
    const suresh = one.body.id as string;
    const two = await call("post", `/clients/${company}/contacts`, EXEC2)
      .send({ name: "Latha R", role: "Facilities manager", email: "Latha@Example.com", isPrimary: true })
      .expect(201);
    expect(two.body).toMatchObject({ email: "latha@example.com", isPrimary: true });
    const after = await detail(company, EXEC2);
    expect(after.contacts).toBe(2);
    expect(after.contactList.map((c) => [c.name, c.isPrimary])).toEqual([
      ["Latha R", true],
      ["Suresh Kumar", false],
    ]);
    const swapped = await call("patch", `/contacts/${suresh}`, EXEC2)
      .send({ isPrimary: true, role: null })
      .expect(200);
    expect(swapped.body).toMatchObject({ id: suresh, isPrimary: true, role: null });
    expect((await detail(company, EXEC2)).contactList.map((c) => [c.name, c.isPrimary])).toEqual([
      ["Suresh Kumar", true],
      ["Latha R", false],
    ]);
    // Someone who cannot see the client cannot touch its contacts either.
    await call("patch", `/contacts/${suresh}`, EXEC).send({ name: "x" }).expect(404);
    await call("delete", `/contacts/${suresh}`, EXEC).expect(404);
    await call("post", `/clients/${company}/contacts`, EXEC).send({ name: "x" }).expect(404);
    await call("post", `/clients/${company}/contacts`, EXEC2).send({ name: "x", phone: "12" }).expect(400);
    await call("delete", `/contacts/${suresh}`, EXEC2).expect(200, { id: suresh });
    await call("delete", `/contacts/${suresh}`, EXEC2).expect(404);
    // The audit trail names the contact itself, from the moment it was added.
    expect(await audits("contact", suresh)).toEqual([
      "POST /clients/:id/contacts",
      "PATCH /contacts/:id",
      "DELETE /contacts/:id",
    ]);
  });

  it("keeps properties with an address in the workspace's country unless told otherwise", async () => {
    const added = await call("post", `/clients/${mine}/properties`, EXEC)
      .send({
        label: "Anna Nagar flat",
        propertyType: "apartment",
        configuration: "3BHK",
        addressLine1: "12 Lake View Road",
        locality: "Anna Nagar",
        city: "Chennai",
        postalCode: "600040",
        latitude: 13.085,
        longitude: 80.2101,
      })
      .expect(201);
    expect(added.body).toMatchObject({
      label: "Anna Nagar flat",
      country: "IN",
      latitude: 13.085,
      clientId: mine,
    });
    const id = added.body.id as string;
    const abroad = await call("post", `/clients/${mine}/properties`, EXEC)
      .send({ label: "Dubai apartment", country: "ae" })
      .expect(201);
    expect(abroad.body.country).toBe("AE");
    const after = await detail(mine, EXEC);
    expect(after.properties).toBe(2);
    expect(after.propertyList.map((p) => p.country)).toEqual(["IN", "AE"]);

    const bad = async (body: Record<string, unknown>) =>
      call("post", `/clients/${mine}/properties`, EXEC).send(body).expect(400);
    await bad({ notes: "nothing that says where" });
    await bad({ label: "Half a spot", latitude: 13.08 });
    await bad({ label: "X", propertyType: "castle" });
    await bad({ label: "X", country: "India" });

    const edited = await call("patch", `/properties/${id}`, EXEC)
      .send({ label: "Lake View flat", latitude: null, longitude: null })
      .expect(200);
    expect(edited.body).toMatchObject({ id, label: "Lake View flat", latitude: null, longitude: null });
    // A property cannot be emptied of everything that says where or what it is.
    const emptied = await call("patch", `/properties/${id}`, EXEC)
      .send({ label: null, addressLine1: null, locality: null, city: null })
      .expect(400);
    expect(emptied.body.error.code).toBe("validation_failed");
    await call("patch", `/properties/${id}`, EXEC2).send({ label: "x" }).expect(404);
    await call("delete", `/properties/${id}`, EXEC).expect(200, { id });
    expect(await audits("property", id)).toEqual([
      "POST /clients/:id/properties",
      "PATCH /properties/:id",
      "DELETE /properties/:id",
    ]);
  });

  it("deletes a client with its contacts and properties, for someone who may", async () => {
    await call("delete", `/clients/${company}`, EXEC2).expect(403);
    await call("delete", `/clients/${company}`, MANAGER).expect(200, { id: company });
    await call("get", `/clients/${company}`, MANAGER).expect(404);
    const left = await h.pool.query("SELECT 1 FROM app.contacts WHERE client_id=$1", [company]);
    expect(left.rowCount).toBe(0);
    expect(await audits("client", company)).toEqual(["POST /clients", "DELETE /clients/:id"]);
  });
});
