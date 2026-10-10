import { STARTER_CONTRACT_TEMPLATE, STARTER_CONTRACT_TEMPLATE_NAME } from "@designos/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const RUN = String(Date.now()).slice(-6);
const MANAGER = "word-manager@blacker.example";
const EXEC = "word-exec@blacker.example";
const UAE_ADMIN = "admin@test-interiors.example";
let projectId = "";
let starterId = "";

const call = (method: "get" | "post" | "put" | "delete", path: string, email: string, tenant = "blacker") =>
  h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
const day = (offset: number): string => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};
interface Template {
  id: string;
  name: string;
  isDefault: boolean;
}
const templates = async (email = EXEC, tenant = "blacker"): Promise<Template[]> =>
  (await call("get", "/contract-templates", email, tenant).expect(200)).body.items as Template[];

/** An accepted quote of 1,180.00 on the project. */
async function acceptedQuote(): Promise<string> {
  const made = await call("post", `/projects/${projectId}/quotes`, EXEC).send({}).expect(201);
  const id = made.body.id as string;
  await call("put", `/quotes/${id}`, EXEC)
    .send({
      title: "Bedroom works",
      issueDate: day(0),
      validUntil: day(15),
      rounding: "none",
      sections: [
        { title: "Bedroom", lines: [{ description: "Wardrobe", kind: "lump_sum", amount: "1000" }] },
      ],
    })
    .expect(200);
  await call("post", `/quotes/${id}/issue`, EXEC).send({ version: 1 }).expect(200);
  await call("post", `/quotes/${id}/accept`, EXEC).send({ version: 1 }).expect(200);
  return id;
}

beforeAll(async () => {
  h = await startApp();
  await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
  const exec = await h.addUser(EXEC, "Asha Exec", "blacker", "sales_executive");
  const client = await call("post", "/clients", MANAGER)
    .send({ kind: "individual", name: "Wording Sangeetha" })
    .expect(201);
  const project = await call("post", "/projects", MANAGER)
    .send({ name: "Wording 216/4", clientId: client.body.id })
    .expect(201);
  projectId = project.body.id as string;
  await call("post", `/projects/${projectId}/members`, MANAGER).send({ userId: exec }).expect(200);
});

afterAll(async () => {
  await h.close();
});

