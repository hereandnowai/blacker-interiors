import { createMemoryStore } from "@designos/integrations-storage";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { STORAGE } from "../src/tokens.js";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const SITE = "site-supervisor@blacker.example";
const PM = "site-pm@blacker.example";
const DESIGNER = "site-designer@blacker.example";
const EXEC = "site-exec@blacker.example";
const MANAGER = "site-manager@blacker.example";
const UAE_ADMIN = "admin@test-interiors.example";
const RUN = String(Date.now()).slice(-6);
const store = createMemoryStore();
let projectId = "";
let otherProjectId = "";
const PHOTO = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
/** The first bytes say what a file is: a PNG, and a PDF. */
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(RUN)]);
const pdf = Buffer.from(`%PDF-1.7 ${RUN}`);

const call = (
  method: "get" | "post" | "put" | "patch" | "delete",
  path: string,
  email: string,
  tenant = "blacker",
) => h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
/** A day counted from today in India, where the workspace is. */
const day = (offset: number): string => {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};
const site = (path = "", project = projectId): string => `/projects/${project}/site-days${path}`;
const upload = (date: string, id: string, body: Buffer, type: string, email = SITE) =>
  call("post", site(`/${date}/photos/${id}`), email)
    .set("Content-Type", type)
    .set("X-File-Name", encodeURIComponent("Wardrobe carcass.png"))
    .send(body);

beforeAll(async () => {
  h = await startApp({ configure: (b) => b.overrideProvider(STORAGE).useValue(store) });
  await h.addUser(SITE, "Siva Site", "blacker", "site_supervisor");
  await h.addUser(PM, "Prem Manager", "blacker", "project_manager");
  await h.addUser(DESIGNER, "Deepa Designer", "blacker", "designer");
  await h.addUser(EXEC, "Asha Exec", "blacker", "sales_executive");
  await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
  const client = await call("post", "/clients", MANAGER)
    .send({ kind: "individual", name: `Site client ${RUN}` })
    .expect(201);
  const project = async (name: string): Promise<string> =>
    (
      await call("post", "/projects", MANAGER)
        .send({ name: `${name} ${RUN}`, clientId: client.body.id })
        .expect(201)
    ).body.id as string;
  projectId = await project("Site 216/4");
  otherProjectId = await project("Site other");
  for (const email of [SITE, DESIGNER])
    await call("post", `/projects/${projectId}/members`, MANAGER)
      .send({ userId: h.userId(email) })
      .expect(200);
});

afterAll(async () => {
  await h.close();
});

