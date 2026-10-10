import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const PM = "sch-pm@blacker.example";
const MANAGER = "sch-manager@blacker.example";
const ACCOUNTS = "sch-accounts@blacker.example";
const SITE = "sch-site@blacker.example";
const EXEC = "sch-exec@blacker.example";
const UAE_ADMIN = "admin@test-interiors.example";
const RUN = String(Date.now()).slice(-6);
const CLIENT = `Schedule client ${RUN}`;
let projectId = "";
let otherProjectId = "";
let thirdProjectId = "";
let contractId = "";
const ids: Record<string, string> = {};

const call = (
  method: "get" | "post" | "put" | "patch" | "delete",
  path: string,
  email: string,
  tenant = "blacker",
) => h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
interface Task {
  id: string;
  name: string;
  start: string;
  end: string;
  baselineEnd: string | null;
  slipDays: number | null;
  state: string;
  late: boolean;
  milestone: boolean;
  dependsOn: { taskId: string; name: string; gapDays: number }[];
}
/** Each task's first and last day, by its name. */
const dates = (body: { tasks: Task[] }): Record<string, [string, string]> =>
  Object.fromEntries(body.tasks.map((t) => [t.name, [t.start, t.end]]));
const add = (project: string, task: Record<string, unknown>, email = PM) =>
  call("post", `/projects/${project}/schedule/tasks`, email).send(task);
const progress = (task: string, actualStart: string | null, actualEnd: string | null, email = SITE) =>
  call("put", `/schedule-tasks/${ids[task] ?? ""}/progress`, email).send({ actualStart, actualEnd });

beforeAll(async () => {
  h = await startApp();
  await h.addUser(PM, "Prem Manager", "blacker", "project_manager");
  await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
  await h.addUser(ACCOUNTS, "Anil Accounts", "blacker", "accounts");
  await h.addUser(SITE, "Siva Site", "blacker", "site_supervisor");
  await h.addUser(EXEC, "Asha Exec", "blacker", "sales_executive");
  const client = await call("post", "/clients", MANAGER)
    .send({ kind: "individual", name: CLIENT })
    .expect(201);
  const project = async (name: string): Promise<string> =>
    (
      await call("post", "/projects", MANAGER)
        .send({ name: `${name} ${RUN}`, clientId: client.body.id })
        .expect(201)
    ).body.id as string;
  projectId = await project("Schedule 216/4");
  otherProjectId = await project("Schedule other");
  thirdProjectId = await project("Schedule third");
  await call("post", `/projects/${projectId}/members`, MANAGER)
    .send({ userId: h.userId(SITE) })
    .expect(200);
  // A signed contract whose last payment falls due on handover.
  const quote = await call("post", `/projects/${projectId}/quotes`, MANAGER).send({}).expect(201);
  const quoteId = quote.body.id as string;
  await call("put", `/quotes/${quoteId}`, MANAGER)
    .send({
      title: "Bedroom works",
      issueDate: "2026-09-01",
      validUntil: "2027-03-31",
      rounding: "none",
      schedule: [
        { label: "Advance", percent: "50" },
        { label: "On dispatch", percent: "40" },
        { label: "On handover", percent: "10" },
      ],
      sections: [
        { title: "Bedroom", lines: [{ description: "Wardrobe", kind: "lump_sum", amount: "100000" }] },
      ],
    })
    .expect(200);
  await call("post", `/quotes/${quoteId}/issue`, MANAGER).send({ version: 1 }).expect(200);
  await call("post", `/quotes/${quoteId}/accept`, MANAGER).send({ version: 1 }).expect(200);
  contractId = (await call("post", `/quotes/${quoteId}/contract`, MANAGER).send({}).expect(201)).body
    .id as string;
  await call("post", `/contracts/${contractId}/sign`, MANAGER)
    .send({ signedByName: "Sangeetha R" })
    .expect(200);
});

afterAll(async () => {
  await h.close();
});

