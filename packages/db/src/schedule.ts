import { scheduleTemplateTasksSchema, type ScheduleTemplateTask } from "@designos/config";
import { assertUuid, type TenantTx } from "./client.js";

/**
 * The project schedule (PRD M13, Phase 5 S7). This module stores and reads; the API works the dates of the plan
 * out with `packages/calc` and hands them in. Row-level security scopes every query to the tenant.
 */
export interface ScheduleTaskRow {
  id: string;
  position: number;
  name: string;
  /** Working days; 0 is a milestone. */
  durationDays: number;
  /** Calendar dates as text, `YYYY-MM-DD`. */
  notBefore: string | null;
  startOn: string;
  endOn: string;
  baselineStart: string | null;
  baselineEnd: string | null;
  actualStart: string | null;
  actualEnd: string | null;
  notes: string | null;
  contractId: string | null;
  contractNumber: string | null;
  paymentLine: number | null;
  paymentLabel: string | null;
  dependsOn: { taskId: string; gapDays: number }[];
}

export interface ScheduleRow {
  /** Null while the project has no schedule yet. */
  startOn: string | null;
  baselinedAt: Date | null;
  tasks: ScheduleTaskRow[];
}

/** A project's schedule: its first day, when its plan was agreed, and its tasks in their order. */
export async function findSchedule(tx: TenantTx, projectId: string): Promise<ScheduleRow> {
  assertUuid(projectId, "project id");
  const head = await tx.$queryRaw<{ start_on: string; baselined_at: Date | null }[]>`
    SELECT start_on::text AS start_on, baselined_at FROM app.project_schedules
     WHERE project_id = ${projectId}::uuid`;
  const tasks = await tx.$queryRaw<
    {
      id: string;
      position: number;
      name: string;
      duration_days: number;
      not_before: string | null;
      start_on: string;
      end_on: string;
      baseline_start: string | null;
      baseline_end: string | null;
      actual_start: string | null;
      actual_end: string | null;
      notes: string | null;
      contract_id: string | null;
      contract_number: string | null;
      payment_line: number | null;
      payment_label: string | null;
    }[]
  >`
    SELECT t.id, t.position, t.name, t.duration_days, t.not_before::text AS not_before,
           t.start_on::text AS start_on, t.end_on::text AS end_on, t.baseline_start::text AS baseline_start,
           t.baseline_end::text AS baseline_end, t.actual_start::text AS actual_start,
           t.actual_end::text AS actual_end, t.notes, t.contract_id, c.number AS contract_number,
           t.payment_line, t.payment_label
      FROM app.schedule_tasks t
      LEFT JOIN app.contracts c ON c.tenant_id = t.tenant_id AND c.id = t.contract_id
     WHERE t.project_id = ${projectId}::uuid
     ORDER BY t.position, t.created_at, t.id`;
  const deps = await tx.$queryRaw<{ task_id: string; depends_on_id: string; gap_days: number }[]>`
    SELECT d.task_id, d.depends_on_id, d.gap_days
      FROM app.schedule_dependencies d
      JOIN app.schedule_tasks t ON t.tenant_id = d.tenant_id AND t.id = d.task_id
      JOIN app.schedule_tasks o ON o.tenant_id = d.tenant_id AND o.id = d.depends_on_id
     WHERE t.project_id = ${projectId}::uuid
     ORDER BY o.position, o.id`;
  return {
    startOn: head[0]?.start_on ?? null,
    baselinedAt: head[0]?.baselined_at ?? null,
    tasks: tasks.map((t) => ({
      id: t.id,
      position: t.position,
      name: t.name,
      durationDays: t.duration_days,
      notBefore: t.not_before,
      startOn: t.start_on,
      endOn: t.end_on,
      baselineStart: t.baseline_start,
      baselineEnd: t.baseline_end,
      actualStart: t.actual_start,
      actualEnd: t.actual_end,
      notes: t.notes,
      contractId: t.contract_id,
      contractNumber: t.contract_number,
      paymentLine: t.payment_line,
      paymentLabel: t.payment_label,
      dependsOn: deps
        .filter((d) => d.task_id === t.id)
        .map((d) => ({ taskId: d.depends_on_id, gapDays: d.gap_days })),
    })),
  };
}

/** The project a task belongs to; null when there is no such task. */
export async function scheduleTaskProject(tx: TenantTx, taskId: string): Promise<string | null> {
  assertUuid(taskId, "task id");
  const rows = await tx.$queryRaw<{ project_id: string }[]>`
    SELECT project_id FROM app.schedule_tasks WHERE id = ${taskId}::uuid`;
  return rows[0]?.project_id ?? null;
}