describe("contract templates", () => {
  const wording = { sections: [{ heading: "Scope", clauses: ["As in quote {{quote.number}}."] }] };
  let villa = "";

  it("start with the sample wording as the default, for everyone who reads contracts", async () => {
    const starter = (await templates()).find((t) => t.name === STARTER_CONTRACT_TEMPLATE_NAME);
    expect(starter).toMatchObject({ isDefault: true, content: STARTER_CONTRACT_TEMPLATE });
    starterId = starter?.id ?? "";
  });

  it("are kept by those who manage them: added, saved as a whole, made the default, removed", async () => {
    await call("post", "/contract-templates", EXEC).send({ name: "Mine", content: wording }).expect(403);
    await call("post", "/contract-templates", MANAGER)
      .send({ name: "Bad", content: { sections: [{ heading: "", clauses: [] }] } })
      .expect(400);
    const made = await call("post", "/contract-templates", MANAGER)
      .send({ name: `Villa works ${RUN}`, content: wording })
      .expect(201);
    villa = made.body.id as string;
    expect(made.body).toMatchObject({ isDefault: false, content: wording });
    const twice = await call("post", "/contract-templates", MANAGER)
      .send({ name: `villa WORKS ${RUN}`, content: wording })
      .expect(409);
    expect(twice.body.error.code).toBe("name_taken");

    const longer = {
      sections: [...wording.sections, { heading: "Handover", clauses: ["On completion."] }],
    };
    await call("put", `/contract-templates/${villa}`, EXEC)
      .send({ name: "Mine", content: longer })
      .expect(403);
    const saved = await call("put", `/contract-templates/${villa}`, MANAGER)
      .send({ name: `Villas ${RUN}`, content: longer, isDefault: true })
      .expect(200);
    expect(saved.body).toMatchObject({ name: `Villas ${RUN}`, isDefault: true, content: longer });
    expect((await templates()).filter((t) => t.isDefault).map((t) => t.id)).toEqual([villa]);
    const taken = await call("put", `/contract-templates/${villa}`, MANAGER)
      .send({ name: STARTER_CONTRACT_TEMPLATE_NAME, content: longer })
      .expect(409);
    expect(taken.body.error.code).toBe("name_taken");

    // Another workspace has none of this.
    expect((await templates(UAE_ADMIN, "test-interiors")).map((t) => t.id)).not.toContain(villa);
    await call("put", `/contract-templates/${villa}`, UAE_ADMIN, "test-interiors")
      .send({ name: "Theirs", content: wording })
      .expect(404);
    await call("delete", `/contract-templates/${villa}`, UAE_ADMIN, "test-interiors").expect(404);
  });

  it("give a new contract its wording: the default, or the one that is chosen", async () => {
    // The default is the template made above.
    const byDefault = await call("post", `/quotes/${await acceptedQuote()}/contract`, EXEC)
      .send({})
      .expect(201);
    expect(byDefault.body.document.sections.map((s: { heading: string }) => s.heading)).toEqual([
      "Scope",
      "Handover",
    ]);
    const chosen = await call("post", `/quotes/${await acceptedQuote()}/contract`, EXEC)
      .send({ templateId: starterId })
      .expect(201);
    expect(chosen.body.document).toEqual(STARTER_CONTRACT_TEMPLATE);
    const missing = await call("post", `/quotes/${await acceptedQuote()}/contract`, EXEC)
      .send({ templateId: "00000000-0000-4000-8000-000000000000" })
      .expect(404);
    expect(missing.body.error.code).toBe("template_not_found");

    // Removing the default hands the mark on; a contract made from it keeps its wording.
    await call("delete", `/contract-templates/${villa}`, EXEC).expect(403);
    await call("delete", `/contract-templates/${villa}`, MANAGER).expect(200);
    await call("delete", `/contract-templates/${villa}`, MANAGER).expect(404);
    const after = await templates();
    expect(after.filter((t) => t.isDefault)).toHaveLength(1);
    // Put the sample back as the default for whoever comes next.
    await call("put", `/contract-templates/${starterId}`, MANAGER)
      .send({ name: STARTER_CONTRACT_TEMPLATE_NAME, content: STARTER_CONTRACT_TEMPLATE, isDefault: true })
      .expect(200);
    expect(
      (await call("get", `/contracts/${byDefault.body.id as string}`, EXEC).expect(200)).body.document
        .sections,
    ).toHaveLength(2);

    const audit = await h.pool.query(
      "SELECT action FROM app.audit_events WHERE entity_type='contract_template' AND entity_id=$1 ORDER BY created_at",
      [villa],
    );
    expect(audit.rows.map((r) => (r.action as string).split(" ")[0])).toEqual(["POST", "PUT", "DELETE"]);
  });
});

describe("the clause library", () => {
  it("is read by everyone who reads contracts and kept by those who manage templates", async () => {
    const clause = { title: `Warranty ${RUN}`, body: "One year from handover." };
    await call("post", "/contract-clauses", EXEC).send(clause).expect(403);
    await call("post", "/contract-clauses", MANAGER).send({ title: "No body", body: " " }).expect(400);
    const made = await call("post", "/contract-clauses", MANAGER).send(clause).expect(201);
    const id = made.body.id as string;
    expect(made.body).toMatchObject(clause);
    expect((await call("post", "/contract-clauses", MANAGER).send(clause).expect(409)).body.error.code).toBe(
      "title_taken",
    );
    const listed = (await call("get", "/contract-clauses", EXEC).expect(200)).body.items as { id: string }[];
    expect(listed.map((c) => c.id)).toContain(id);
    const elsewhere = (await call("get", "/contract-clauses", UAE_ADMIN, "test-interiors").expect(200)).body
      .items as { id: string }[];
    expect(elsewhere.map((c) => c.id)).not.toContain(id);

    const saved = await call("put", `/contract-clauses/${id}`, MANAGER)
      .send({ title: clause.title, body: "Two years from handover." })
      .expect(200);
    expect(saved.body.body).toBe("Two years from handover.");
    await call("put", `/contract-clauses/${id}`, UAE_ADMIN, "test-interiors").send(clause).expect(404);
    await call("delete", `/contract-clauses/${id}`, EXEC).expect(403);
    await call("delete", `/contract-clauses/${id}`, MANAGER).expect(200);
    await call("delete", `/contract-clauses/${id}`, MANAGER).expect(404);
  });
});

