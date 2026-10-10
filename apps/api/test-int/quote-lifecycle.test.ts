import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const OWNER = "life-owner@blacker.example";
const MANAGER = "life-manager@blacker.example";
const EXEC = "life-exec@blacker.example";
const DESIGNER = "life-designer@blacker.example";
const UAE_ADMIN = "admin@test-interiors.example";
let projectId = "";
let quoteId = "";

const call = (method: "get" | "post" | "put" | "delete", path: string, email: string, tenant = "blacker") =>
  h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
const step = (name: string, email: string, version: number, note?: string) =>
  call("post", `/quotes/${quoteId}/${name}`, email).send({ version, ...(note ? { note } : {}) });
/**
 * A day counted from the workspace's own today (Blacker's is in Asia/Kolkata): that is the day the API dates a
 * quote with. Counted from the UTC day, these tests failed between midnight and half past five in India, which
 * is the evening in UTC, where CI runs.
 */
const day = (offset: number): string => {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};

/** One room of 100,000.00 before discounts, so that a discount in percent is easy to read. GST of 18% comes on top. */
const content = (over: Record<string, unknown> = {}) => ({
  title: "Bedroom works",
  issueDate: day(0),
  validUntil: day(15),
  rounding: "none",
  sections: [
    {
      title: "Bedroom",
      serial: 1,
      lines: [
        { description: "Wardrobe", kind: "measured", width: "10", height: "8", unit: "sqft", rate: "1000" },
        { description: "Transport", kind: "lump_sum", amount: "20000" },
      ],
    },
  ],
  ...over,
});
const percent = (value: string) => ({ discount: { kind: "percent", value } });
/** What a person was told about quotes, newest first. */
const told = async (email: string) =>
  (
    (await call("get", "/notifications", email).expect(200)).body.items as {
      kind: string;
      subject: string;
      quoteId: string | null;
      projectId: string | null;
      decision: string | null;
      note: string | null;
    }[]
  )
    .filter((n) => n.kind.startsWith("quote_"))
    .map((n) => ({ ...n, mine: n.quoteId === quoteId }));

beforeAll(async () => {
  h = await startApp();
  await h.addUser(OWNER, "Olga Owner", "blacker", "owner_admin");
  await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
  const exec = await h.addUser(EXEC, "Asha Exec", "blacker", "sales_executive");
  const designer = await h.addUser(DESIGNER, "Dina Designer", "blacker", "designer");
  const client = await call("post", "/clients", MANAGER)
    .send({ kind: "individual", name: "Life Sangeetha" })
    .expect(201);
  const project = await call("post", "/projects", MANAGER)
    .send({ name: "Life 216/4 interiors", clientId: client.body.id })
    .expect(201);
  projectId = project.body.id as string;
  for (const userId of [exec, designer])
    await call("post", `/projects/${projectId}/members`, MANAGER).send({ userId }).expect(200);
});

afterAll(async () => {
  await h.close();
});

