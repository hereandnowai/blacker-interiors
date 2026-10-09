import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const EXEC = "dup-exec@blacker.example";
const EXEC2 = "dup-exec2@blacker.example";
const MANAGER = "dup-manager@blacker.example";
const UAE = "admin@test-interiors.example";
let exec2 = "";

interface Duplicate {
  id: string | null;
  name: string;
  matchedOn: string;
  owner: { userId: string; name: string | null } | null;
}

const call = (method: "get" | "post" | "delete", path: string, email: string, tenant = "blacker") =>
  h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
const create = async (email: string, body: Record<string, unknown>, tenant = "blacker"): Promise<string> =>
  (await call("post", "/leads", email, tenant).send(body).expect(201)).body.id as string;
const duplicates = async (id: string, email: string): Promise<Duplicate[]> =>
  (await call("get", `/leads/${id}/duplicates`, email).expect(200)).body.items as Duplicate[];

beforeAll(async () => {
  h = await startApp();
  await h.addUser(EXEC, "Asha Exec", "blacker", "sales_executive");
  exec2 = await h.addUser(EXEC2, "Ravi Exec", "blacker", "sales_executive");
  await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
});

afterAll(async () => {
  await h.close();
});

describe("duplicate leads", () => {
  let mine = "";
  let ravis = "";

  it("warns about a lead with the same phone or e-mail, however the number was typed", async () => {
    mine = await create(EXEC, { name: "Lakshmi N", phone: "98410 55501", email: "Lakshmi@Example.com" });
    ravis = await create(EXEC2, { name: "Lakshmi Narayanan", phone: "+91 98410-55501" });
    const byMail = await create(MANAGER, { name: "L. Narayanan", email: "lakshmi@example.com" });
    await create(UAE, { name: "Same number, other workspace", phone: "+919841055501" }, "test-interiors");

    const seenByManager = await duplicates(mine, MANAGER);
    expect(seenByManager.map((d) => [d.id, d.matchedOn])).toEqual([
      [byMail, "email"],
      [ravis, "phone"],
    ]);
    expect(seenByManager[1]?.owner).toMatchObject({ userId: exec2, name: "Ravi Exec" });
  });

  it("tells a sales executive that a colleague has the same enquiry, without opening that lead to them", async () => {
    const seen = await duplicates(mine, EXEC);
    const colleague = seen.find((d) => d.matchedOn === "phone");
    expect(colleague).toMatchObject({ id: null, name: "Lakshmi Narayanan", owner: { name: "Ravi Exec" } });
    await call("get", `/leads/${ravis}`, EXEC).expect(404);
    await call("get", `/leads/${ravis}/duplicates`, EXEC).expect(404);
    await call("get", `/leads/${mine}/duplicates`, UAE, "test-interiors").expect(404);
  });

  it("merges one lead into another: history moves, gaps are filled, and the removed lead is kept in the audit log", async () => {
    await call("post", `/leads/${ravis}/activities`, EXEC2)
      .send({ kind: "call", summary: "Ravi's call" })
      .expect(201);
    await call("post", `/leads/${mine}/activities`, EXEC)
      .send({ kind: "note", summary: "Asha's note" })
      .expect(201);

    // Removing a lead is part of a merge, so it needs leads.delete; and both leads must be visible to the caller.
    await call("post", `/leads/${mine}/merge`, EXEC).send({ sourceId: ravis }).expect(403);
    await call("post", `/leads/${mine}/merge`, MANAGER).send({ sourceId: mine }).expect(409);
    await call("post", `/leads/${mine}/merge`, MANAGER).send({}).expect(400);
    await call("post", `/leads/${mine}/merge`, MANAGER)
      .send({ sourceId: "00000000-0000-4000-8000-000000000000" })
      .expect(404);

    const merged = await call("post", `/leads/${mine}/merge`, MANAGER).send({ sourceId: ravis }).expect(200);
    expect(merged.body).toMatchObject({
      id: mine,
      name: "Lakshmi N",
      phone: "+919841055501",
      email: "lakshmi@example.com",
      owner: { name: "Asha Exec" },
    });
    expect(merged.body.firstResponseAt).not.toBeNull(); // Ravi's call counts for the merged lead
    await call("get", `/leads/${ravis}`, MANAGER).expect(404);
    const timeline = (await call("get", `/leads/${mine}/activities`, EXEC).expect(200)).body.items as {
      summary: string;
    }[];
    expect(timeline.map((a) => a.summary).sort()).toEqual(["Asha's note", "Ravi's call"]);
    expect((await duplicates(mine, MANAGER)).map((d) => d.matchedOn)).toEqual(["email"]);

    const audit = await h.pool.query(
      "SELECT action, entity_id, before->>'name' AS removed, after FROM app.audit_events WHERE entity_type='lead' AND entity_id = ANY($1) AND action IN ('lead.merged_into','POST /leads/:id/merge') ORDER BY action COLLATE \"C\"",
      [[mine, ravis]],
    );
    expect(audit.rows).toEqual([
      { action: "POST /leads/:id/merge", entity_id: mine, removed: null, after: null },
      {
        action: "lead.merged_into",
        entity_id: ravis,
        removed: "Lakshmi Narayanan",
        after: { mergedInto: mine },
      },
    ]);
  });
});
