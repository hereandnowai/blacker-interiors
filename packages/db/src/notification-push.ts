import { assertUuid, type TenantTx } from "./client.js";
import { toDelivery, type DeliveryRow, type NotificationDelivery } from "./notification-email.js";

/**
 * Web push: the browsers a person has let show notifications, and the notifications on their way to them (PRD M15,
 * Phase 1 S9 part 3b). Row-level security scopes every query to the tenant; a person only ever adds, sees and
 * removes their own subscriptions, which every function here enforces through `userId`.
 */
export interface PushDevice {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** A person keeps at most this many browsers; adding another forgets the one used least recently. */
export const MAX_PUSH_DEVICES = 10;

/** How many of the person's browsers are subscribed. */
export function countPushSubscriptions(tx: TenantTx, userId: string): Promise<number> {
  assertUuid(userId, "user id");
  return tx.push_subscriptions.count({ where: { user_id: userId } });
}

/**
 * Remembers a browser for the person. Subscribing the same browser again only refreshes its keys. The caller has
 * checked that the address belongs to a known push service.
 */
export async function savePushSubscription(
  tx: TenantTx,
  o: {
    tenantId: string;
    userId: string;
    endpoint: string;
    p256dh: string;
    auth: string;
    userAgent?: string | null;
  },
): Promise<{ id: string }> {
  assertUuid(o.tenantId);
  assertUuid(o.userId, "user id");
  const userAgent = o.userAgent ? o.userAgent.slice(0, 300) : null;
  const row = await tx.push_subscriptions.upsert({
    where: {
      tenant_id_user_id_endpoint: { tenant_id: o.tenantId, user_id: o.userId, endpoint: o.endpoint },
    },
    update: { p256dh: o.p256dh, auth: o.auth, user_agent: userAgent },
    create: {
      tenant_id: o.tenantId,
      user_id: o.userId,
      endpoint: o.endpoint,
      p256dh: o.p256dh,
      auth: o.auth,
      user_agent: userAgent,
      created_by: o.userId,
    },
    select: { id: true },
  });
  await tx.$executeRaw`
    DELETE FROM app.push_subscriptions
     WHERE user_id = ${o.userId}::uuid
       AND id NOT IN (SELECT id FROM app.push_subscriptions
                       WHERE user_id = ${o.userId}::uuid
                       ORDER BY (id = ${row.id}::uuid) DESC, coalesce(last_used_at, created_at) DESC, id
                       LIMIT ${MAX_PUSH_DEVICES}::int)`;
  return row;
}

/** Forgets one of the person's browsers; returns whether it was known. */
export async function removePushSubscription(
  tx: TenantTx,
  o: { userId: string; endpoint: string },
): Promise<boolean> {
  assertUuid(o.userId, "user id");
  const gone = await tx.push_subscriptions.deleteMany({ where: { user_id: o.userId, endpoint: o.endpoint } });
  return gone.count > 0;
}

/** A notification the worker has claimed for pushing, with the browsers of its reader. */
export interface NotificationPushJob extends NotificationDelivery {
  devices: PushDevice[];
}

/** A push shows on a screen now or not at all: after this long it is not sent any more. */
export const PUSH_MAX_AGE_MINUTES = 60;

/**
 * Settles what will not be pushed (too old, switched off by its reader, reader no longer active, no browser
 * subscribed, or left half-done by a worker that died) and claims up to `limit` of the rest, oldest first, with the
 * browsers to push to. Rows claimed here are locked against a second worker until this transaction ends, and marked
 * `sending` afterwards.
 */
export async function claimNotificationPushes(
  tx: TenantTx,
  o: { limit: number },
): Promise<NotificationPushJob[]> {
  if (!Number.isInteger(o.limit) || o.limit < 1 || o.limit > 200)
    throw new Error("claimNotificationPushes: the limit must be between 1 and 200");
  await tx.$executeRaw`
    UPDATE app.notifications SET push_state = 'failed', push_note = 'interrupted'
     WHERE push_state = 'sending' AND push_claimed_at < now() - interval '10 minutes'`;
  await tx.$executeRaw`
    UPDATE app.notifications SET push_state = 'skipped', push_note = 'expired'
     WHERE push_state = 'pending'
       AND created_at < now() - make_interval(mins => ${PUSH_MAX_AGE_MINUTES}::int)`;
  await tx.$executeRaw`
    UPDATE app.notifications n SET push_state = 'skipped', push_note = 'preference'
     WHERE n.push_state = 'pending'
       AND EXISTS (SELECT 1 FROM app.notification_preferences p
                    WHERE p.tenant_id = n.tenant_id AND p.user_id = n.user_id AND p.kind = n.kind AND NOT p.push)`;
  await tx.$executeRaw`
    UPDATE app.notifications n SET push_state = 'skipped', push_note = 'inactive'
     WHERE n.push_state = 'pending'
       AND NOT EXISTS (SELECT 1 FROM app.memberships m JOIN platform.users u ON u.id = m.user_id
                        WHERE m.tenant_id = n.tenant_id AND m.user_id = n.user_id
                          AND m.status = 'active' AND u.status = 'active')`;
  await tx.$executeRaw`
    UPDATE app.notifications n SET push_state = 'skipped', push_note = 'no_device'
     WHERE n.push_state = 'pending'
       AND NOT EXISTS (SELECT 1 FROM app.push_subscriptions s
                        WHERE s.tenant_id = n.tenant_id AND s.user_id = n.user_id)`;
  const rows = await tx.$queryRaw<(DeliveryRow & { devices: PushDevice[] })[]>`
    WITH picked AS (
      SELECT n.id FROM app.notifications n
       WHERE n.push_state = 'pending'
       ORDER BY n.created_at, n.id
       LIMIT ${o.limit}
         FOR UPDATE SKIP LOCKED),
    claimed AS (
      UPDATE app.notifications n SET push_state = 'sending', push_claimed_at = now()
        FROM picked WHERE n.id = picked.id
      RETURNING n.id, n.tenant_id, n.user_id, n.kind, n.subject, n.lead_id, n.project_id, n.detail, n.created_at)
    SELECT c.id, c.kind, c.subject, c.lead_id, c.project_id, c.detail,
           u.email, u.display_name, u.preferred_locale,
           t.name AS tenant_name, t.slug AS tenant_slug, t.timezone, t.default_locale,
           (SELECT coalesce(jsonb_agg(jsonb_build_object(
                     'id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth) ORDER BY s.id), '[]'::jsonb)
              FROM app.push_subscriptions s
             WHERE s.tenant_id = c.tenant_id AND s.user_id = c.user_id) AS devices
      FROM claimed c
      JOIN platform.users u ON u.id = c.user_id
      JOIN platform.tenants t ON t.id = c.tenant_id
     ORDER BY c.created_at, c.id`;
  return rows.map((r) => ({ ...toDelivery(r), devices: r.devices }));
}

/**
 * Records how a claimed push ended, forgets the browsers whose subscription is gone and notes which ones took the
 * message. Only a row that is still `sending` changes.
 */
export async function finishNotificationPush(
  tx: TenantTx,
  o: { id: string; outcome: "sent" | "failed"; note?: string; delivered?: string[]; gone?: string[] },
): Promise<void> {
  assertUuid(o.id, "notification id");
  for (const id of [...(o.delivered ?? []), ...(o.gone ?? [])]) assertUuid(id, "subscription id");
  const note = o.note ? o.note.slice(0, 200) : null;
  if (o.gone && o.gone.length > 0) await tx.push_subscriptions.deleteMany({ where: { id: { in: o.gone } } });
  if (o.delivered && o.delivered.length > 0) {
    await tx.push_subscriptions.updateMany({
      where: { id: { in: o.delivered } },
      data: { last_used_at: new Date() },
    });
  }
  if (o.outcome === "sent") {
    await tx.$executeRaw`
      UPDATE app.notifications SET push_state = 'sent', pushed_at = now(), push_note = ${note}
       WHERE id = ${o.id}::uuid AND push_state = 'sending'`;
    return;
  }
  await tx.$executeRaw`
    UPDATE app.notifications SET push_state = 'failed', push_note = ${note}
     WHERE id = ${o.id}::uuid AND push_state = 'sending'`;
}
