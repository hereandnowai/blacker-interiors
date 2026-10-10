/**
 * What a phone on site keeps and sends (PRD M13 "offline PWA", Phase 5 S9; P5-Q14). Pure: no browser, no
 * network. The page keeps a pack (what the server knew when the phone last heard from it) and an outbox (what
 * was entered since and has not arrived yet). Everything in the outbox is addressed so that sending it twice
 * changes nothing: a day's log and its attendance by project and day, a photo and a snag by an id made on the
 * phone, an inspection's answers by its points, a task's progress by the task.
 */
export interface SitePackProject {
  id: string;
  name: string;
  log: { workDone: string; problems: string | null; planNext: string | null } | null;
  photos: number;
  attendance: SiteWorker[];
  known: { name: string; trade: string | null; dailyRate: string | null }[];
  snags: { id: string; number: number | null; title: string; status: string }[];
  tasks: SiteTask[];
  inspections: {
    id: string;
    title: string;
    points: { id: string; point: string; result: SiteResult | null; note: string | null }[];
  }[];
}
export interface SiteTask {
  id: string;
  name: string;
  startOn: string;
  endOn: string;
  actualStart: string | null;
  actualEnd: string | null;
}
export type SiteResult = "pass" | "fail" | "na";
export interface SiteWorker {
  name: string;
  trade: string | null;
  status: "present" | "half_day" | "absent";
  dailyRate: string | null;
  note: string | null;
}
export interface SitePack {
  today: string;
  currency: string;
  canWrite: boolean;
  canProgress: boolean;
  projects: SitePackProject[];
  /** When the web server handed this out (its own clock, in milliseconds). */
  at?: number;
}

/** The browser cache that keeps the page itself and what it is built from; the service worker uses the same name. */
export const SITE_SHELL = "designos-site-v1";

/**
 * Which of the two the phone goes by. Opened without a signal, the page is the copy that was kept, and what it
 * carries is as old as that copy: what the phone has heard from the server since then is newer, and wins.
 */
export function freshest(fromPage: SitePack | null, kept: SitePack | undefined): SitePack | null {
  if (!fromPage) return kept ?? null;
  if (!kept) return fromPage;
  return (kept.at ?? 0) > (fromPage.at ?? 0) ? kept : fromPage;
}

export type OutboxItem =
  | {
      kind: "log";
      projectId: string;
      date: string;
      workDone: string;
      problems: string | null;
      planNext: string | null;
    }
  | { kind: "attendance"; projectId: string; date: string; workers: SiteWorker[] }
  /** The picture itself is kept beside the outbox, under `photoId`. */
  | { kind: "photo"; projectId: string; date: string; photoId: string; name: string }
  | { kind: "snag"; projectId: string; id: string; title: string; location: string | null }
  /** The days a task of the schedule really started and finished. */
  | { kind: "task"; projectId: string; taskId: string; actualStart: string | null; actualEnd: string | null }
  | {
      kind: "answers";
      projectId: string;
      inspectionId: string;
      points: { id: string; result: SiteResult | null; note: string | null }[];
    };

export interface Queued {
  /** The order things were entered in, which is the order they are sent in. */
  key: number;
  item: OutboxItem;
  /** Set when the server refused it for good: it stays, to be seen, and is not sent again. */
  failed?: string;
}

/**
 * The waiting entries a new one takes the place of: a day's log is written over, so is its attendance, and so
 * are an inspection's answers and a task's progress. A photo and a snag never replace anything.
 */
export function supersededBy(queue: readonly Queued[], item: OutboxItem): number[] {
  return queue
    .filter(({ item: old, failed }) => {
      if (failed || old.kind !== item.kind || old.projectId !== item.projectId) return false;
      if (item.kind === "log" || item.kind === "attendance") return (old as typeof item).date === item.date;
      if (item.kind === "answers") return (old as typeof item).inspectionId === item.inspectionId;
      if (item.kind === "task") return (old as typeof item).taskId === item.taskId;
      return false;
    })
    .map(({ key }) => key);
}

/**
 * What to do with an entry after the server answered: it arrived; it is tried again later (no network, the
 * session ran out, the server is busy or unwell); or it was refused for good.
 */
export function outcomeOf(status: number): "sent" | "retry" | "failed" {
  if (status >= 200 && status < 300) return "sent";
  if (status === 0 || status === 401 || status === 408 || status === 429 || status >= 500) return "retry";
  return "failed";
}

/**
 * The pack as the phone shows it: what the server knew, with everything that still waits laid over it. Entries
 * that were refused are left out, so that the screen does not show as done what will not arrive.
 */
export function withWaiting(pack: SitePack, queue: readonly Queued[]): SitePack {
  const projects = pack.projects.map((project) => ({
    ...project,
    snags: [...project.snags],
    tasks: project.tasks.map((task) => ({ ...task })),
    inspections: project.inspections.map((i) => ({ ...i, points: i.points.map((p) => ({ ...p })) })),
  }));
  for (const { item, failed } of [...queue].sort((a, b) => a.key - b.key)) {
    if (failed) continue;
    const project = projects.find((p) => p.id === item.projectId);
    if (!project) continue;
    if (item.kind === "log" && item.date === pack.today)
      project.log = { workDone: item.workDone, problems: item.problems, planNext: item.planNext };
    else if (item.kind === "attendance" && item.date === pack.today) {
      project.attendance = item.workers;
      const listed = new Set(item.workers.map((w) => w.name.trim().toLowerCase()));
      project.known = project.known.filter((w) => !listed.has(w.name.trim().toLowerCase()));
    } else if (item.kind === "photo" && item.date === pack.today) project.photos += 1;
    else if (item.kind === "snag" && !project.snags.some((s) => s.id === item.id))
      project.snags.unshift({ id: item.id, number: null, title: item.title, status: "open" });
    else if (item.kind === "task") {
      const task = project.tasks.find((known) => known.id === item.taskId);
      if (task) {
        task.actualStart = item.actualStart;
        task.actualEnd = item.actualEnd;
      }
    } else if (item.kind === "answers") {
      const inspection = project.inspections.find((i) => i.id === item.inspectionId);
      for (const answer of item.points) {
        const point = inspection?.points.find((p) => p.id === answer.id);
        if (point) {
          point.result = answer.result;
          point.note = answer.note;
        }
      }
    }
  }
  return { ...pack, projects };
}

/** An id made on the phone, also where the browser's own maker is not offered (a page that is not served securely). */
export function newId(random: (bytes: Uint8Array) => Uint8Array): string {
  const b = random(new Uint8Array(16));
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x40;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const hex = [...b].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
