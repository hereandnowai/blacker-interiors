import {
  BadRequestException,
  ConflictException,
  Controller,
  Delete,
  Get,
  Headers,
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
  countPushSubscriptions,
  markNotificationRead,
  notificationPreferences,
  removePushSubscription,
  saveNotificationPreferences,
  savePushSubscription,
  unreadNotifications,
  type NotificationRow,
  type TenantTx,
} from "@designos/db";
import { DEFAULT_PUSH_HOSTS, whyNotSubscription } from "@designos/integrations-push";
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
  pushSubscriptionBody,
  pushSubscriptionResponse,
  pushUnsubscribeBody,
  pushUnsubscribeResponse,
  readAllResponse,
  unreadCount,
  type NotificationQuery,
  type NotificationResponse,
  type PreferencesBody,
  type PushSubscriptionBody,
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
  quoteId: n.quoteId,
  decision: n.decision,
  note: n.note,
  invoiceId: n.invoiceId,
  dueDate: n.dueDate,
  stage: n.stage,
  contractId: n.contractId,
  productionOrderId: n.productionOrderId,
  designId: n.designId,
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

  /** The installation's side of web push: on or off, and the key a browser subscribes with. */
  private pushSettings(): { available: boolean; publicKey: string | null } {
    if (this.env.PUSH_PROVIDER === "off") return { available: false, publicKey: null };
    // The mock has no real key: a browser cannot subscribe with it, which is what development and tests want.
    return { available: true, publicKey: this.env.VAPID_PUBLIC_KEY ?? null };
  }

  private async preferencesOf(tx: TenantTx, userId: string): Promise<z.infer<typeof preferencesResponse>> {
    return {
      items: await notificationPreferences(tx, userId),
      emailAvailable: this.env.EMAIL_PROVIDER !== "off",
      push: { ...this.pushSettings(), devices: await countPushSubscriptions(tx, userId) },
    };
  }

  /** What the caller wants to be told by e-mail and push, kind by kind. */
  @Get("preferences")
  @ApiZodResponse(200, preferencesResponse)
  preferences(): Promise<z.infer<typeof preferencesResponse>> {
    const userId = this.userId();
    return this.tdb.run((tx) => this.preferencesOf(tx, userId));
  }

  @AuditEntity({ type: "notification_preferences", captureResult: true })
  @Put("preferences")
  @ApiZodBody(preferencesBody)
  @ApiZodResponse(200, preferencesResponse)
  savePreferences(
    @ZodBody(preferencesBody) body: PreferencesBody,
  ): Promise<z.infer<typeof preferencesResponse>> {
    const userId = this.userId();
    const tenantId = requestContext.requireTenant().id;
    const items = body.items.map((i) => ({
      kind: i.kind,
      ...(i.email !== undefined ? { email: i.email } : {}),
      ...(i.push !== undefined ? { push: i.push } : {}),
    }));
    return this.tdb.run(async (tx) => {
      await saveNotificationPreferences(tx, { tenantId, userId, items });
      return this.preferencesOf(tx, userId);
    });
  }

  /**
   * Lets one of the caller's browsers receive push notifications. The address must belong to a known push service:
   * the worker posts to it from inside the installation's network.
   */
  @AuditEntity({ type: "push_subscription" })
  @Post("push-subscriptions")
  @ApiZodBody(pushSubscriptionBody)
  @ApiZodResponse(201, pushSubscriptionResponse, "Created")
  async subscribe(
    @ZodBody(pushSubscriptionBody) body: PushSubscriptionBody,
    @Headers("user-agent") userAgent?: string,
  ): Promise<z.infer<typeof pushSubscriptionResponse>> {
    if (!this.pushSettings().available) {
      throw new ConflictException({
        code: "push_off",
        message: "Web push is not set up for this installation",
      });
    }
    const allowed = this.env.PUSH_ALLOWED_HOSTS.length > 0 ? this.env.PUSH_ALLOWED_HOSTS : DEFAULT_PUSH_HOSTS;
    const wrong = whyNotSubscription(body, allowed);
    if (wrong) {
      throw new BadRequestException({ code: "invalid_subscription", message: wrong });
    }
    const userId = this.userId();
    const tenantId = requestContext.requireTenant().id;
    return this.tdb.run(async (tx) => {
      const row = await savePushSubscription(tx, { tenantId, userId, ...body, userAgent: userAgent ?? null });
      return { id: row.id, devices: await countPushSubscriptions(tx, userId) };
    });
  }

  /** Forgets one of the caller's browsers (the caller's own only; an unknown address is not an error). */
  @AuditEntity({ type: "push_subscription" })
  @Delete("push-subscriptions")
  @HttpCode(200)
  @ApiZodBody(pushUnsubscribeBody)
  @ApiZodResponse(200, pushUnsubscribeResponse)
  unsubscribe(
    @ZodBody(pushUnsubscribeBody) body: z.infer<typeof pushUnsubscribeBody>,
  ): Promise<z.infer<typeof pushUnsubscribeResponse>> {
    const userId = this.userId();
    return this.tdb.run(async (tx) => ({
      removed: await removePushSubscription(tx, { userId, endpoint: body.endpoint }),
      devices: await countPushSubscriptions(tx, userId),
    }));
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
