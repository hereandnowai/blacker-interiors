import { describe, expect, it } from "vitest";
import {
  freshest,
  newId,
  outcomeOf,
  supersededBy,
  withWaiting,
  type OutboxItem,
  type Queued,
  type SitePack,
} from "../src/lib/site-outbox";

const P = "9e8d7c6b-5a4f-4e3d-9c2b-1a0f9e8d7c6b";
const OTHER = "7a1d4c2e-5b6f-4d3a-8c9e-1f2a3b4c5d6e";
const pack = (): SitePack => ({
  today: "2026-10-10",
  currency: "INR",
  canWrite: true,
  canProgress: true,
  projects: [
    {
      id: P,
      name: "216/4",
      log: null,
      photos: 1,
      attendance: [],
      known: [
        { name: "Murugan", trade: "Carpenter", dailyRate: "850.00" },
        { name: "Selvi", trade: "Helper", dailyRate: null },
      ],
      snags: [{ id: "s1", number: 1, title: "Door scratched", status: "open" }],
      tasks: [
        {
          id: "t1",
          name: "Installation",
          startOn: "2026-10-09",
          endOn: "2026-10-14",
          actualStart: null,
          actualEnd: null,
        },
        {
          id: "t2",
          name: "Handover",
          startOn: "2026-10-15",
          endOn: "2026-10-15",
          actualStart: null,
          actualEnd: null,
        },
      ],
      inspections: [
        {
          id: "i1",
          title: "Before handover",
          points: [
            { id: "p1", point: "Doors align", result: null, note: null },
            { id: "p2", point: "Hob is level", result: "pass", note: null },
          ],
        },
      ],
    },
  ],
});
const log = (workDone: string, date = "2026-10-10", projectId = P): OutboxItem => ({
  kind: "log",
  projectId,
  date,
  workDone,
  problems: null,
  planNext: null,
});
const queued = (...items: (OutboxItem | [OutboxItem, string])[]): Queued[] =>
  items.map((entry, i) =>
    Array.isArray(entry) ? { key: i + 1, item: entry[0], failed: entry[1] } : { key: i + 1, item: entry },
  );