describe("the daily site log", () => {
  it("is written per project and day by whoever is on site; writing it again changes it", async () => {
    const empty = await call("get", site(`/${day(-1)}`), SITE).expect(200);
    expect(empty.body).toMatchObject({
      project: { id: projectId },
      date: day(-1),
      today: day(0),
      currency: "INR",
      log: null,
      attendance: [],
      actions: ["write"],
    });
    const body = { workDone: "Wardrobe carcass fixed in bedroom 1", problems: " ", planNext: "Shutters" };
    await call("put", site(`/${day(-1)}/log`), DESIGNER)
      .send(body)
      .expect(403);
    const written = await call("put", site(`/${day(-1)}/log`), SITE)
      .send(body)
      .expect(200);
    expect(written.body.log).toMatchObject({
      workDone: "Wardrobe carcass fixed in bedroom 1",
      problems: null,
      planNext: "Shutters",
      writtenBy: "Siva Site",
      photos: [],
    });
    // The later one wins; the audit log keeps both.
    const again = await call("put", site(`/${day(-1)}/log`), PM)
      .send({ workDone: "Wardrobe carcass fixed; one side panel damaged", problems: "Panel to be replaced" })
      .expect(200);
    expect(again.body.log).toMatchObject({
      workDone: "Wardrobe carcass fixed; one side panel damaged",
      problems: "Panel to be replaced",
      planNext: null,
      writtenBy: "Prem Manager",
    });
    const kept = await h.pool.query(
      "SELECT count(*)::int AS n FROM app.site_logs WHERE project_id = $1 AND log_date = $2",
      [projectId, day(-1)],
    );
    expect(kept.rows[0].n).toBe(1);
    const audit = await h.pool.query(
      "SELECT after->'log'->>'workDone' AS said FROM app.audit_events WHERE entity_type = 'site_log' AND entity_id = $1 ORDER BY created_at",
      [projectId],
    );
    expect(audit.rows.map((r: { said: string }) => r.said)).toEqual([
      "Wardrobe carcass fixed in bedroom 1",
      "Wardrobe carcass fixed; one side panel damaged",
    ]);
  });

  it("refuses a day to come, and what is not a log", async () => {
    expect(
      (
        await call("put", site(`/${day(1)}/log`), SITE)
          .send({ workDone: "Tomorrow's work" })
          .expect(409)
      ).body.error.code,
    ).toBe("day_in_future");
    await call("put", site(`/${day(0)}/log`), SITE)
      .send({ workDone: " " })
      .expect(400);
    await call("put", site(`/${day(0)}/log`), SITE)
      .send({ workDone: "x".repeat(4001) })
      .expect(400);
    await call("put", site(`/${day(0)}/log`), SITE)
      .send({ workDone: "Work", weather: "rain" })
      .expect(400);
    await call("put", site("/yesterday/log"), SITE).send({ workDone: "Work" }).expect(400);
    await call("get", site("/2026-02-30"), SITE).expect(400);
    // A day to come can be looked at, and offers nothing to write.
    expect((await call("get", site(`/${day(1)}`), SITE).expect(200)).body.actions).toEqual([]);
  });

  it("is read by those on the project, and by nobody else", async () => {
    const seen = await call("get", site(`/${day(-1)}`), DESIGNER).expect(200);
    expect(seen.body.actions).toEqual([]);
    expect(seen.body.log.workDone).toContain("Wardrobe carcass");
    // Someone who is not on the project does not find it.
    await call("get", site(`/${day(-1)}`), EXEC).expect(404);
    await call("get", site(), EXEC).expect(404);
    // The site supervisor is not on the other project.
    await call("get", site(`/${day(-1)}`, otherProjectId), SITE).expect(404);
    await call("put", site(`/${day(-1)}/log`, otherProjectId), SITE)
      .send({ workDone: "Work" })
      .expect(404);
    await call("get", site(`/${day(-1)}`), UAE_ADMIN, "test-interiors").expect(404);
  });

  it("carries photos: each under an id the sender chooses, so that sending one twice adds it once", async () => {
    await upload(day(-1), PHOTO, png, "image/png", DESIGNER).expect(403);
    const added = await upload(day(-1), PHOTO, png, "image/png").expect(200);
    expect(added.body.log.photos).toMatchObject([
      { id: PHOTO, fileName: "Wardrobe carcass.png", contentType: "image/png", bytes: png.length },
    ]);
    // The phone did not hear the answer and sends it again.
    const twice = await upload(day(-1), PHOTO, png, "image/png").expect(200);
    expect(twice.body.log.photos).toHaveLength(1);
    expect(store.keys()).toHaveLength(1);
    // A photo is an image, whatever the request says; and it belongs to a day that has a log.
    expect(
      (await upload(day(-1), "1a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d", pdf, "application/pdf").expect(400)).body
        .error.code,
    ).toBe("file_kind");
    expect(
      (await upload(day(-3), "2a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d", png, "image/png").expect(409)).body.error
        .code,
    ).toBe("no_log");
    await call("post", site(`/${day(-1)}/photos/${PHOTO}`), SITE).expect(400);

    const file = await call("get", site(`/${day(-1)}/photos/${PHOTO}/file`), DESIGNER)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          done(null, Buffer.concat(chunks));
        });
      })
      .expect(200);
    expect(file.headers["content-type"]).toBe("image/png");
    expect(file.headers["content-disposition"]).toContain("inline");
    expect(Buffer.compare(file.body as Buffer, png)).toBe(0);
    await call("get", site(`/${day(-1)}/photos/${PHOTO}/file`), EXEC).expect(404);

    expect(
      (await call("get", site(), SITE).expect(200)).body.days.find(
        (d: { date: string }) => d.date === day(-1),
      ),
    ).toMatchObject({ log: { photos: 1 }, attendance: null });
    await call("delete", site(`/${day(-1)}/photos/${PHOTO}`), DESIGNER).expect(403);
    const removed = await call("delete", site(`/${day(-1)}/photos/${PHOTO}`), SITE).expect(200);
    expect(removed.body.log.photos).toEqual([]);
    expect(store.keys()).toHaveLength(0);
    await call("delete", site(`/${day(-1)}/photos/${PHOTO}`), SITE).expect(404);
    await call("get", site(`/${day(-1)}/photos/${PHOTO}/file`), SITE).expect(404);
  });
});

