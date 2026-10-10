import {
  BadRequestException,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Put,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { daysBetween, PlanError, planSchedule } from "@designos/calc";
import {
  saveScheduleTemplateSchema,
  SCHEDULE_TASKS_MAX,
  scheduleFromTemplateSchema,
  scheduleStartSchema,
  scheduleTaskSchema,
  STARTER_SCHEDULE_TEMPLATE,
  taskProgressSchema,
  type ScheduleTaskInput,
  type ScheduleTemplateTask,
  type TaskProgressInput,
} from "@designos/config";
import {
  addScheduleTask,
  agreeBaseline,
  createScheduleTemplate,
  crmSettings,
  deleteScheduleTask,
  deleteScheduleTemplate,
  findContracts,
  findProjects,
  findSchedule,
  findScheduleTemplates,
  notifyMilestonePaymentDue,
  scheduleTaskProject,
  setScheduleStart,
  setTaskProgress,
  updateScheduleTask,
  writePlan,
  type ScheduleRow,
  type TenantTx,
} from "@designos/db";
import { isLocale, loadMessages } from "@designos/i18n";
import { z } from "zod";
import { RequirePermissions } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { milestonesOf } from "../billing/contract-plan.js";
import { namedPaymentLine } from "../billing/payment-line.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import { ZodValidationPipe } from "../common/zod.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";

const idParam = new ZodValidationPipe(z.uuid());

const STEPS = ["plan", "progress", "baseline", "template"] as const;
const taskView = z.object({
  id: z.uuid(),
  name: z.string(),
  /** Working days; none for a milestone. */
  durationDays: z.number().int(),
  milestone: z.boolean(),
  notBefore: z.iso.date().nullable(),
  /** The plan as it stands now: worked out from what it waits for and from what really happened. */
  start: z.iso.date(),
  end: z.iso.date(),
  /** The plan on the day it was agreed; null for a task added after that, or before any plan was agreed. */
  baselineStart: z.iso.date().nullable(),
  baselineEnd: z.iso.date().nullable(),
  /** Calendar days the task now ends after its baseline (less than nothing: before it); null without one. */
  slipDays: z.number().int().nullable(),
  actualStart: z.iso.date().nullable(),
  actualEnd: z.iso.date().nullable(),
  state: z.enum(["not_started", "in_progress", "done"]),
  /** Not finished, and its planned last day has passed. */
  late: z.boolean(),
  dependsOn: z.array(z.object({ taskId: z.uuid(), name: z.string(), gapDays: z.number().int() })),
  /** The payment that falls due when the task is finished. */
  payment: z
    .object({ contractId: z.uuid(), contractNumber: z.string(), line: z.number().int(), label: z.string() })
    .nullable(),
  notes: z.string().nullable(),
});
const scheduleView = z.object({
  project: z.object({ id: z.uuid(), name: z.string() }),
  /** Null while the project has no schedule yet. */
  startOn: z.iso.date().nullable(),
  baselinedAt: z.iso.datetime().nullable(),
  /** The workspace's own day today, and the weekdays it works (1 is Monday, 7 is Sunday). */
  today: z.iso.date(),
  timezone: z.string(),
  workingDays: z.array(z.number().int()),
  /** The last day of the plan as it stands, of the plan as agreed, and the calendar days between them. */
  end: z.iso.date().nullable(),
  baselineEnd: z.iso.date().nullable(),
  slipDays: z.number().int().nullable(),
  tasks: z.array(taskView),
  /** What the caller may do with it now. */
  actions: z.array(z.enum(STEPS)),
});
type ScheduleView = z.infer<typeof scheduleView>;
const templateList = z.object({
  items: z.array(
    z.object({
      /** A template's id, or "starter" for the one that comes with the program. */
      id: z.string(),
      /** Null for the starter, whose name the reader's language gives. */
      name: z.string().nullable(),
      tasks: z.number().int(),
    }),
  ),
});
const made = z.object({ id: z.uuid() });
const options = z.object({
  contracts: z.array(
    z.object({
      id: z.uuid(),
      number: z.string(),
      title: z.string().nullable(),
      lines: z.array(z.object({ index: z.number().int(), label: z.string(), percent: z.string() })),
    }),
  ),
});

const notFound = (what: string): NotFoundException =>
  new NotFoundException({ code: "not_found", message: `${what} not found` });
const latest = (days: (string | null)[]): string | null =>
  days.reduce<string | null>(
    (last, day) => (day !== null && (last === null || day > last) ? day : last),
    null,
  );

/**
 * The project schedule (PRD M13, Phase 5 S7). `schedule.manage` writes the tasks, what each waits for, and
 * agrees the baseline; `schedule.progress` records the days tasks really started and finished. After every
 * change the dates of the whole plan are worked out again by `packages/calc` (`planSchedule`): a task follows
 * what it waits for, in the workspace's working days, and what really happened moves what depends on it
 * (P5-Q10). The baseline is the plan on the day it was agreed and never changes. A task can name a payment line
 * of a signed contract: when it is finished, those who bill are told. Every mutation is audited.
 */
@ApiTags("schedule")
@Controller()
export class ScheduleController {
  constructor(@Inject(TenantDb) private readonly tdb: TenantDb) {}

  private viewer() {
    const ctx = requestContext.require();
    const has = (permission: string): boolean => ctx.permissions?.has(permission) ?? false;
    return {
      tenantId: requestContext.requireTenant().id,
      userId: ctx.principal?.userId ?? null,
      seesAllProjects: has("projects.read_all"),
      canManage: has("schedule.manage"),
      canProgress: has("schedule.progress"),
    };
  }

  /** The project, if the caller can see it; otherwise "not found", as for the project itself. */
  private async project(tx: TenantTx, projectId: string): Promise<{ id: string; name: string }> {
    const v = this.viewer();
    const [project] = await findProjects(tx, {
      id: projectId,
      ...(v.seesAllProjects || !v.userId ? {} : { memberUserId: v.userId }),
    });
    if (!project) throw notFound("Project");
    return { id: project.id, name: project.name };
  }

  /** The project of a task, if the caller can see it. */
  private async taskProject(tx: TenantTx, taskId: string): Promise<{ id: string; name: string }> {
    const projectId = await scheduleTaskProject(tx, taskId);
    if (!projectId) throw notFound("Task");
    return this.project(tx, projectId);
  }

  /** Works the whole plan out again and keeps its dates. */
  private async replan(tx: TenantTx, projectId: string): Promise<void> {
    const schedule = await findSchedule(tx, projectId);
    if (schedule.startOn === null) return;
    const { calendar } = await crmSettings(tx, this.viewer().tenantId);
    try {
      await writePlan(
        tx,
        planSchedule({
          start: schedule.startOn,
          calendar: { days: calendar.days, holidays: calendar.holidays },
          tasks: schedule.tasks.map((task) => ({
            id: task.id,
            durationDays: task.durationDays,
            notBefore: task.notBefore,
            actualStart: task.actualStart,
            actualEnd: task.actualEnd,
            dependsOn: task.dependsOn.map((dep) => ({ id: dep.taskId, gapDays: dep.gapDays })),
          })),
        }),
      );
    } catch (err) {
      if (!(err instanceof PlanError)) throw err;
      if (err.code === "cycle")
        throw new ConflictException({
          code: "schedule_cycle",
          message: "These tasks would wait for each other in a circle",
        });
      throw new BadRequestException({
        code: "schedule_invalid",
        message: err.message,
        details: { problem: err.code },
      });
    }
  }

  private async view(tx: TenantTx, project: { id: string; name: string }): Promise<ScheduleView> {
    const v = this.viewer();
    const schedule: ScheduleRow = await findSchedule(tx, project.id);
    const settings = await crmSettings(tx, v.tenantId);
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: settings.timezone }).format(new Date());
    const names = new Map(schedule.tasks.map((task) => [task.id, task.name]));
    const end = latest(schedule.tasks.map((task) => task.endOn));
    const baselineEnd = latest(schedule.tasks.map((task) => task.baselineEnd));
    const steps = new Set<(typeof STEPS)[number]>();
    if (v.canManage) {
      steps.add("plan");
      if (schedule.tasks.length > 0) {
        if (schedule.baselinedAt === null) steps.add("baseline");
        steps.add("template");
      }
    }
    if (v.canProgress && schedule.tasks.length > 0) steps.add("progress");
    return {
      project,
      startOn: schedule.startOn,
      baselinedAt: schedule.baselinedAt?.toISOString() ?? null,
      today,
      timezone: settings.timezone,
      workingDays: settings.calendar.days,
      end,
      baselineEnd,
      slipDays: end !== null && baselineEnd !== null ? daysBetween(baselineEnd, end) : null,
      tasks: schedule.tasks.map((task) => ({
        id: task.id,
        name: task.name,
        durationDays: task.durationDays,
        milestone: task.durationDays === 0,
        notBefore: task.notBefore,
        start: task.startOn,
        end: task.endOn,
        baselineStart: task.baselineStart,
        baselineEnd: task.baselineEnd,
        slipDays: task.baselineEnd === null ? null : daysBetween(task.baselineEnd, task.endOn),
        actualStart: task.actualStart,
        actualEnd: task.actualEnd,
        state: task.actualEnd !== null ? "done" : task.actualStart !== null ? "in_progress" : "not_started",
        late: task.actualEnd === null && task.endOn < today,
        dependsOn: task.dependsOn.map((dep) => ({
          taskId: dep.taskId,
          name: names.get(dep.taskId) ?? "",
          gapDays: dep.gapDays,
        })),
        payment:
          task.contractId !== null && task.paymentLine !== null
            ? {
                contractId: task.contractId,
                contractNumber: task.contractNumber ?? "",
                line: task.paymentLine,
                label: task.paymentLabel ?? "",
              }
            : null,
        notes: task.notes,
      })),
      actions: STEPS.filter((step) => steps.has(step)),
    };
  }

  /** A task as it is written, checked against the project: what it waits for is the project's own. */
  private async written(tx: TenantTx, projectId: string, body: ScheduleTaskInput, self: string | null) {
    const schedule = await findSchedule(tx, projectId);
    const known = new Set(schedule.tasks.map((task) => task.id));
    if (body.dependsOn.some((dep) => !known.has(dep.taskId) || dep.taskId === self))
      throw new BadRequestException({
        code: "no_such_task",
        message: "A task waits for another task of the same project",
      });
    return {
      name: body.name,
      durationDays: body.durationDays,
      notBefore: body.notBefore ?? null,
      notes: body.notes ?? null,
      ...(await namedPaymentLine(tx, projectId, body)),
      dependsOn: body.dependsOn,
    };
  }

  @RequirePermissions("schedule.read")
  @Get("projects/:id/schedule")
  @ApiZodResponse(200, scheduleView)
  async get(@Param("id", idParam) id: string): Promise<ScheduleView> {
    return this.tdb.run(async (tx) => this.view(tx, await this.project(tx, id)));
  }

  /** What a task of this project can name: the project's signed contracts and their payment lines. */
  @RequirePermissions("schedule.manage")
  @Get("projects/:id/schedule/options")
  @ApiZodResponse(200, options)
  async options(@Param("id", idParam) id: string): Promise<z.infer<typeof options>> {
    return this.tdb.run(async (tx) => {
      await this.project(tx, id);
      const contracts = (await findContracts(tx, { projectId: id })).filter((c) => c.status === "signed");
      return {
        contracts: contracts.map((contract) => ({
          id: contract.id,
          number: contract.number,
          title: contract.title,
          lines: milestonesOf(contract).map((line, index) => ({ index, ...line })),
        })),
      };
    });
  }

  /** Sets the project's first day; the whole plan moves with it, except what has really happened. */
  @RequirePermissions("schedule.manage")
  @AuditEntity({ type: "schedule" })
  @Put("projects/:id/schedule")
  @ApiZodBody(scheduleStartSchema)
  @ApiZodResponse(200, scheduleView)
  async start(
    @Param("id", idParam) id: string,
    @ZodBody(scheduleStartSchema) body: z.infer<typeof scheduleStartSchema>,
  ): Promise<ScheduleView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const project = await this.project(tx, id);
      await setScheduleStart(tx, {
        tenantId: v.tenantId,
        userId: v.userId,
        projectId: id,
        startOn: body.startOn,
      });
      await this.replan(tx, id);
      return this.view(tx, project);
    });
  }

  /**
   * Starts the project's schedule from a template: one of the workspace's own, or the starter that comes with
   * the program. Only while the project has no tasks.
   */
  @RequirePermissions("schedule.manage")
  @AuditEntity({ type: "schedule" })
  @Post("projects/:id/schedule/from-template")
  @HttpCode(200)
  @ApiZodBody(scheduleFromTemplateSchema)
  @ApiZodResponse(200, scheduleView)
  async fromTemplate(
    @Param("id", idParam) id: string,
    @ZodBody(scheduleFromTemplateSchema) body: z.infer<typeof scheduleFromTemplateSchema>,
  ): Promise<ScheduleView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const project = await this.project(tx, id);
      if ((await findSchedule(tx, id)).tasks.length > 0)
        throw new ConflictException({
          code: "schedule_not_empty",
          message: "The project already has tasks: a template is for starting",
        });
      let tasks: ScheduleTemplateTask[];
      if (body.templateId === "starter") {
        const tenant = await tx.tenants.findUnique({
          where: { id: v.tenantId },
          select: { default_locale: true },
        });
        const locale = body.locale ?? (isLocale(tenant?.default_locale) ? tenant.default_locale : "en");
        const names = loadMessages(locale).schedule.starter;
        tasks = STARTER_SCHEDULE_TEMPLATE.map((task) => ({
          name: names[task.key as keyof typeof names],
          durationDays: task.durationDays,
          dependsOn: task.dependsOn,
        }));
      } else {
        const [template] = await findScheduleTemplates(tx, { id: body.templateId });
        if (!template)
          throw new BadRequestException({ code: "no_such_template", message: "There is no such template" });
        tasks = template.tasks;
      }
      await setScheduleStart(tx, {
        tenantId: v.tenantId,
        userId: v.userId,
        projectId: id,
        startOn: body.startOn,
      });
      const ids: string[] = [];
      for (const task of tasks) {
        const added = await addScheduleTask(tx, {
          tenantId: v.tenantId,
          userId: v.userId,
          projectId: id,
          startOn: body.startOn,
          task: {
            name: task.name,
            durationDays: task.durationDays,
            notBefore: null,
            notes: null,
            contractId: null,
            paymentLine: null,
            paymentLabel: null,
            dependsOn: task.dependsOn.flatMap((dep) => {
              const taskId = ids[dep.index];
              return taskId ? [{ taskId, gapDays: dep.gapDays }] : [];
            }),
          },
        });
        ids.push(added.id);
      }
      await this.replan(tx, id);
      return this.view(tx, project);
    });
  }

  /** Adds a task at the end of the list. A project without a schedule starts one today. */
  @RequirePermissions("schedule.manage")
  @AuditEntity({ type: "schedule" })
  @Post("projects/:id/schedule/tasks")
  @HttpCode(200)
  @ApiZodBody(scheduleTaskSchema)
  @ApiZodResponse(200, scheduleView)
  async add(
    @Param("id", idParam) id: string,
    @ZodBody(scheduleTaskSchema) body: ScheduleTaskInput,
  ): Promise<ScheduleView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const project = await this.project(tx, id);
      const schedule = await findSchedule(tx, id);
      if (schedule.tasks.length >= SCHEDULE_TASKS_MAX)
        throw new ConflictException({ code: "schedule_full", message: "A schedule takes up to 300 tasks" });
      let startOn = schedule.startOn;
      if (startOn === null) {
        const { timezone } = await crmSettings(tx, v.tenantId);
        startOn = new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date());
        await setScheduleStart(tx, { tenantId: v.tenantId, userId: v.userId, projectId: id, startOn });
      }
      await addScheduleTask(tx, {
        tenantId: v.tenantId,
        userId: v.userId,
        projectId: id,
        startOn,
        task: await this.written(tx, id, body, null),
      });
      await this.replan(tx, id);
      return this.view(tx, project);
    });
  }

  /** Rewrites a task as a whole, with what it waits for. Tasks that would wait in a circle are refused. */
  @RequirePermissions("schedule.manage")
  @AuditEntity({ type: "schedule_task" })
  @Put("schedule-tasks/:id")
  @ApiZodBody(scheduleTaskSchema)
  @ApiZodResponse(200, scheduleView)
  async update(
    @Param("id", idParam) id: string,
    @ZodBody(scheduleTaskSchema) body: ScheduleTaskInput,
  ): Promise<ScheduleView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const project = await this.taskProject(tx, id);
      const changed = await updateScheduleTask(tx, {
        tenantId: v.tenantId,
        userId: v.userId,
        id,
        task: await this.written(tx, project.id, body, id),
      });
      if (!changed) throw notFound("Task");
      await this.replan(tx, project.id);
      return this.view(tx, project);
    });
  }

  /** Removes a task. What waited for it no longer does, and the plan closes up. */
  @RequirePermissions("schedule.manage")
  @AuditEntity({ type: "schedule_task" })
  @Delete("schedule-tasks/:id")
  @HttpCode(200)
  @ApiZodResponse(200, scheduleView)
  async remove(@Param("id", idParam) id: string): Promise<ScheduleView> {
    return this.tdb.run(async (tx) => {
      const project = await this.taskProject(tx, id);
      if (!(await deleteScheduleTask(tx, id))) throw notFound("Task");
      await this.replan(tx, project.id);
      return this.view(tx, project);
    });
  }

  /**
   * Records the days a task really started and finished (or takes them away again). The plan follows: what waits
   * for the task moves with it. When a task that names a payment line is finished, those who bill are told.
   */
  @RequirePermissions("schedule.progress")
  @AuditEntity({ type: "schedule_task" })
  @Put("schedule-tasks/:id/progress")
  @ApiZodBody(taskProgressSchema)
  @ApiZodResponse(200, scheduleView)
  async progress(
    @Param("id", idParam) id: string,
    @ZodBody(taskProgressSchema) body: TaskProgressInput,
  ): Promise<ScheduleView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const project = await this.taskProject(tx, id);
      const { timezone } = await crmSettings(tx, v.tenantId);
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date());
      if ([body.actualStart, body.actualEnd].some((day) => day !== null && day > today))
        throw new ConflictException({
          code: "progress_in_future",
          message: "What has really happened cannot be dated on a day to come",
        });
      const set = await setTaskProgress(tx, { id, actualStart: body.actualStart, actualEnd: body.actualEnd });
      if (!set) throw notFound("Task");
      await this.replan(tx, project.id);
      if (set.finishedNow) await notifyMilestonePaymentDue(tx, { taskId: id, byUserId: v.userId });
      return this.view(tx, project);
    });
  }

  /** Agrees the plan: its dates as they stand become the baseline, once and for good. */
  @RequirePermissions("schedule.manage")
  @AuditEntity({ type: "schedule" })
  @Post("projects/:id/schedule/baseline")
  @HttpCode(200)
  @ApiZodResponse(200, scheduleView)
  async baseline(@Param("id", idParam) id: string): Promise<ScheduleView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const project = await this.project(tx, id);
      const schedule = await findSchedule(tx, id);
      if (schedule.tasks.length === 0)
        throw new ConflictException({ code: "schedule_empty", message: "There is nothing to agree yet" });
      if (!(await agreeBaseline(tx, { projectId: id, userId: v.userId })))
        throw new ConflictException({
          code: "baseline_agreed",
          message: "The plan was agreed before: the baseline stays as it is",
        });
      return this.view(tx, project);
    });
  }

  /** Saves the project's tasks, their working days and what they wait for as a template to start others from. */
  @RequirePermissions("schedule.manage")
  @AuditEntity({ type: "schedule_template" })
  @Post("projects/:id/schedule/template")
  @ApiZodBody(saveScheduleTemplateSchema)
  @ApiZodResponse(201, made, "Created")
  async saveTemplate(
    @Param("id", idParam) id: string,
    @ZodBody(saveScheduleTemplateSchema) body: z.infer<typeof saveScheduleTemplateSchema>,
  ): Promise<{ id: string }> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      await this.project(tx, id);
      const { tasks } = await findSchedule(tx, id);
      if (tasks.length === 0)
        throw new ConflictException({ code: "schedule_empty", message: "There is nothing to save yet" });
      // A template's task waits only for tasks before it: what is waited for comes first, else the list's order.
      const ordered: typeof tasks = [];
      const placed = new Set<string>();
      while (ordered.length < tasks.length) {
        const next = tasks.find(
          (task) => !placed.has(task.id) && task.dependsOn.every((dep) => placed.has(dep.taskId)),
        );
        if (!next) throw new Error("The schedule has a circle");
        ordered.push(next);
        placed.add(next.id);
      }
      const index = new Map(ordered.map((task, at) => [task.id, at]));
      const saved = await createScheduleTemplate(tx, {
        tenantId: v.tenantId,
        userId: v.userId,
        name: body.name,
        tasks: ordered.slice(0, 100).map((task) => ({
          name: task.name,
          durationDays: task.durationDays,
          dependsOn: task.dependsOn.flatMap((dep) => {
            const at = index.get(dep.taskId);
            return at === undefined ? [] : [{ index: at, gapDays: dep.gapDays }];
          }),
        })),
      });
      if (!saved)
        throw new ConflictException({
          code: "template_name_taken",
          message: "There is a template of that name already",
        });
      return saved;
    });
  }

  /** The templates a schedule can start from: the workspace's own, and the starter. */
  @RequirePermissions("schedule.read")
  @Get("schedule-templates")
  @ApiZodResponse(200, templateList)
  async templates(): Promise<z.infer<typeof templateList>> {
    const own = await this.tdb.run((tx) => findScheduleTemplates(tx));
    return {
      items: [
        ...own.map((t) => ({ id: t.id, name: t.name, tasks: t.tasks.length })),
        { id: "starter", name: null, tasks: STARTER_SCHEDULE_TEMPLATE.length },
      ],
    };
  }

  @RequirePermissions("schedule.manage")
  @AuditEntity({ type: "schedule_template" })
  @Delete("schedule-templates/:id")
  @HttpCode(200)
  @ApiZodResponse(200, made)
  async removeTemplate(@Param("id", idParam) id: string): Promise<{ id: string }> {
    return this.tdb.run(async (tx) => {
      if (!(await deleteScheduleTemplate(tx, id))) throw notFound("Template");
      return { id };
    });
  }
}