/** Sets the project's first day, starting its schedule if it had none. */
export async function setScheduleStart(
  tx: TenantTx,
  o: { tenantId: string; userId: string | null; projectId: string; startOn: string },
): Promise<void> {
  assertUuid(o.tenantId, "tenant id");
  assertUuid(o.projectId, "project id");
  if (o.userId) assertUuid(o.userId, "user id");
  await tx.$executeRaw`
    INSERT INTO app.project_schedules (tenant_id, project_id, start_on, created_by)
    VALUES (${o.tenantId}::uuid, ${o.projectId}::uuid, ${o.startOn}::date, ${o.userId}::uuid)
    ON CONFLICT (tenant_id, project_id) DO UPDATE SET start_on = EXCLUDED.start_on`;
}

export interface ScheduleTaskWrite {
  name: string;
  durationDays: number;
  notBefore: string | null;
  notes: string | null;
  contractId: string | null;
  paymentLine: number | null;
  paymentLabel: string | null;
  dependsOn: readonly { taskId: string; gapDays: number }[];
}

async function writeDependencies(
  tx: TenantTx,
  o: { tenantId: string; userId: string | null; taskId: string; dependsOn: ScheduleTaskWrite["dependsOn"] },
): Promise<void> {
  await tx.$executeRaw`DELETE FROM app.schedule_dependencies WHERE task_id = ${o.taskId}::uuid`;
  for (const dep of o.dependsOn) {
    assertUuid(dep.taskId, "task id");
    await tx.$executeRaw`
      INSERT INTO app.schedule_dependencies (tenant_id, task_id, depends_on_id, gap_days, created_by)
      VALUES (${o.tenantId}::uuid, ${o.taskId}::uuid, ${dep.taskId}::uuid, ${dep.gapDays}::int,
              ${o.userId}::uuid)`;
  }
}

/**
 * Adds a task at the end of the project's list. Its dates are those of the project's first day until the plan
 * is worked out again, which the caller does next.
 */
