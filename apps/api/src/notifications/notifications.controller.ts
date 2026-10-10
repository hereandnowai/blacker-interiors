import {
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Env } from "@designos/config";
import {
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  notificationPreferences,
  saveNotificationPreferences,
  unreadNotifications,
  type NotificationRow,
} from "@designos/db";
import { z } from "zod";
import { TenantMember } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import { decodeCursor, encodeCursor } from "../common/cursor.js";
import { ZodValidationPipe } from "../common/zod.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";
import { ENV } from "../tokens.js";
import {
  notificationList,
  notificationQuery,
  notificationResponse,
  preferencesBody,
  preferencesResponse,
  readAllResponse,
  unreadCount,
  type NotificationQuery,
  type NotificationResponse,
  type PreferencesBody,
} from "./notifications.dto.js";

const toResponse = (n: NotificationRow): NotificationResponse => ({
  id: n.id,
  kind: n.kind,
  subject: n.subject,
  leadId: n.leadId,
  projectId: n.projectId,
  activityId: n.activityId,
  activityKind: n.activityKind,
  dueAt: n.dueAt?.toISOString() ?? null,
  used: n.used,
  cap: n.cap,
  readAt: n.readAt?.toISOString() ?? null,
  createdAt: n.createdAt.toISOString(),
});

/**
 * The caller's own notifications (PRD M15, Phase 1 S9). Open to every member of the workspace; nobody reads or marks
 * anyone else's, so there is no permission to grant. Someone else's notification is reported as "not found".
 */
@ApiTags("notifications")
@TenantMember()
@Controller("notifications")
export class NotificationsController {
  constructor(
    @Inject(TenantDb) private readonly tdb: TenantDb,
    @Inject(ENV) private readonly env: Env,
  ) {}

  private userId(): string {
    return requestContext.require().principal?.userId ?? "";
  }

  @Get()
  @ApiZodResponse(200, notificationList)
  async list(
    @Query(new ZodValidationPipe(notificationQuery)) q: NotificationQuery,
  ): Promise<z.infer<typeof notificationList>> {
    const userId = this.userId();
    const before = q.cursor ? decodeCursor(q.cursor) : undefined;
    return this.tdb.run(async (tx) => {
      const rows = await listNotifications(tx, {
        userId,
        unreadOnly: q.show === "unread",
        limit: q.limit + 1,
        ...(before ? { before } : {}),
      });
      const items = rows.slice(0, q.limit);
      const last = items.at(-1);
      const tenant = await tx.tenants.findUnique({
        where: { id: requestContext.requireTenant().id },
        select: { timezone: true },
      });
      if (!tenant) throw new NotFoundException({ code: "not_found", message: "Tenant not found" });
      return {
        items: items.map(toResponse),
        unread: await unreadNotifications(tx, userId),
        nextCursor: rows.length > q.limit && last ? encodeCursor(last.createdAtExact, last.id) : null,
        timezone: tenant.timezone,
      };
    });
  }

  /** What the caller wants to be told by e-mail and push, kind by kind. */
  @Get("preferences")
  @ApiZodResponse(200, preferencesResponse)
  async preferences(): Promise<z.infer<typeof preferencesResponse>> {
    const userId = this.userId();
    return {
      items: await this.tdb.run((tx) => notificationPreferences(tx, userId)),
      emailAvailable: this.env.EMAIL_PROVIDER !== "off",
    };
  }

  @AuditEntity({ type: "notification_preferences", captureResult: true })
  @Put("preferences")
  @ApiZodBody(preferencesBody)
  @ApiZodResponse(200, preferencesResponse)
  async savePreferences(
    @ZodBody(preferencesBody) body: PreferencesBody,
  ): Promise<z.infer<typeof preferencesResponse>> {
    const userId = this.userId();
    const tenantId = requestContext.requireTenant().id;
    const items = body.items.map((i) => ({
      kind: i.kind,
      ...(i.email !== undefined ? { email: i.email } : {}),
      ...(i.push !== undefined ? { push: i.push } : {}),
    }));
    return {
      items: await this.tdb.run((tx) => saveNotificationPreferences(tx, { tenantId, userId, items })),
      emailAvailable: this.env.EMAIL_PROVIDER !== "off",
    };
  }

  /** The number on the bell. */
  @Get("unread-count")
  @ApiZodResponse(200, unreadCount)
  async count(): Promise<z.infer<typeof unreadCount>> {
    const userId = this.userId();
    return { unread: await this.tdb.run((tx) => unreadNotifications(tx, userId)) };
  }

  @AuditEntity({ type: "notification" })
  @Post("read-all")
  @HttpCode(200)
  @ApiZodResponse(200, readAllResponse)
  async readAll(): Promise<z.infer<typeof readAllResponse>> {
    const userId = this.userId();
    return { marked: await this.tdb.run((tx) => markAllNotificationsRead(tx, userId)) };
  }

  @AuditEntity({ type: "notification" })
  @Post(":id/read")
  @HttpCode(200)
  @ApiZodResponse(200, notificationResponse)
  async read(@Param("id", new ZodValidationPipe(z.uuid())) id: string): Promise<NotificationResponse> {
    const userId = this.userId();
    const row = await this.tdb.run((tx) => markNotificationRead(tx, { userId, id }));
    if (!row) throw new NotFoundException({ code: "not_found", message: "Notification not found" });
    return toResponse(row);
  }
}