describe("attendance", () => {
  const sheet = {
    workers: [
      { name: "Murugan", trade: "Carpenter", status: "present", dailyRate: "850" },
      { name: "Selvi", trade: "Helper", status: "half_day", dailyRate: "450.50" },
      { name: "Ravi", status: "absent", note: "Fever" },
    ],
  };

  it("is one sheet per project and day, replaced as a whole", async () => {
    await call("put", site(`/${day(-1)}/attendance`), DESIGNER)
      .send(sheet)
      .expect(403);
    const written = await call("put", site(`/${day(-1)}/attendance`), SITE)
      .send(sheet)
      .expect(200);
    expect(written.body.attendance).toEqual([
      { name: "Murugan", trade: "Carpenter", status: "present", dailyRate: "850.00", note: null },
      { name: "Selvi", trade: "Helper", status: "half_day", dailyRate: "450.50", note: null },
      { name: "Ravi", trade: null, status: "absent", dailyRate: null, note: "Fever" },
    ]);
    // Sending the same sheet again changes nothing; a shorter one replaces it.
    await call("put", site(`/${day(-1)}/attendance`), SITE)
      .send(sheet)
      .expect(200);
    const shorter = await call("put", site(`/${day(-1)}/attendance`), PM)
      .send({ workers: sheet.workers.slice(0, 2) })
      .expect(200);
    expect(shorter.body.attendance).toHaveLength(2);
    const rows = await h.pool.query(
      "SELECT count(*)::int AS n, sum(daily_rate_minor)::int AS noted FROM app.site_attendance WHERE project_id = $1 AND work_date = $2",
      [projectId, day(-1)],
    );
    expect(rows.rows[0]).toEqual({ n: 2, noted: 130050 });
  });

  it("refuses a worker listed twice, a rate that is no amount, and a day to come", async () => {
    const bad = async (workers: unknown[], status = 400): Promise<void> => {
      await call("put", site(`/${day(0)}/attendance`), SITE)
        .send({ workers })
        .expect(status);
    };
    await bad([sheet.workers[0], { ...sheet.workers[0], name: "murugan" }]);
    await bad([{ name: "Murugan", status: "late" }]);
    await bad([{ name: " ", status: "present" }]);
    await bad([{ name: "Murugan", status: "present", dailyRate: "a lot" }]);
    await bad([{ name: "Murugan", status: "present", dailyRate: "-5" }]);
    expect(
      (
        await call("put", site(`/${day(1)}/attendance`), SITE)
          .send(sheet)
          .expect(409)
      ).body.error.code,
    ).toBe("day_in_future");
  });

  it("shows the rates only to those who write the sheet, and offers yesterday's workers for today", async () => {
    const read = await call("get", site(`/${day(-1)}`), DESIGNER).expect(200);
    expect(read.body.attendance).toMatchObject([
      { name: "Murugan", dailyRate: null },
      { name: "Selvi", dailyRate: null },
    ]);
    expect(read.body.known).toEqual([]);
    const today = await call("get", site(`/${day(0)}`), SITE).expect(200);
    expect(today.body.known).toEqual([
      { name: "Murugan", trade: "Carpenter", dailyRate: "850.00" },
      { name: "Selvi", trade: "Helper", dailyRate: "450.50" },
    ]);
    // Once someone is on today's sheet, they are not offered again.
    const marked = await call("put", site(`/${day(0)}/attendance`), SITE)
      .send({ workers: [{ name: "Murugan", trade: "Carpenter", status: "present" }] })
      .expect(200);
    expect(marked.body.known).toEqual([{ name: "Selvi", trade: "Helper", dailyRate: "450.50" }]);
    const days = await call("get", site(), DESIGNER).expect(200);
    expect(days.body.today).toBe(day(0));
    expect(days.body.days).toMatchObject([
      { date: day(0), log: null, attendance: { present: 1, halfDay: 0, absent: 0 } },
      { date: day(-1), log: { photos: 0 }, attendance: { present: 1, halfDay: 1, absent: 0 } },
    ]);
    // An empty sheet takes the day's attendance away.
    const none = await call("put", site(`/${day(0)}/attendance`), SITE)
      .send({ workers: [] })
      .expect(200);
    expect(none.body.attendance).toEqual([]);
  });
});