export async function addScheduleTask(
  tx: TenantTx,
  o: { tenantId: string; userId: string | null; projectId: string; startOn: string; task: ScheduleTaskWrite },
): Promise<{ id: string }> {
  assertUuid(o.tenantId, "tenant id");
  assertUuid(o.projectId, "project id");
  if (o.userId) assertUuid(o.userId, "user id");
  const w = o.task;
  if (w.contractId) assertUuid(w.contractId, "contract id");
  const rows = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO app.schedule_tasks (tenant_id, project_id, position, name, duration_days, not_before, start_on,
                                    end_on, notes, contract_id, payment_line, payment_label, created_by)
    SELECT ${o.tenantId}::uuid, ${o.projectId}::uuid,
           coalesce((SELECT max(position) + 1 FROM app.schedule_tasks WHERE project_id = ${o.projectId}::uuid), 0),
           ${w.name}, ${w.durationDays}::int, ${w.notBefore}::date, ${o.startOn}::date, ${o.startOn}::date,
           ${w.notes}, ${w.contractId}::uuid, ${w.paymentLine}::int, ${w.paymentLabel}, ${o.userId}::uuid
    RETURNING id`;
  const made = rows[0];
  if (!made) throw new Error("addScheduleTask: nothing was written");
  await writeDependencies(tx, {
    tenantId: o.tenantId,
    userId: o.userId,
    taskId: made.id,
    dependsOn: w.dependsOn,
  });
  return made;
}

/** Rewrites a task as a whole, with what it waits for. False when it is not there. */
export async function updateScheduleTask(
  tx: TenantTx,
  o: { tenantId: string; userId: string | null; id: string; task: ScheduleTaskWrite },
): Promise<boolean> {
  assertUuid(o.id, "task id");
  const w = o.task;
  if (w.contractId) assertUuid(w.contractId, "contract id");
  const changed = await tx.$executeRaw`
    UPDATE app.schedule_tasks
       SET name = ${w.name}, duration_days = ${w.durationDays}::int, not_before = ${w.notBefore}::date,
           notes = ${w.notes}, contract_id = ${w.contractId}::uuid, payment_line = ${w.paymentLine}::int,
           payment_label = ${w.paymentLabel}
     WHERE id = ${o.id}::uuid`;
  if (changed === 0) return false;
  await writeDependencies(tx, {
    tenantId: o.tenantId,
    userId: o.userId,
    taskId: o.id,
    dependsOn: w.dependsOn,
  });
  return true;
}

/** Removes a task; what waited for it no longer does. False when it is not there. */
export async function deleteScheduleTask(tx: TenantTx, id: string): Promise<boolean> {
  assertUuid(id, "task id");
  const gone = await tx.$executeRaw`DELETE FROM app.schedule_tasks WHERE id = ${id}::uuid`;
  return gone > 0;
}

/**
 * Records the days a task really started and finished. Returns whether it was finished by this (it had no last
 * day before and has one now), or null when it is not there.
 */
export async function setTaskProgress(
  tx: TenantTx,
  o: { id: string; actualStart: string | null; actualEnd: string | null },
): Promise<{ finishedNow: boolean } | null> {
  assertUuid(o.id, "task id");
  const before = await tx.$queryRaw<{ actual_end: string | null }[]>`
    SELECT actual_end::text AS actual_end FROM app.schedule_tasks WHERE id = ${o.id}::uuid FOR UPDATE`;
  if (!before[0]) return null;
  await tx.$executeRaw`
    UPDATE app.schedule_tasks
       SET actual_start = ${o.actualStart}::date, actual_end = ${o.actualEnd}::date
     WHERE id = ${o.id}::uuid`;
  return { finishedNow: before[0].actual_end === null && o.actualEnd !== null };
}

/** Keeps the dates the engine worked out. */
export async function writePlan(
  tx: TenantTx,
  planned: readonly { id: string; start: string; end: string }[],
): Promise<void> {
  for (const task of planned) {
    assertUuid(task.id, "task id");
    await tx.$executeRaw`
      UPDATE app.schedule_tasks SET start_on = ${task.start}::date, end_on = ${task.end}::date
       WHERE id = ${task.id}::uuid AND (start_on, end_on) IS DISTINCT FROM (${task.start}::date, ${task.end}::date)`;
  }
}

/**
 * Agrees the plan: every task keeps the dates it has now as its baseline. False when the project has no
 * schedule, or its plan was agreed before (the baseline stays as it was first agreed, P5-Q10).
 */
export async function agreeBaseline(
  tx: TenantTx,
  o: { projectId: string; userId: string | null },
): Promise<boolean> {
  assertUuid(o.projectId, "project id");
  if (o.userId) assertUuid(o.userId, "user id");
  const agreed = await tx.$executeRaw`
    UPDATE app.project_schedules SET baselined_at = now(), baselined_by = ${o.userId}::uuid
     WHERE project_id = ${o.projectId}::uuid AND baselined_at IS NULL`;
  if (agreed === 0) return false;
  await tx.$executeRaw`
    UPDATE app.schedule_tasks SET baseline_start = start_on, baseline_end = end_on
     WHERE project_id = ${o.projectId}::uuid`;
  return true;
}

export interface ScheduleTemplateRow {
  id: string;
  name: string;
  tasks: ScheduleTemplateTask[];
  createdAt: Date;
}

/** The workspace's schedule templates by name: all of them, or one by its id. */
export async function findScheduleTemplates(
  tx: TenantTx,
  filter: { id?: string } = {},
): Promise<ScheduleTemplateRow[]> {
  if (filter.id) assertUuid(filter.id, "template id");
  const rows = await tx.schedule_templates.findMany({
    where: filter.id ? { id: filter.id } : {},
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: { id: true, name: true, tasks: true, created_at: true },
  });
  return rows.flatMap((r) => {
    // A template that no longer passes validation is left out rather than trusted.
    const tasks = scheduleTemplateTasksSchema.safeParse(r.tasks);
    return tasks.success ? [{ id: r.id, name: r.name, tasks: tasks.data, createdAt: r.created_at }] : [];
  });
}

/** Saves a template. Null when the workspace already has one of that name. */
export async function createScheduleTemplate(
  tx: TenantTx,
  o: { tenantId: string; userId: string | null; name: string; tasks: readonly ScheduleTemplateTask[] },
): Promise<{ id: string } | null> {
  assertUuid(o.tenantId, "tenant id");
  if (o.userId) assertUuid(o.userId, "user id");
  const tasks = scheduleTemplateTasksSchema.parse(o.tasks);
  const rows = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO app.schedule_templates (tenant_id, name, tasks, created_by)
    SELECT ${o.tenantId}::uuid, ${o.name}, ${JSON.stringify(tasks)}::jsonb, ${o.userId}::uuid
     WHERE NOT EXISTS (SELECT 1 FROM app.schedule_templates WHERE lower(name) = lower(${o.name}))
    RETURNING id`;
  return rows[0] ?? null;
}

export async function deleteScheduleTemplate(tx: TenantTx, id: string): Promise<boolean> {
  assertUuid(id, "template id");
  const gone = await tx.schedule_templates.deleteMany({ where: { id } });
  return gone.count > 0;
}
