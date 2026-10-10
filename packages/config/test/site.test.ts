import { describe, expect, it } from "vitest";
import {
  attendanceSchema,
  changeRequestSchema,
  createChangeOrderSchema,
  declineChangeRequestSchema,
  handoverSchema,
  inspectionAnswersSchema,
  inspectionTemplateSchema,
  raiseSiteItemSchema,
  reopenSiteItemSchema,
  siteDaySchema,
  siteItemNoteSchema,
  siteItemSchema,
  siteLogSchema,
  siteVisitOutcomeSchema,
  siteVisitSchema,
  STARTER_INSPECTION_POINTS,
  startInspectionSchema,
} from "../src/index.js";

const ok = (schema: { safeParse: (v: unknown) => { success: boolean } }, value: unknown): boolean =>
  schema.safeParse(value).success;

describe("a day's site log", () => {
  it("says what was done, and may say what stood in the way and what comes next", () => {
    expect(siteLogSchema.parse({ workDone: " Carcass fixed ", problems: " ", planNext: "Shutters" })).toEqual(
      {
        workDone: "Carcass fixed",
        problems: null,
        planNext: "Shutters",
      },
    );
    expect(siteLogSchema.parse({ workDone: "Carcass fixed" })).toEqual({ workDone: "Carcass fixed" });
    for (const bad of [
      {},
      { workDone: " " },
      { workDone: "x".repeat(4001) },
      { workDone: "Work", problems: "x".repeat(2001) },
      { workDone: "Work", weather: "rain" },
    ])
      expect(ok(siteLogSchema, bad), JSON.stringify(bad).slice(0, 80)).toBe(false);
  });

  it("is addressed by a day of the calendar", () => {
    expect(ok(siteDaySchema, "2026-10-10")).toBe(true);
    expect(ok(siteDaySchema, "2026-02-30")).toBe(false);
    expect(ok(siteDaySchema, "10/10/2026")).toBe(false);
    expect(ok(siteDaySchema, "yesterday")).toBe(false);
  });
});

describe("a day's attendance", () => {
  const worker = { name: "Murugan", status: "present" };

  it("lists each worker once, with a mark, and may note a trade, a daily rate and a remark", () => {
    expect(attendanceSchema.parse({ workers: [] })).toEqual({ workers: [] });
    expect(
      attendanceSchema.parse({
        workers: [
          { name: " Murugan ", trade: "Carpenter", status: "present", dailyRate: "850", note: " " },
          { name: "Selvi", trade: "", status: "half_day", dailyRate: "450.50" },
          { name: "Ravi", status: "absent", note: "Fever" },
        ],
      }).workers,
    ).toEqual([
      { name: "Murugan", trade: "Carpenter", status: "present", dailyRate: "850", note: null },
      { name: "Selvi", trade: null, status: "half_day", dailyRate: "450.50" },
      { name: "Ravi", status: "absent", note: "Fever" },
    ]);
    for (const bad of [
      {},
      { workers: [{ ...worker, name: " " }] },
      { workers: [{ ...worker, status: "late" }] },
      { workers: [{ name: "Murugan" }] },
      { workers: [worker, { ...worker, name: "MURUGAN" }] },
      { workers: [{ ...worker, dailyRate: "a lot" }] },
      { workers: [{ ...worker, dailyRate: "-5" }] },
      { workers: [{ ...worker, dailyRate: "850.1234" }] },
      { workers: [{ ...worker, hours: 8 }] },
      { workers: Array.from({ length: 201 }, (_, i) => ({ ...worker, name: `Worker ${String(i)}` })) },
    ])
      expect(ok(attendanceSchema, bad), JSON.stringify(bad).slice(0, 100)).toBe(false);
  });
});

describe("a snag or an issue", () => {
  const ID = "5a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

  it("is raised with what it is, and may say where, how pressing, who deals with it and by when", () => {
    expect(raiseSiteItemSchema.parse({ kind: "snag", title: " Door scratched " })).toEqual({
      kind: "snag",
      title: "Door scratched",
      priority: "normal",
    });
    expect(
      raiseSiteItemSchema.parse({
        id: ID,
        kind: "issue",
        title: "Tile not chosen",
        details: " ",
        location: "Kitchen",
        priority: "high",
        assignedTo: "Client",
        dueOn: "2026-10-20",
      }),
    ).toMatchObject({ id: ID, details: null, location: "Kitchen", priority: "high", dueOn: "2026-10-20" });
    for (const bad of [
      {},
      { kind: "snag" },
      { kind: "defect", title: "Door" },
      { kind: "snag", title: " " },
      { kind: "snag", title: "Door", priority: "urgent" },
      { kind: "snag", title: "Door", dueOn: "soon" },
      { kind: "snag", title: "Door", id: "x" },
      { kind: "snag", title: "Door", status: "closed" },
    ])
      expect(ok(raiseSiteItemSchema, bad), JSON.stringify(bad)).toBe(false);
  });

  it("is changed without its kind, and moved with a note or a reason", () => {
    expect(siteItemSchema.parse({ title: "Door" })).toEqual({ title: "Door", priority: "normal" });
    expect(ok(siteItemSchema, { title: "Door", kind: "issue" })).toBe(false);
    expect(siteItemNoteSchema.parse({})).toEqual({});
    expect(siteItemNoteSchema.parse({ note: " " })).toEqual({ note: null });
    expect(ok(siteItemNoteSchema, { note: "x".repeat(1001) })).toBe(false);
    expect(reopenSiteItemSchema.parse({ reason: " A shade off " })).toEqual({ reason: "A shade off" });
    expect(ok(reopenSiteItemSchema, {})).toBe(false);
    expect(ok(reopenSiteItemSchema, { reason: " " })).toBe(false);
  });
});