describe("a project's schedule", () => {
  it("starts empty, and is planned by whoever runs the project", async () => {
    const empty = await call("get", `/projects/${projectId}/schedule`, PM).expect(200);
    expect(empty.body).toMatchObject({
      project: { id: projectId },
      startOn: null,
      baselinedAt: null,
      end: null,
      tasks: [],
      // Monday to Saturday, unless the workspace says otherwise.
      workingDays: [1, 2, 3, 4, 5, 6],
      actions: ["plan"],
    });
    // Monday the 7th of September 2026.
    await call("put", `/projects/${projectId}/schedule`, SITE).send({ startOn: "2026-09-07" }).expect(403);
    await call("put", `/projects/${projectId}/schedule`, PM).send({ startOn: "soon" }).expect(400);
    await call("put", `/projects/${projectId}/schedule`, PM).send({ startOn: "2026-09-07" }).expect(200);
    await add(projectId, { name: "Measure", durationDays: 3 }, SITE).expect(403);
    const measure = await add(projectId, { name: "Measure", durationDays: 3 }).expect(200);
    ids.measure = (measure.body.tasks as Task[])[0]?.id ?? "";
    const design = await add(projectId, {
      name: "Design",
      durationDays: 6,
      dependsOn: [{ taskId: ids.measure }],
    }).expect(200);
    ids.design = (design.body.tasks as Task[])[1]?.id ?? "";
    // The factory starts one more working day after the design is signed off.
    const factory = await add(projectId, {
      name: "Factory",
      durationDays: 5,
      dependsOn: [{ taskId: ids.design, gapDays: 1 }],
    }).expect(200);
    ids.factory = (factory.body.tasks as Task[])[2]?.id ?? "";
    const handover = await add(projectId, {
      name: "Handover",
      durationDays: 0,
      dependsOn: [{ taskId: ids.factory }],
      contractId,
      paymentLine: 2,
    }).expect(200);
    ids.handover = (handover.body.tasks as Task[])[3]?.id ?? "";
    expect(dates(handover.body)).toEqual({
      Measure: ["2026-09-07", "2026-09-09"],
      // Thursday to the next Wednesday: Sunday is not worked.
      Design: ["2026-09-10", "2026-09-16"],
      Factory: ["2026-09-18", "2026-09-23"],
      Handover: ["2026-09-23", "2026-09-23"],
    });
    expect(handover.body).toMatchObject({
      startOn: "2026-09-07",
      end: "2026-09-23",
      baselineEnd: null,
      slipDays: null,
      actions: ["plan", "progress", "baseline", "template"],
    });
    expect((handover.body.tasks as Task[])[3]).toMatchObject({
      milestone: true,
      state: "not_started",
      // Its day has long passed and it is not finished.
      late: true,
      dependsOn: [{ taskId: ids.factory, name: "Factory", gapDays: 0 }],
      payment: { contractId, line: 2, label: "On handover" },
    });
  });

  it("refuses tasks that do not add up, and tasks that would wait in a circle", async () => {
    const bad = async (task: Record<string, unknown>, code?: string, status = 400): Promise<void> => {
      const res = await add(projectId, task).expect(status);
      if (code) expect(res.body.error.code).toBe(code);
    };
    await bad({ name: " ", durationDays: 1 });
    await bad({ name: "Paint", durationDays: -1 });
    await bad({ name: "Paint", durationDays: 1.5 });
    await bad({ name: "Paint", durationDays: 1, notBefore: "soon" });
    await bad({
      name: "Paint",
      durationDays: 1,
      dependsOn: [{ taskId: ids.design }, { taskId: ids.design }],
    });
    await bad({ name: "Paint", durationDays: 1, dependsOn: [{ taskId: ids.design, gapDays: -1 }] });
    await bad({ name: "Paint", durationDays: 1, contractId });
    await bad({ name: "Paint", durationDays: 1, contractId, paymentLine: 3 }, "no_such_payment_line");
    await bad(
      { name: "Paint", durationDays: 1, dependsOn: [{ taskId: "018f4e6a-0000-7000-8000-000000000001" }] },
      "no_such_task",
    );
    // Measure cannot wait for the handover, which waits for it; nor for itself.
    const task = (dependsOn: string) => ({
      name: "Measure",
      durationDays: 3,
      dependsOn: [{ taskId: dependsOn }],
    });
    const circle = await call("put", `/schedule-tasks/${ids.measure ?? ""}`, PM)
      .send(task(ids.handover ?? ""))
      .expect(409);
    expect(circle.body.error.code).toBe("schedule_cycle");
    expect(
      (
        await call("put", `/schedule-tasks/${ids.measure ?? ""}`, PM)
          .send(task(ids.measure ?? ""))
          .expect(400)
      ).body.error.code,
    ).toBe("no_such_task");
    // Nothing of the refused change was kept.
    const after = await call("get", `/projects/${projectId}/schedule`, PM).expect(200);
    expect((after.body.tasks as Task[])[0]?.dependsOn).toEqual([]);
    expect(after.body.end).toBe("2026-09-23");
  });

  it("is read by everyone on the project, and by nobody else", async () => {
    await call("get", `/projects/${projectId}/schedule`, SITE).expect(200);
    const seen = await call("get", `/projects/${projectId}/schedule`, ACCOUNTS).expect(200);
    // Accounts follow the plan; they neither write it nor record what happened.
    expect(seen.body.actions).toEqual([]);
    await call("get", `/projects/${projectId}/schedule`, EXEC).expect(404);
    await call("get", `/projects/${projectId}/schedule`, UAE_ADMIN, "test-interiors").expect(404);
    await call("put", `/schedule-tasks/${ids.design ?? ""}`, UAE_ADMIN, "test-interiors")
      .send({ name: "Theirs", durationDays: 1 })
      .expect(404);
    await call("delete", `/schedule-tasks/${ids.design ?? ""}`, SITE).expect(403);
  });

  it("keeps the plan as it was agreed, and shows what really happened against it", async () => {
    await call("post", `/projects/${projectId}/schedule/baseline`, SITE).expect(403);
    const agreed = await call("post", `/projects/${projectId}/schedule/baseline`, PM).expect(200);
    expect(agreed.body).toMatchObject({
      baselineEnd: "2026-09-23",
      slipDays: 0,
      actions: ["plan", "progress", "template"],
    });
    expect(agreed.body.baselinedAt).not.toBeNull();
    expect(
      (await call("post", `/projects/${projectId}/schedule/baseline`, PM).expect(409)).body.error.code,
    ).toBe("baseline_agreed");

    // The site supervisor records what happened. Measuring went to plan.
    await progress("measure", "2026-09-07", "2026-09-09", ACCOUNTS).expect(403);
    const measured = await progress("measure", "2026-09-07", "2026-09-09").expect(200);
    expect((measured.body.tasks as Task[])[0]).toMatchObject({ state: "done", late: false, slipDays: 0 });
    expect(measured.body.actions).toEqual(["progress"]);
    expect(measured.body.end).toBe("2026-09-23");
    // The design started two days late, on Saturday the 12th: it and all that waits for it move.
    const slipped = await progress("design", "2026-09-12", null).expect(200);
    expect(dates(slipped.body)).toEqual({
      Measure: ["2026-09-07", "2026-09-09"],
      Design: ["2026-09-12", "2026-09-18"],
      Factory: ["2026-09-21", "2026-09-25"],
      Handover: ["2026-09-25", "2026-09-25"],
    });
    expect(slipped.body).toMatchObject({ end: "2026-09-25", baselineEnd: "2026-09-23", slipDays: 2 });
    expect((slipped.body.tasks as Task[]).map((t) => [t.state, t.baselineEnd, t.slipDays])).toEqual([
      ["done", "2026-09-09", 0],
      ["in_progress", "2026-09-16", 2],
      ["not_started", "2026-09-23", 2],
      ["not_started", "2026-09-23", 2],
    ]);
    // Finished a day early after all: what follows comes forward again, and the baseline stays.
    const caught = await progress("design", "2026-09-12", "2026-09-17").expect(200);
    expect(dates(caught.body).Factory).toEqual(["2026-09-19", "2026-09-24"]);
    expect(caught.body).toMatchObject({ end: "2026-09-24", baselineEnd: "2026-09-23", slipDays: 1 });

    // What has not happened yet cannot be recorded, and a task finishes after it starts.
    expect((await progress("factory", "2999-01-01", null).expect(409)).body.error.code).toBe(
      "progress_in_future",
    );
    await progress("factory", "2026-09-24", "2026-09-19").expect(400);
    await progress("factory", null, "2026-09-24").expect(400);
    // A mistake is taken back: the task is as if it had not started.
    const undone = await progress("design", null, null).expect(200);
    expect(dates(undone.body).Design).toEqual(["2026-09-10", "2026-09-16"]);
    await progress("design", "2026-09-12", "2026-09-17").expect(200);
  });

  it("tells those who bill when a task that names a payment is finished, once", async () => {
    await progress("factory", "2026-09-19", "2026-09-24").expect(200);
    const told = async (): Promise<string[]> =>
      (
        await h.pool.query(
          "SELECT user_id FROM app.notifications WHERE kind = 'milestone_payment_due' AND detail->>'taskId' = $1",
          [ids.handover],
        )
      ).rows.map((r: { user_id: string }) => r.user_id);
    expect(await told()).toEqual([]);
    const done = await progress("handover", "2026-09-24", "2026-09-24").expect(200);
    expect((done.body.tasks as Task[]).every((t) => t.state === "done" && !t.late)).toBe(true);
    const users = await told();
    expect(users).toContain(h.userId(ACCOUNTS));
    expect(users).toContain(h.userId(MANAGER));
    expect(users).not.toContain(h.userId(SITE));
    expect(users).not.toContain(h.userId(PM));
    const inbox = await call("get", "/notifications?show=unread", ACCOUNTS).expect(200);
    expect(
      (inbox.body.items as Record<string, unknown>[]).find((n) => n.kind === "milestone_payment_due"),
    ).toMatchObject({ subject: `Handover: ${CLIENT}`, note: "On handover", contractId, projectId });
    // Saving the same days again tells nobody twice.
    await progress("handover", "2026-09-24", "2026-09-24").expect(200);
    expect(await told()).toHaveLength(users.length);
  });

  it("is saved as a template, and another project starts from it or from the starter", async () => {
    await call("post", `/projects/${projectId}/schedule/template`, SITE)
      .send({ name: "Bedroom" })
      .expect(403);
    await call("post", `/projects/${otherProjectId}/schedule/template`, PM)
      .send({ name: "Empty" })
      .expect(409);
    const name = `Bedroom job ${RUN}`;
    const saved = await call("post", `/projects/${projectId}/schedule/template`, PM)
      .send({ name })
      .expect(201);
    const templateId = saved.body.id as string;
    expect(
      (await call("post", `/projects/${projectId}/schedule/template`, PM).send({ name }).expect(409)).body
        .error.code,
    ).toBe("template_name_taken");
    const listed = await call("get", "/schedule-templates", SITE).expect(200);
    expect(listed.body.items).toContainEqual({ id: templateId, name, tasks: 4 });
    expect(listed.body.items).toContainEqual({ id: "starter", name: null, tasks: 9 });

    // The same tasks and what they wait for, planned from the other project's own first day; nothing of what
    // really happened, and no payment line, comes along.
    const from = (project: string, body: Record<string, unknown>, email = PM) =>
      call("post", `/projects/${project}/schedule/from-template`, email).send(body);
    await from(otherProjectId, { templateId, startOn: "2026-09-14" }, SITE).expect(403);
    expect(
      (
        await from(otherProjectId, {
          templateId: "018f4e6a-0000-7000-8000-000000000001",
          startOn: "2026-09-14",
        }).expect(400)
      ).body.error.code,
    ).toBe("no_such_template");
    const copied = await from(otherProjectId, { templateId, startOn: "2026-09-14" }).expect(200);
    expect(dates(copied.body)).toEqual({
      Measure: ["2026-09-14", "2026-09-16"],
      Design: ["2026-09-17", "2026-09-23"],
      Factory: ["2026-09-25", "2026-09-30"],
      Handover: ["2026-09-30", "2026-09-30"],
    });
    expect((copied.body.tasks as (Task & { payment: unknown })[]).every((t) => t.payment === null)).toBe(
      true,
    );
    expect((copied.body.tasks as Task[])[2]?.dependsOn).toMatchObject([{ name: "Design", gapDays: 1 }]);
    expect(
      (await from(otherProjectId, { templateId, startOn: "2026-09-14" }).expect(409)).body.error.code,
    ).toBe("schedule_not_empty");
    // Moving the first day moves the whole plan.
    const moved = await call("put", `/projects/${otherProjectId}/schedule`, PM)
      .send({ startOn: "2026-09-21" })
      .expect(200);
    // The 2nd of October is a holiday in this workspace, so the factory takes a day longer on the calendar.
    expect(dates(moved.body)).toEqual({
      Measure: ["2026-09-21", "2026-09-23"],
      Design: ["2026-09-24", "2026-09-30"],
      Factory: ["2026-10-03", "2026-10-08"],
      Handover: ["2026-10-08", "2026-10-08"],
    });

    // The starter: an interior fit-out from measuring to handover, in the reader's language.
    const starter = await from(thirdProjectId, {
      templateId: "starter",
      startOn: "2026-09-07",
      locale: "en",
    }).expect(200);
    const plan = dates(starter.body);
    expect(Object.keys(plan)).toHaveLength(9);
    expect(plan["Site measurement"]).toEqual(["2026-09-07", "2026-09-08"]);
    // Fifteen working days, with the Sundays and the holiday on the 2nd of October in between.
    expect(plan["Factory production"]).toEqual(["2026-09-24", "2026-10-12"]);
    expect(plan["Site work: civil, electrical, false ceiling"]).toEqual(["2026-09-16", "2026-09-24"]);
    // Installing waits for both the site work and the goods from the factory.
    expect(plan.Installation).toEqual(["2026-10-13", "2026-10-23"]);
    expect(plan.Handover).toEqual(["2026-10-28", "2026-10-28"]);

    await call("delete", `/schedule-templates/${templateId}`, SITE).expect(403);
    await call("delete", `/schedule-templates/${templateId}`, PM).expect(200);
    await call("delete", `/schedule-templates/${templateId}`, PM).expect(404);
  });

  it("closes up when a task is removed, and every change is on record", async () => {
    const before = await call("get", `/projects/${otherProjectId}/schedule`, PM).expect(200);
    const design = (before.body.tasks as Task[]).find((t) => t.name === "Design");
    const removed = await call("delete", `/schedule-tasks/${design?.id ?? ""}`, PM).expect(200);
    // The factory no longer waits for anything, and starts on the project's first day.
    expect(dates(removed.body)).toEqual({
      Measure: ["2026-09-21", "2026-09-23"],
      Factory: ["2026-09-21", "2026-09-25"],
      Handover: ["2026-09-25", "2026-09-25"],
    });
    await call("delete", `/schedule-tasks/${design?.id ?? ""}`, PM).expect(404);
    const audit = await h.pool.query(
      "SELECT count(*)::int AS n FROM app.audit_events WHERE entity_type IN ('schedule','schedule_task','schedule_template') AND created_at > now() - interval '5 minutes'",
    );
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(15);
  });
});