describe("a contract's wording", () => {
  let contractId = "";

  it("reads with its merge fields filled in from the contract", async () => {
    const quoteId = await acceptedQuote();
    const made = await call("post", `/quotes/${quoteId}/contract`, EXEC).send({}).expect(201);
    contractId = made.body.id as string;
    expect(made.body.document).toEqual(STARTER_CONTRACT_TEMPLATE);
    expect(made.body.mergedAt).toBeNull();
    expect(made.body.documentIssues).toEqual({ unknown: [], empty: [] });
    const fields = Object.fromEntries(
      (made.body.mergeFields as { name: string; value: string | null }[]).map((f) => [f.name, f.value]),
    );
    expect(fields).toMatchObject({
      "workspace.name": "Blacker Interiors",
      "client.name": "Wording Sangeetha",
      "project.name": "Wording 216/4",
      "property.address": null,
      "contract.number": made.body.number,
      "contract.total": "₹1,180",
      "contract.total_words": "One thousand one hundred and eighty rupees only",
    });
    expect(fields["contract.date"]).toMatch(/^\d{1,2} \w+ \d{4}$/);
    expect(fields["quote.number"]).toMatch(/^Q-\d{4}-\d{4}$/);
    const text = JSON.stringify(made.body.documentMerged);
    expect(text).not.toContain("{{");
    expect(text).toContain(`between Blacker Interiors (\\"the Company\\") and Wording Sangeetha`);
    expect(text).toContain(
      "The price for the works is ₹1,180 (One thousand one hundred and eighty rupees only)",
    );
  });

  it("is changed while the contract is a draft, and does not go out with fields that cannot be filled in", async () => {
    const odd = {
      sections: [
        { heading: "Parties", clauses: ["With {{clinet.name}} for the works at {{property.address}}."] },
      ],
    };
    await call("put", `/contracts/${contractId}/document`, MANAGER)
      .send({ sections: [{ heading: " ", clauses: [] }] })
      .expect(400);
    await call("put", `/contracts/${contractId}/document`, UAE_ADMIN, "test-interiors").send(odd).expect(404);
    const saved = await call("put", `/contracts/${contractId}/document`, EXEC).send(odd).expect(200);
    expect(saved.body.document).toEqual(odd);
    // What cannot be filled in is left as written, and named.
    expect(saved.body.documentMerged).toEqual(odd);
    expect(saved.body.documentIssues).toEqual({ unknown: ["clinet.name"], empty: ["property.address"] });
    const refused = await call("post", `/contracts/${contractId}/send`, MANAGER).expect(409);
    expect(refused.body.error.code).toBe("document_fields_unfilled");
    expect(refused.body.error.message).toContain("clinet.name, property.address");
    const unsigned = await call("post", `/contracts/${contractId}/sign`, MANAGER)
      .send({ signedByName: "Sangeetha R" })
      .expect(409);
    expect(unsigned.body.error.code).toBe("document_fields_unfilled");
    // Cancelling is not held up by the wording; here the wording is put right instead.
    const right = { sections: [{ heading: "Parties", clauses: ["With {{client.name}}, the Client."] }] };
    await call("put", `/contracts/${contractId}/document`, EXEC).send(right).expect(200);

    const sent = await call("post", `/contracts/${contractId}/send`, MANAGER).expect(200);
    const filled = { sections: [{ heading: "Parties", clauses: ["With Wording Sangeetha, the Client."] }] };
    expect(sent.body).toMatchObject({ status: "sent", document: filled, documentMerged: filled });
    expect(sent.body.mergedAt).not.toBeNull();
    const late = await call("put", `/contracts/${contractId}/document`, EXEC).send(right).expect(409);
    expect(late.body.error.code).toBe("contract_wrong_state");

    // The client's name changes later: the contract that went out still says what it said.
    const signed = await call("post", `/contracts/${contractId}/sign`, MANAGER)
      .send({ signedByName: "Sangeetha R" })
      .expect(200);
    expect(signed.body).toMatchObject({ status: "signed", document: filled, mergedAt: sent.body.mergedAt });
  });
});