describe("an inspection", () => {
  const ID = "4a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

  it("starts from a checklist of points, the workspace's own or the starter", () => {
    expect(inspectionTemplateSchema.parse({ name: " Kitchen ", points: [" Hob is level ", "Sink"] })).toEqual(
      {
        name: "Kitchen",
        points: ["Hob is level", "Sink"],
      },
    );
    for (const bad of [
      {},
      { name: "Kitchen", points: [] },
      { name: " ", points: ["A"] },
      { name: "Kitchen", points: [" "] },
      { name: "Kitchen", points: Array.from({ length: 101 }, () => "A") },
      { name: "Kitchen", points: ["x".repeat(301)] },
    ])
      expect(ok(inspectionTemplateSchema, bad), JSON.stringify(bad).slice(0, 80)).toBe(false);
    expect(ok(startInspectionSchema, { templateId: "starter" })).toBe(true);
    expect(
      ok(startInspectionSchema, { id: ID, templateId: ID, inspectedOn: "2026-10-10", locale: "ar" }),
    ).toBe(true);
    expect(ok(startInspectionSchema, { templateId: "mine" })).toBe(false);
    expect(ok(startInspectionSchema, { templateId: "starter", inspectedOn: "today" })).toBe(false);
    expect(ok(startInspectionSchema, { templateId: "starter", locale: "fr" })).toBe(false);
    expect(new Set(STARTER_INSPECTION_POINTS).size).toBe(STARTER_INSPECTION_POINTS.length);
  });

  it("keeps a finding per point: passes, fails, does not apply, or not looked at", () => {
    expect(
      inspectionAnswersSchema.parse({
        notes: " ",
        points: [
          { id: ID, result: "fail", note: " Tilts " },
          { id: ID.replace(/^4/, "5"), result: null },
        ],
      }),
    ).toEqual({
      notes: null,
      points: [
        { id: ID, result: "fail", note: "Tilts" },
        { id: ID.replace(/^4/, "5"), result: null },
      ],
    });
    expect(inspectionAnswersSchema.parse({ points: [] })).toEqual({ points: [] });
    for (const bad of [
      {},
      { points: [{ id: ID, result: "maybe" }] },
      { points: [{ id: "x", result: "pass" }] },
      { points: [{ id: ID }] },
      {
        points: [
          { id: ID, result: "pass" },
          { id: ID, result: "fail" },
        ],
      },
    ])
      expect(ok(inspectionAnswersSchema, bad), JSON.stringify(bad)).toBe(false);
  });
});

describe("a change request", () => {
  const ID = "3a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

  it("says what is asked for and by whom; a change order may name the request it takes up", () => {
    expect(changeRequestSchema.parse({ title: " A loft " })).toEqual({ title: "A loft", askedBy: "client" });
    expect(changeRequestSchema.parse({ id: ID, title: "A loft", details: " ", askedBy: "site" })).toEqual({
      id: ID,
      title: "A loft",
      details: null,
      askedBy: "site",
    });
    for (const bad of [{}, { title: " " }, { title: "Loft", askedBy: "vendor" }, { title: "Loft", id: "x" }])
      expect(ok(changeRequestSchema, bad), JSON.stringify(bad)).toBe(false);
    expect(ok(declineChangeRequestSchema, { reason: "Too low" })).toBe(true);
    expect(ok(declineChangeRequestSchema, { reason: " " })).toBe(false);
    const order = { title: "Loft", lines: [{ description: "Loft, 6 ft", amount: "18000", effect: "add" }] };
    expect(ok(createChangeOrderSchema, order)).toBe(true);
    expect(ok(createChangeOrderSchema, { ...order, changeRequestId: ID })).toBe(true);
    expect(ok(createChangeOrderSchema, { ...order, changeRequestId: "x" })).toBe(false);
  });
});

describe("a visit to the site", () => {
  const visit = { visitOn: "2026-11-05", visitors: "Mrs. Sangeetha", purpose: "To see the kitchen" };

  it("has a day, who comes and what for, and may have a time", () => {
    expect(siteVisitSchema.parse(visit)).toEqual(visit);
    expect(siteVisitSchema.parse({ ...visit, visitTime: "16:30" }).visitTime).toBe("16:30");
    expect(siteVisitSchema.parse({ ...visit, visitTime: null }).visitTime).toBeNull();
    for (const bad of [
      {},
      { ...visit, visitOn: "soon" },
      { ...visit, visitTime: "4 pm" },
      { ...visit, visitTime: "24:00" },
      { ...visit, visitors: " " },
      { ...visit, purpose: "" },
      { ...visit, status: "done" },
    ])
      expect(ok(siteVisitSchema, bad), JSON.stringify(bad)).toBe(false);
    expect(siteVisitOutcomeSchema.parse({ outcome: " Happy " })).toEqual({ outcome: "Happy" });
    expect(ok(siteVisitOutcomeSchema, {})).toBe(false);
  });
});

describe("what is said at handover", () => {
  it("is a day, the warranty and notes, each of which may be left out", () => {
    expect(handoverSchema.parse({})).toEqual({});
    expect(
      handoverSchema.parse({ handedOverOn: "2026-11-20", warrantyNotes: " Five years ", notes: " " }),
    ).toEqual({ handedOverOn: "2026-11-20", warrantyNotes: "Five years", notes: null });
    expect(handoverSchema.parse({ handedOverOn: null }).handedOverOn).toBeNull();
    for (const bad of [{ handedOverOn: "soon" }, { warrantyNotes: "x".repeat(4001) }, { signedBy: "x" }])
      expect(ok(handoverSchema, bad), JSON.stringify(bad).slice(0, 60)).toBe(false);
  });
});
