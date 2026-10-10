import { Controller, Get, Inject, Query } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { money, moneyToFixed } from "@designos/calc";
import { ATTENDANCE_STATUSES, INSPECTION_RESULTS, SITE_ITEM_STATUSES } from "@designos/config";
import {
  crmSettings,
  findAttendance,
  findInspections,
  findProjects,
  findSchedule,
  findSiteItems,
  findSiteLogs,
  knownWorkers,
} from "@designos/db";
import { z } from "zod";
import { RequirePermissions } from "../auth/access.js";
import { ApiZodResponse } from "../common/api-zod.js";
import { ZodValidationPipe } from "../common/zod.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";

/** How many projects one pack holds: what a person on site works on in a day. */
const PACK_PROJECTS_MAX = 10;
/** Tasks that are to start within this many days are in the pack too: a team on site sometimes starts early. */
const PACK_TASK_DAYS_AHEAD = 3;
const PACK_TASKS_MAX = 20;

const pack = z.object({
  /** The workspace's own day today: what the phone writes its log and attendance for. */
  today: z.iso.date(),
  currency: z.string().length(3),
  /** Whether the caller may write on site at all; without it the pack is for reading. */
  canWrite: z.boolean(),
  /** Whether the caller may record the days tasks really started and finished. */
  canProgress: z.boolean(),
  projects: z.array(
    z.object({
      id: z.uuid(),
      name: z.string(),
      log: z
        .object({ workDone: z.string(), problems: z.string().nullable(), planNext: z.string().nullable() })
        .nullable(),
      photos: z.number().int(),
      attendance: z.array(
        z.object({
          name: z.string(),
          trade: z.string().nullable(),
          status: z.enum(ATTENDANCE_STATUSES),
          dailyRate: z.string().nullable(),
          note: z.string().nullable(),
        }),
      ),
      /** Workers of the last weeks who are not on today's sheet yet. */
      known: z.array(
        z.object({ name: z.string(), trade: z.string().nullable(), dailyRate: z.string().nullable() }),
      ),
      /** Snags that are not closed. */
      snags: z.array(
        z.object({
          id: z.uuid(),
          number: z.number().int(),
          title: z.string(),
          status: z.enum(SITE_ITEM_STATUSES),
        }),
      ),
      /** Tasks of the schedule that are under way or about to start, in the plan's order. */
      tasks: z.array(
        z.object({
          id: z.uuid(),
          name: z.string(),
          startOn: z.iso.date(),
          endOn: z.iso.date(),
          actualStart: z.iso.date().nullable(),
          actualEnd: z.iso.date().nullable(),
        }),
      ),
      /** Inspections that are being filled in, with their points. */
      inspections: z.array(
        z.object({
          id: z.uuid(),
          title: z.string(),
          points: z.array(
            z.object({
              id: z.uuid(),
              point: z.string(),
              result: z.enum(INSPECTION_RESULTS).nullable(),
              note: z.string().nullable(),
            }),
          ),
        }),
      ),
    }),
  ),
});
const packQuery = z.object({
  /** A project to include although the caller is not on its team (for someone who sees every project). */
  project: z.uuid().optional(),
});

/**
 * Everything a phone on site needs for the day, in one answer (PRD M13 "offline PWA"; Phase 5 S9; P5-Q14): the
 * projects the caller is on, and for each today's log, attendance, open snags, open inspections and the tasks
 * that are under way or about to start. The phone
 * keeps it, works on it without a signal, and sends what was entered through the ordinary site endpoints, which
 * are safe to be sent twice. Read only.
 */
@ApiTags("site")
@Controller("site-pack")
export class SitePackController {
  constructor(@Inject(TenantDb) private readonly tdb: TenantDb) {}