describe("the life of a quote", () => {
  it("is issued straight from draft only within the author's discount limit", async () => {
    const made = await call("post", `/projects/${projectId}/quotes`, EXEC).send({}).expect(201);
    quoteId = made.body.id as string;
    // Nothing to issue yet.
    expect(made.body.actions).toEqual([]);
    expect(made.body.approval).toMatchObject({ limitPercent: "5", needed: false });
    expect(made.body.versions).toMatchObject([{ versionNo: 1, status: "draft" }]);
    expect((await step("issue", EXEC, 1).expect(409)).body.error.code).toBe("quote_empty");

    const within = await call("put", `/quotes/${quoteId}`, EXEC)
      .send(content(percent("5")))
      .expect(200);
    expect(within.body.approval).toEqual({ discountPercent: "5", limitPercent: "5", needed: false });
    expect(within.body.actions).toEqual(["issue"]);
    expect((await step("submit", EXEC, 1).expect(409)).body.error.code).toBe("approval_not_needed");

    const above = await call("put", `/quotes/${quoteId}`, EXEC)
      .send(content(percent("10")))
      .expect(200);
    expect(above.body.approval).toEqual({ discountPercent: "10", limitPercent: "5", needed: true });
    expect(above.body.actions).toEqual(["submit"]);
    expect((await step("issue", EXEC, 1).expect(409)).body.error.code).toBe("approval_needed");
    // The same quote seen by people with higher limits: the manager's covers it, the owner has none.
    const asManager = await call("get", `/quotes/${quoteId}`, MANAGER).expect(200);
    expect(asManager.body.approval).toEqual({ discountPercent: "10", limitPercent: "15", needed: false });
    expect(asManager.body.actions).toEqual(["issue"]);
    const asOwner = await call("get", `/quotes/${quoteId}`, OWNER).expect(200);
    expect(asOwner.body.approval.limitPercent).toBeNull();
    // Someone who only reads quotes takes no step.
    expect((await call("get", `/quotes/${quoteId}`, DESIGNER).expect(200)).body.actions).toEqual([]);
    await step("submit", DESIGNER, 1).expect(403);
    await step("return", DESIGNER, 1).expect(409);
  });

  it("waits for approval above the limit, can be sent back, and is approved only by someone whose limit covers it", async () => {
    const waiting = await step("submit", EXEC, 1).expect(200);
    expect(waiting.body.version.status).toBe("pending_approval");
    expect(waiting.body.history).toMatchObject({ submittedBy: "Asha Exec", decidedBy: null });
    expect(waiting.body.history.submittedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(waiting.body.editable).toBe(false);
    expect(waiting.body.actions).toEqual(["return"]); // the author can take it back
    // Everyone who may approve is told, with a way to the quote; the author is not.
    for (const approver of [MANAGER, OWNER]) {
      expect(await told(approver)).toMatchObject([
        {
          kind: "quote_approval_requested",
          subject: expect.stringMatching(/^Q-\d{4}-\d{4}: Bedroom works$/),
          quoteId,
          projectId,
          decision: null,
        },
      ]);
    }
    expect(await told(EXEC)).toEqual([]);
    expect(await told(DESIGNER)).toEqual([]);
    expect(
      (
        await call("put", `/quotes/${quoteId}`, EXEC)
          .send(content(percent("4")))
          .expect(409)
      ).body.error.code,
    ).toBe("quote_not_editable");
    await step("approve", EXEC, 1).expect(403);
    expect((await call("get", `/quotes/${quoteId}`, MANAGER).expect(200)).body.actions).toEqual([
      "approve",
      "return",
    ]);

    const back = await step("return", MANAGER, 1, "Too generous for this client").expect(200);
    expect(back.body.version.status).toBe("draft");
    expect(back.body.history).toMatchObject({
      decidedBy: "Mani Manager",
      decisionNote: "Too generous for this client",
    });
    expect((await call("get", `/quotes/${quoteId}`, EXEC).expect(200)).body.editable).toBe(true);
    expect(await told(EXEC)).toMatchObject([
      { kind: "quote_decided", quoteId, decision: "returned", note: "Too generous for this client" },
    ]);

    // Twenty percent is above the manager's own limit: only the owner can approve it.
    await call("put", `/quotes/${quoteId}`, EXEC)
      .send(content(percent("20")))
      .expect(200);
    await step("submit", EXEC, 1).expect(200);
    const asManager = await call("get", `/quotes/${quoteId}`, MANAGER).expect(200);
    expect(asManager.body.approval).toEqual({ discountPercent: "20", limitPercent: "15", needed: true });
    expect(asManager.body.actions).toEqual(["return"]);
    expect((await step("approve", MANAGER, 1).expect(403)).body.error.code).toBe("discount_above_limit");
    const approved = await step("approve", OWNER, 1, "Agreed with the client").expect(200);
    expect(approved.body.version.status).toBe("approved");
    expect(approved.body.history).toMatchObject({
      submittedBy: "Asha Exec",
      decidedBy: "Olga Owner",
      decisionNote: "Agreed with the client",
    });
    expect((await told(EXEC))[0]).toMatchObject({
      kind: "quote_decided",
      decision: "approved",
      note: "Agreed with the client",
    });
    // The owner approved it: the owner is not told about their own decision, and was asked twice.
    expect((await told(OWNER)).map((n) => n.kind)).toEqual([
      "quote_approval_requested",
      "quote_approval_requested",
    ]);
    // Approved is not a draft: it goes out as approved, or back to draft and loses the approval.
    const asExec = await call("get", `/quotes/${quoteId}`, EXEC).expect(200);
    expect(asExec.body.editable).toBe(false);
    expect(asExec.body.actions).toEqual(["return", "issue"]);
  });

  it("is issued, and a step asked for on a page that is out of date is refused", async () => {
    const issued = await step("issue", EXEC, 1).expect(200);
    expect(issued.body.version).toMatchObject({ status: "issued", issueDate: day(0), validUntil: day(15) });
    expect(issued.body.history.issuedBy).toBe("Asha Exec");
    expect(issued.body.actions).toEqual(["accept", "decline", "revise"]);
    const [listed] = (await call("get", `/projects/${projectId}/quotes`, EXEC).expect(200)).body.items;
    expect(listed.latest).toMatchObject({ versionNo: 1, status: "issued", payableMinor: 9440000 });

    expect((await step("issue", EXEC, 1).expect(409)).body.error.code).toBe("quote_wrong_state");
    expect((await step("submit", EXEC, 1).expect(409)).body.error.code).toBe("quote_wrong_state");
    await step("accept", EXEC, 7).expect(404);
    await call("post", `/quotes/${quoteId}/issue`, EXEC).send({}).expect(400);
    await call("post", `/quotes/${quoteId}/accept`, UAE_ADMIN, "test-interiors")
      .send({ version: 1 })
      .expect(404);
  });

  it("gets a new version as a draft copy, which can be compared with the one before and replaces it when issued", async () => {
    const second = await call("post", `/quotes/${quoteId}/versions`, EXEC).expect(201);
    expect(second.body.version).toMatchObject({ versionNo: 2, status: "draft", issueDate: day(0) });
    expect(
      second.body.versions.map((v: { versionNo: number; status: string }) => [v.versionNo, v.status]),
    ).toEqual([
      [2, "draft"],
      [1, "issued"],
    ]);
    expect(second.body.actions).toEqual(["submit", "discard"]); // it still carries the 20%
    expect(second.body.history).toMatchObject({ submittedBy: null, decidedBy: null, issuedBy: null });
    // The newest is a draft now: no second copy. The first is still the quote in force.
    expect((await call("post", `/quotes/${quoteId}/versions`, EXEC).expect(409)).body.error.code).toBe(
      "quote_wrong_state",
    );
    const first = await call("get", `/quotes/${quoteId}?version=1`, EXEC).expect(200);
    expect(first.body.version.status).toBe("issued");
    expect(first.body.actions).toEqual(["accept", "decline"]);

    const room = second.body.version.sections[0];
    const [wardrobe, transport] = room.lines;
    expect(wardrobe.lineage).toBe(first.body.version.sections[0].lines[0].lineage);
    const changed = await call("put", `/quotes/${quoteId}`, EXEC)
      .send(
        content({
          ...percent("5"),
          sections: [
            {
              title: "Master bedroom",
              serial: 1,
              lineage: room.lineage,
              lines: [
                {
                  description: "Wardrobe with loft",
                  kind: "measured",
                  width: "10",
                  height: "9",
                  unit: "sqft",
                  rate: "1000",
                  lineage: wardrobe.lineage,
                },
                { description: "Dressing mirror", kind: "count", quantity: "1", unit: "no", rate: "8500" },
              ],
            },
          ],
        }),
      )
      .expect(200);
    expect(changed.body.version.sections[0].lines[0].lineage).toBe(wardrobe.lineage);
    expect(changed.body.actions).toEqual(["issue", "discard"]);

    const diff = (await call("get", `/quotes/${quoteId}/compare?from=1&to=2`, DESIGNER).expect(200)).body;
    expect(diff).toMatchObject({
      id: quoteId,
      currency: "INR",
      from: { versionNo: 1, status: "issued" },
      to: { versionNo: 2, status: "draft" },
      header: [{ field: "discount", before: "20%", after: "5%" }],
      schedule: false,
      terms: false,
      materials: false,
    });
    expect(diff.sections).toHaveLength(1);
    expect(diff.sections[0]).toMatchObject({
      change: "changed",
      title: { before: "Bedroom", after: "Master bedroom" },
      subtotalMinor: { before: 10000000, after: 9850000 },
    });
    expect(
      diff.sections[0].lines.map(
        (l: {
          change: string;
          description: { before: string | null; after: string | null };
          fields: string[];
        }) => [l.change, l.description.after ?? l.description.before, l.fields],
      ),
    ).toEqual([
      ["changed", "Wardrobe with loft", ["description", "height"]],
      ["added", "Dressing mirror", []],
      ["removed", "Transport", []],
    ]);
    expect(transport.description).toBe("Transport");
    expect(diff.totals.payableMinor).toEqual({ before: 9440000, after: 11041850 });
    await call("get", `/quotes/${quoteId}/compare?from=1&to=9`, EXEC).expect(404);
    await call("get", `/quotes/${quoteId}/compare?from=1`, EXEC).expect(400);
    await call("get", `/quotes/${quoteId}/compare?from=1&to=2`, UAE_ADMIN, "test-interiors").expect(404);

    const issued = await step("issue", EXEC, 2).expect(200);
    expect(issued.body.versions.map((v: { status: string }) => v.status)).toEqual(["issued", "superseded"]);
    const replaced = await call("get", `/quotes/${quoteId}?version=1`, EXEC).expect(200);
    expect(replaced.body.version.status).toBe("superseded");
    expect(replaced.body.actions).toEqual([]);
    expect(replaced.body.history.closedAt).toMatch(/^\d{4}-/);
  });

  it("lets a draft version be discarded, and ends as declined or accepted", async () => {
    await call("post", `/quotes/${quoteId}/versions`, EXEC).expect(201);
    await call("delete", `/quotes/${quoteId}/versions/2`, EXEC).expect(404); // not the newest
    await call("delete", `/quotes/${quoteId}/versions/3`, DESIGNER).expect(403);
    const back = await call("delete", `/quotes/${quoteId}/versions/3`, EXEC).expect(200);
    expect(back.body.version).toMatchObject({ versionNo: 2, status: "issued" });
    expect(back.body.versions).toHaveLength(2);
    // An issued version is not discarded, and neither is the first.
    expect((await call("delete", `/quotes/${quoteId}/versions/2`, EXEC).expect(409)).body.error.code).toBe(
      "quote_wrong_state",
    );

    const declined = await step("decline", EXEC, 2, "Went with another firm").expect(200);
    expect(declined.body.version.status).toBe("declined");
    expect(declined.body.history).toMatchObject({
      closedBy: "Asha Exec",
      closeNote: "Went with another firm",
    });
    expect(declined.body.actions).toEqual(["revise"]);
    expect((await step("accept", EXEC, 2).expect(409)).body.error.code).toBe("quote_wrong_state");

    // The client comes back: a third version, issued and accepted. After that the quote is closed.
    await call("post", `/quotes/${quoteId}/versions`, EXEC).expect(201);
    await step("issue", EXEC, 3).expect(200);
    const accepted = await step("accept", EXEC, 3).expect(200);
    expect(accepted.body.version.status).toBe("accepted");
    expect(accepted.body.actions).toEqual([]);
    expect((await call("post", `/quotes/${quoteId}/versions`, EXEC).expect(409)).body.error.code).toBe(
      "quote_wrong_state",
    );
    expect(accepted.body.versions.map((v: { status: string }) => v.status)).toEqual([
      "accepted",
      "declined",
      "superseded",
    ]);
  });

  it("is not issued once its validity has passed, and every step is in the audit log", async () => {
    const made = await call("post", `/projects/${projectId}/quotes`, EXEC).send({}).expect(201);
    const stale = made.body.id as string;
    await call("put", `/quotes/${stale}`, EXEC)
      .send(content({ issueDate: "2020-01-01", validUntil: "2020-01-16" }))
      .expect(200);
    expect(
      (await call("post", `/quotes/${stale}/issue`, EXEC).send({ version: 1 }).expect(409)).body.error.code,
    ).toBe("validity_passed");

    const audit = await h.pool.query(
      "SELECT action FROM app.audit_events WHERE entity_type='quote' AND entity_id=$1 ORDER BY created_at",
      [quoteId],
    );
    const actions = audit.rows.map((r) => (r.action as string).replace(/^(\S+) .*\/quotes\/:id/, "$1 "));
    expect(actions.filter((a) => !a.startsWith("PUT"))).toEqual([
      expect.stringContaining("POST"), // started
      "POST /submit",
      "POST /return",
      "POST /submit",
      "POST /approve",
      "POST /issue",
      "POST /versions",
      "POST /issue",
      "POST /versions",
      "DELETE /versions/:no",
      "POST /decline",
      "POST /versions",
      "POST /issue",
      "POST /accept",
    ]);

    // Removing the quote removes what people were told about it.
    expect((await told(EXEC)).filter((n) => n.mine)).toHaveLength(2);
    await call("delete", `/quotes/${quoteId}`, MANAGER).expect(200);
    expect((await told(EXEC)).filter((n) => n.mine)).toEqual([]);
    expect((await told(MANAGER)).filter((n) => n.mine)).toEqual([]);
  });
});

describe("quote settings", () => {
  const DEFAULTS = {
    numberPrefix: "Q",
    validityDays: 15,
    discountLimits: { writer: "5", approver: "15" },
    marginLimits: { line: "15", quote: "20" },
  };
  const settings = (email: string, tenant = "blacker") => call("get", "/quote-settings", email, tenant);
  const save = (email: string, body: unknown) => call("put", "/quote-settings", email).send(body as object);

  it("start from the defaults and are changed only by someone who looks after the workspace", async () => {
    expect((await settings(EXEC).expect(200)).body).toEqual(DEFAULTS);
    await save(EXEC, DEFAULTS).expect(403);
    await save(MANAGER, DEFAULTS).expect(403);
    for (const bad of [
      { ...DEFAULTS, numberPrefix: "Q-1" },
      { ...DEFAULTS, validityDays: 0 },
      { ...DEFAULTS, discountLimits: { writer: "20", approver: "15" } }, // approvers below writers
      { ...DEFAULTS, discountLimits: { writer: "5", approver: "150" } },
      { ...DEFAULTS, marginLimits: { line: "15" } },
      { ...DEFAULTS, extra: true },
    ])
      await save(OWNER, bad).expect(400);
    expect((await settings(OWNER).expect(200)).body).toEqual(DEFAULTS);
  });

  it("decide the number, the validity and the limits of quotes from then on, in this workspace only", async () => {
    const mine = {
      numberPrefix: "BI",
      validityDays: 30,
      discountLimits: { writer: "7.5", approver: "20" },
      marginLimits: { line: "10", quote: "12.5" },
    };
    try {
      expect((await save(OWNER, mine).expect(200)).body).toEqual(mine);
      expect((await settings(EXEC).expect(200)).body).toEqual(mine);
      expect((await settings(UAE_ADMIN, "test-interiors").expect(200)).body).toEqual(DEFAULTS);

      const made = await call("post", `/projects/${projectId}/quotes`, EXEC).send({}).expect(201);
      expect(made.body.number).toMatch(/^BI-\d{4}-\d{4}$/);
      expect(made.body.version).toMatchObject({ issueDate: day(0), validUntil: day(30) });
      expect(made.body.approval.limitPercent).toBe("7.5");
      const id = made.body.id as string;
      // Seven and a half percent is now within what a writer may give; the manager's limit is twenty.
      const saved = await call("put", `/quotes/${id}`, EXEC)
        .send(content(percent("7.5")))
        .expect(200);
      expect(saved.body.actions).toEqual(["issue"]);
      expect((await call("get", `/quotes/${id}`, MANAGER).expect(200)).body.approval.limitPercent).toBe("20");

      const audit = await h.pool.query(
        "SELECT action, after FROM app.audit_events WHERE entity_type='quote_settings' ORDER BY created_at DESC LIMIT 1",
      );
      expect(audit.rows[0].action).toContain("PUT");
      expect(audit.rows[0].after).toMatchObject({ numberPrefix: "BI", validityDays: 30 });
    } finally {
      // Other suites count on the defaults.
      await save(OWNER, DEFAULTS).expect(200);
    }
    expect((await settings(OWNER).expect(200)).body).toEqual(DEFAULTS);
  });
});