describe("what waits on the phone", () => {
  it("is written over by a later entry for the same day, sheet or inspection, and by nothing else", () => {
    const sheet: OutboxItem = { kind: "attendance", projectId: P, date: "2026-10-10", workers: [] };
    const answers: OutboxItem = { kind: "answers", projectId: P, inspectionId: "i1", points: [] };
    const photo: OutboxItem = {
      kind: "photo",
      projectId: P,
      date: "2026-10-10",
      photoId: "ph1",
      name: "a.jpg",
    };
    const snag: OutboxItem = { kind: "snag", projectId: P, id: "s9", title: "Gap", location: null };
    const task: OutboxItem = {
      kind: "task",
      projectId: P,
      taskId: "t1",
      actualStart: "2026-10-10",
      actualEnd: null,
    };
    const queue = queued(
      log("first"),
      log("yesterday's", "2026-10-09"),
      log("another project's", "2026-10-10", OTHER),
      sheet,
      answers,
      { ...answers, inspectionId: "i2" },
      photo,
      snag,
      [log("refused"), "day_in_future"],
      task,
      { ...task, taskId: "t2" },
    );
    expect(supersededBy(queue, log("second"))).toEqual([1]);
    expect(supersededBy(queue, sheet)).toEqual([4]);
    expect(supersededBy(queue, answers)).toEqual([5]);
    expect(supersededBy(queue, { ...task, actualEnd: "2026-10-10" })).toEqual([10]);
    // A photo and a snag are each their own.
    expect(supersededBy(queue, photo)).toEqual([]);
    expect(supersededBy(queue, snag)).toEqual([]);
    expect(supersededBy([], log("first"))).toEqual([]);
  });

  it("has arrived, is tried again, or was refused for good, by what the server answered", () => {
    for (const status of [200, 201, 204]) expect(outcomeOf(status), String(status)).toBe("sent");
    // No network, signed out, too slow, too many, or the server unwell: it waits.
    for (const status of [0, 401, 408, 429, 500, 502, 503])
      expect(outcomeOf(status), String(status)).toBe("retry");
    for (const status of [400, 403, 404, 409, 413]) expect(outcomeOf(status), String(status)).toBe("failed");
  });

  it("is laid over what the server knew, so that the screen shows what was entered", () => {
    const queue = queued(
      log("Carcass fixed"),
      log("Shutters fixed"),
      log("Yesterday", "2026-10-09"),
      {
        kind: "attendance",
        projectId: P,
        date: "2026-10-10",
        workers: [
          { name: "murugan", trade: "Carpenter", status: "present", dailyRate: "850.00", note: null },
        ],
      },
      { kind: "photo", projectId: P, date: "2026-10-10", photoId: "ph1", name: "a.jpg" },
      { kind: "photo", projectId: P, date: "2026-10-10", photoId: "ph2", name: "b.jpg" },
      { kind: "snag", projectId: P, id: "s9", title: "Skirting gap", location: "Hall" },
      { kind: "snag", projectId: P, id: "s1", title: "Door scratched", location: null },
      {
        kind: "answers",
        projectId: P,
        inspectionId: "i1",
        points: [
          { id: "p1", result: "fail", note: "Rubs" },
          { id: "gone", result: "pass", note: null },
        ],
      },
      [{ kind: "snag", projectId: P, id: "s8", title: "Refused", location: null }, "site_item_wrong_state"],
      { kind: "task", projectId: P, taskId: "t1", actualStart: "2026-10-10", actualEnd: null },
      { kind: "task", projectId: P, taskId: "gone", actualStart: "2026-10-10", actualEnd: "2026-10-10" },
      { kind: "snag", projectId: OTHER, id: "s7", title: "Elsewhere", location: null },
    );
    const before = pack();
    const shown = withWaiting(before, queue).projects[0];
    expect(shown?.log).toEqual({ workDone: "Shutters fixed", problems: null, planNext: null });
    expect(shown?.photos).toBe(3);
    expect(shown?.attendance).toHaveLength(1);
    // Whoever is on the sheet is not offered again.
    expect(shown?.known.map((w) => w.name)).toEqual(["Selvi"]);
    expect(shown?.snags.map((s) => [s.id, s.number, s.title])).toEqual([
      ["s9", null, "Skirting gap"],
      ["s1", 1, "Door scratched"],
    ]);
    expect(shown?.inspections[0]?.points.map((p) => [p.id, p.result, p.note])).toEqual([
      ["p1", "fail", "Rubs"],
      ["p2", "pass", null],
    ]);
    expect(shown?.tasks.map((task) => [task.id, task.actualStart, task.actualEnd])).toEqual([
      ["t1", "2026-10-10", null],
      ["t2", null, null],
    ]);
    // What the server said is left as it was.
    expect(before).toEqual(pack());
    expect(withWaiting(before, [])).toEqual(pack());
  });

  it("makes ids of its own that the server takes", () => {
    const fixed = (bytes: Uint8Array): Uint8Array => bytes.fill(0xab);
    expect(newId(fixed)).toBe("abababab-abab-4bab-abab-abababababab");
    const counting = (bytes: Uint8Array): Uint8Array => bytes.map((_, i) => i * 17);
    expect(newId(counting)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
  it("goes by whichever is newer of what the page carries and what the phone kept", () => {
    const page = { ...pack(), at: 2000 };
    expect(freshest(page, undefined)).toBe(page);
    expect(freshest(null, undefined)).toBeNull();
    const older = { ...pack(), at: 1000 };
    expect(freshest(null, older)).toBe(older);
    expect(freshest(page, older)).toBe(page);
    // Opened without a signal, the page is an old copy: what the phone heard since wins.
    const newer = { ...pack(), at: 3000 };
    expect(freshest(page, newer)).toBe(newer);
    // Nothing to tell them apart by: the page's own.
    expect(freshest(pack(), pack())).not.toBe(newer);
    expect(freshest(page, { ...pack(), at: 2000 })).toBe(page);
  });
});