  @RequirePermissions("site.read")
  @Get()
  @ApiZodResponse(200, pack)
  async get(
    @Query(new ZodValidationPipe(packQuery)) q: z.infer<typeof packQuery>,
  ): Promise<z.infer<typeof pack>> {
    const ctx = requestContext.require();
    const tenantId = requestContext.requireTenant().id;
    const userId = ctx.principal?.userId ?? null;
    const has = (permission: string): boolean => ctx.permissions?.has(permission) ?? false;
    const canWrite = has("site.write");
    const canProgress = has("schedule.progress");
    return this.tdb.run(async (tx) => {
      const { timezone } = await crmSettings(tx, tenantId);
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date());
      const tenant = await tx.tenants.findUnique({
        where: { id: tenantId },
        select: { base_currency: true },
      });
      const currency = (tenant?.base_currency ?? "").trim();
      const mine = userId ? await findProjects(tx, { memberUserId: userId, limit: PACK_PROJECTS_MAX }) : [];
      // One more, asked for by name: only if the caller can see it.
      const asked =
        q.project && !mine.some((p) => p.id === q.project)
          ? await findProjects(tx, {
              id: q.project,
              ...(has("projects.read_all") || !userId ? {} : { memberUserId: userId }),
            })
          : [];
      const projects = [...asked, ...mine].slice(0, PACK_PROJECTS_MAX);
      const ahead = new Date(`${today}T00:00:00Z`);
      ahead.setUTCDate(ahead.getUTCDate() + PACK_TASK_DAYS_AHEAD);
      const soon = ahead.toISOString().slice(0, 10);
      const rate = (minor: number | null): string | null =>
        !canWrite || minor === null ? null : moneyToFixed(money(BigInt(minor), currency));
      const out: z.infer<typeof pack>["projects"] = [];
      for (const project of projects) {
        const [log] = await findSiteLogs(tx, { projectId: project.id, date: today });
        const sheet = await findAttendance(tx, { projectId: project.id, date: today });
        const listed = new Set(sheet.map((w) => w.name.trim().toLowerCase()));
        const snags = (await findSiteItems(tx, { projectId: project.id, kind: "snag" })).filter(
          (s) => s.status !== "closed",
        );
        const open = (await findInspections(tx, { projectId: project.id })).filter(
          (i) => i.status === "open",
        );
        const inspections: z.infer<typeof pack>["projects"][number]["inspections"] = [];
        for (const summary of open.slice(0, 5)) {
          const [full] = await findInspections(tx, { id: summary.id });
          if (full)
            inspections.push({
              id: full.id,
              title: full.title,
              points: full.points.map((p) => ({ id: p.id, point: p.point, result: p.result, note: p.note })),
            });
        }
        const tasks = has("schedule.read")
          ? (await findSchedule(tx, project.id)).tasks.filter(
              (task) => task.actualEnd === null && (task.actualStart !== null || task.startOn <= soon),
            )
          : [];
        out.push({
          id: project.id,
          name: project.name,
          log: log ? { workDone: log.workDone, problems: log.problems, planNext: log.planNext } : null,
          photos: log?.photos ?? 0,
          attendance: sheet.map((w) => ({
            name: w.name,
            trade: w.trade,
            status: w.status,
            dailyRate: rate(w.dailyRateMinor),
            note: w.note,
          })),
          known: canWrite
            ? (await knownWorkers(tx, { projectId: project.id, before: today }))
                .filter((w) => !listed.has(w.name.trim().toLowerCase()))
                .map((w) => ({ name: w.name, trade: w.trade, dailyRate: rate(w.dailyRateMinor) }))
            : [],
          snags: snags
            .slice(0, 50)
            .map((s) => ({ id: s.id, number: s.seq, title: s.title, status: s.status })),
          tasks: tasks.slice(0, PACK_TASKS_MAX).map((task) => ({
            id: task.id,
            name: task.name,
            startOn: task.startOn,
            endOn: task.endOn,
            actualStart: task.actualStart,
            actualEnd: task.actualEnd,
          })),
          inspections,
        });
      }
      return { today, currency, canWrite, canProgress, projects: out };
    });
  }
}