describe("the pack for a phone on site", () => {
  it("holds today's work of the projects the caller is on, in one answer", async () => {
    await call("put", site(`/${day(0)}/log`), SITE)
      .send({ workDone: "Shutters fixed" })
      .expect(200);
    const mine = await call("get", "/site-pack", SITE).expect(200);
    expect(mine.body).toMatchObject({ today: day(0), currency: "INR", canWrite: true, canProgress: true });
    expect(mine.body.projects).toMatchObject([
      {
        id: projectId,
        log: { workDone: "Shutters fixed", problems: null, planNext: null },
        photos: 0,
        attendance: [],
        // Yesterday's workers, offered for today's sheet.
        known: [
          { name: "Murugan", trade: "Carpenter", dailyRate: "850.00" },
          { name: "Selvi", trade: "Helper", dailyRate: "450.50" },
        ],
        snags: [],
        tasks: [],
        inspections: [],
      },
    ]);
    // Someone who only reads gets no rates and nobody to offer.
    const read = await call("get", "/site-pack", DESIGNER).expect(200);
    expect(read.body).toMatchObject({
      canWrite: false,
      canProgress: false,
      projects: [{ id: projectId, known: [] }],
    });
  });

  it("holds the tasks that are under way or about to start, until they are finished", async () => {
    // The first task starts on the first working day from today; the second waits for it, weeks away.
    const first = await call("post", `/projects/${projectId}/schedule/tasks`, PM)
      .send({ name: "Installation", durationDays: 30 })
      .expect(200);
    const firstId = (first.body.tasks as { id: string; name: string }[]).find(
      (t) => t.name === "Installation",
    )?.id;
    await call("post", `/projects/${projectId}/schedule/tasks`, PM)
      .send({ name: "Handover", durationDays: 0, dependsOn: [{ taskId: firstId, gapDays: 0 }] })
      .expect(200);
    const tasksOf = async (email: string): Promise<Record<string, unknown>[]> =>
      (
        (await call("get", "/site-pack", email).expect(200)).body.projects as {
          id: string;
          tasks: Record<string, unknown>[];
        }[]
      ).find((p) => p.id === projectId)?.tasks ?? [];
    expect(await tasksOf(SITE)).toMatchObject([
      { id: firstId, name: "Installation", actualStart: null, actualEnd: null },
    ]);
    // Whoever reads the schedule sees them too, without being able to move them.
    expect(await tasksOf(DESIGNER)).toHaveLength(1);
    await call("put", `/schedule-tasks/${firstId ?? ""}/progress`, SITE)
      .send({ actualStart: day(0), actualEnd: null })
      .expect(200);
    expect(await tasksOf(SITE)).toMatchObject([{ id: firstId, actualStart: day(0), actualEnd: null }]);
    // Sent again, as a phone does when it is not sure it arrived: nothing changes.
    await call("put", `/schedule-tasks/${firstId ?? ""}/progress`, SITE)
      .send({ actualStart: day(0), actualEnd: null })
      .expect(200);
    expect(await tasksOf(SITE)).toHaveLength(1);
    // Finished: it leaves the pack, and the milestone that waited for it is up next.
    await call("put", `/schedule-tasks/${firstId ?? ""}/progress`, SITE)
      .send({ actualStart: day(0), actualEnd: day(0) })
      .expect(200);
    expect(await tasksOf(SITE)).toMatchObject([{ name: "Handover", actualStart: null }]);
  });

  it("adds a project that is asked for only for someone who can see it", async () => {
    // The project manager sees every project but is on no team here.
    expect((await call("get", "/site-pack", PM).expect(200)).body.projects).toEqual([]);
    const asked = await call("get", `/site-pack?project=${otherProjectId}`, PM).expect(200);
    expect(asked.body.projects).toMatchObject([{ id: otherProjectId, log: null }]);
    // The site supervisor is not on the other project: asking for it adds nothing.
    const refused = await call("get", `/site-pack?project=${otherProjectId}`, SITE).expect(200);
    expect((refused.body.projects as { id: string }[]).map((p) => p.id)).toEqual([projectId]);
    await call("get", "/site-pack?project=x", SITE).expect(400);
    const theirs = await call("get", `/site-pack?project=${projectId}`, UAE_ADMIN, "test-interiors").expect(
      200,
    );
    expect((theirs.body.projects as { id: string }[]).some((p) => p.id === projectId)).toBe(false);
  });
});
