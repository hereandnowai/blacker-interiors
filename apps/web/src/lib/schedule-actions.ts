"use server";

import { revalidatePath } from "next/cache";
import { forbidden, notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { rawApi } from "@/lib/api";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const read = (formData: FormData, key: string): string => {
  const v = formData.get(key);
  return typeof v === "string" ? v.trim() : "";
};
const all = (formData: FormData, key: string): string[] =>
  formData.getAll(key).map((v) => (typeof v === "string" ? v.trim() : ""));
const refusal = (body: unknown): string => (body as { error?: { code?: string } }).error?.code ?? "generic";

/** What a form of the schedule answers when it is refused: a key under `schedule.errors`. */
export interface ScheduleState {
  error?: string;
}

/** Sends a change to the API and comes back to the project's schedule, or says why not. */
async function send(
  formData: FormData,
  path: (projectId: string) => string,
  init: { method: "POST" | "PUT" | "DELETE"; body?: Record<string, unknown> },
  ok: readonly number[] = [200],
): Promise<ScheduleState> {
  const slug = read(formData, "slug");
  const projectId = read(formData, "projectId");
  if (!SLUG.test(slug) || !UUID.test(projectId)) notFound();
  const page = `/t/${slug}/projects/${projectId}/schedule`;
  const result = await rawApi<unknown>(path(projectId), slug, init);
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (!ok.includes(result.status)) return { error: refusal(result.body) };
  revalidatePath(page);
  redirect(page);
}

/** Sets the project's first day. */
export async function setScheduleStart(_previous: ScheduleState, formData: FormData): Promise<ScheduleState> {
  const startOn = read(formData, "startOn");
  if (!DATE.test(startOn)) return { error: "date" };
  return send(formData, (p) => `/projects/${p}/schedule`, { method: "PUT", body: { startOn } });
}

/** Starts the schedule from a template, in the reader's language for the starter. */
export async function startFromTemplate(
  _previous: ScheduleState,
  formData: FormData,
): Promise<ScheduleState> {
  const templateId = read(formData, "templateId");
  if (templateId !== "starter" && !UUID.test(templateId)) return { error: "template" };
  const startOn = read(formData, "startOn");
  if (!DATE.test(startOn)) return { error: "date" };
  const locale = await getLocale();
  return send(formData, (p) => `/projects/${p}/schedule/from-template`, {
    method: "POST",
    body: { templateId, startOn, ...(["en", "ta", "hi", "ar"].includes(locale) ? { locale } : {}) },
  });
}

/** A task as its form has it, or the key of what is wrong with it. */
function taskOf(formData: FormData): Record<string, unknown> | string {
  const name = read(formData, "name").slice(0, 200);
  if (name === "") return "name";
  const days = read(formData, "durationDays");
  if (!/^\d{1,4}$/.test(days) || Number(days) > 3650) return "days";
  const notBefore = read(formData, "notBefore");
  if (notBefore !== "" && !DATE.test(notBefore)) return "date";
  const waitsFor = all(formData, "dependsOn");
  const gaps = all(formData, "gapDays");
  const dependsOn: { taskId: string; gapDays: number }[] = [];
  for (const [i, taskId] of waitsFor.entries()) {
    if (taskId === "") continue;
    if (!UUID.test(taskId)) return "generic";
    const gap = gaps[i] ?? "";
    if (gap !== "" && (!/^\d{1,3}$/.test(gap) || Number(gap) > 365)) return "gap";
    if (dependsOn.some((dep) => dep.taskId === taskId)) return "twice";
    dependsOn.push({ taskId, gapDays: gap === "" ? 0 : Number(gap) });
  }
  // "<contract id>:<line>", or nothing.
  const payment = read(formData, "payment");
  const [contractId = "", line = ""] = payment.split(":");
  if (payment !== "" && (!UUID.test(contractId) || !/^\d{1,2}$/.test(line))) return "generic";
  const notes = read(formData, "notes").slice(0, 1000);
  return {
    name,
    durationDays: Number(days),
    notBefore: notBefore === "" ? null : notBefore,
    dependsOn,
    notes: notes === "" ? null : notes,
    contractId: payment === "" ? null : contractId,
    paymentLine: payment === "" ? null : Number(line),
  };
}

export async function addTask(_previous: ScheduleState, formData: FormData): Promise<ScheduleState> {
  const task = taskOf(formData);
  if (typeof task === "string") return { error: task };
  return send(formData, (p) => `/projects/${p}/schedule/tasks`, { method: "POST", body: task });
}

export async function saveTask(_previous: ScheduleState, formData: FormData): Promise<ScheduleState> {
  const taskId = read(formData, "taskId");
  if (!UUID.test(taskId)) notFound();
  const task = taskOf(formData);
  if (typeof task === "string") return { error: task };
  return send(formData, () => `/schedule-tasks/${taskId}`, { method: "PUT", body: task });
}

export async function removeTask(_previous: ScheduleState, formData: FormData): Promise<ScheduleState> {
  const taskId = read(formData, "taskId");
  if (!UUID.test(taskId)) notFound();
  return send(formData, () => `/schedule-tasks/${taskId}`, { method: "DELETE" });
}

/** Records the days a task really started and finished; both empty takes them away. */
export async function saveProgress(_previous: ScheduleState, formData: FormData): Promise<ScheduleState> {
  const taskId = read(formData, "taskId");
  if (!UUID.test(taskId)) notFound();
  const actualStart = read(formData, "actualStart");
  const actualEnd = read(formData, "actualEnd");
  if ((actualStart !== "" && !DATE.test(actualStart)) || (actualEnd !== "" && !DATE.test(actualEnd)))
    return { error: "date" };
  if (actualEnd !== "" && actualStart === "") return { error: "started" };
  if (actualEnd !== "" && actualEnd < actualStart) return { error: "order" };
  return send(formData, () => `/schedule-tasks/${taskId}/progress`, {
    method: "PUT",
    body: {
      actualStart: actualStart === "" ? null : actualStart,
      actualEnd: actualEnd === "" ? null : actualEnd,
    },
  });
}

export async function agreePlan(_previous: ScheduleState, formData: FormData): Promise<ScheduleState> {
  return send(formData, (p) => `/projects/${p}/schedule/baseline`, { method: "POST", body: {} });
}

export async function saveAsTemplate(_previous: ScheduleState, formData: FormData): Promise<ScheduleState> {
  const name = read(formData, "templateName").slice(0, 120);
  if (name === "") return { error: "templateName" };
  return send(formData, (p) => `/projects/${p}/schedule/template`, { method: "POST", body: { name } }, [201]);
}

export async function removeTemplate(_previous: ScheduleState, formData: FormData): Promise<ScheduleState> {
  const templateId = read(formData, "templateId");
  if (!UUID.test(templateId)) notFound();
  return send(formData, () => `/schedule-templates/${templateId}`, { method: "DELETE" });
}
