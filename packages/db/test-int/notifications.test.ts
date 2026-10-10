import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/client.js";
import {
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  notifyLeadAssigned,
  notifyQuotaWarning,
  unreadNotifications,
} from "../src/notifications.js";
import { raiseReminders } from "../src/sla.js";
import { urls } from "./env.js";

const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
const T1 = randomUUID();
const T2 = randomUUID();
/** Asha sells, Ravi manages (hands out leads, looks after settings), Meena designs, Kumar managed but has left. */
let asha = "";
let ravi = "";
let meena = "";
let kumar = "";

const one = async (sql: string, params: unknown[]): Promise<string> =>
  (await pool.query(`${sql} RETURNING id`, params)).rows[0].id as string;
const lead = (name: string, owner: string | null, due = "NULL"): Promise<string> =>
  one(`INSERT INTO app.leads(tenant_id,name,owner_user_id,first_response_due_at) VALUES ($1,$2,$3,${due})`, [
    T1,
    name,
    owner,
  ]);
const followUp = (
  on: { lead?: string; project?: string },
  assignee: string | null,
  due = "now() - interval '5 minutes'",
): Promise<string> =>
  one(
    `INSERT INTO app.activities(tenant_id,lead_id,project_id,kind,due_at,assignee_user_id) VALUES ($1,$2,$3,'site_visit',${due},$4)`,
    [T1, on.lead ?? null, on.project ?? null, assignee],
  );
const mine = (userId: string, tenant = T1) =>
  db.withTenant(tenant, (tx) => listNotifications(tx, { userId }));
const sweep = () => db.withTenant(T1, (tx) => raiseReminders(tx, { followUpLeadMinutes: 15 }));

beforeAll(async () => {
  const tag = randomUUID().slice(0, 6);
  for (const [id, slug] of [
    [T1, `ntf-a-${tag}`],
    [T2, `ntf-b-${tag}`],
  ] as const) {
    await pool.query(
      "INSERT INTO platform.tenants(id,slug,name,region,base_currency,default_locale,length_unit,area_unit,timezone) VALUES ($1,$2,$2,'IN','INR','en','mm','sqm','Asia/Kolkata')",
      [id, slug],
    );
  }
  const user = (name: string): Promise<string> =>
    one("INSERT INTO platform.users(email,display_name) VALUES ($1,$2)", [
      `${name.toLowerCase()}-${tag}@ntf.example`,
      name,
    ]);
  const role = async (tenant: string, key: string, permissions: string[]): Promise<string> => {
    const id = await one("INSERT INTO app.roles(tenant_id,key,name) VALUES ($1,$2,$2)", [tenant, key]);
    for (const p of permissions)
      await pool.query("INSERT INTO app.role_permissions(tenant_id,role_id,permission) VALUES ($1,$2,$3)", [
        tenant,
        id,
        p,
      ]);
    return id;
  };
  const join = (tenant: string, userId: string, roleId: string, status = "active") =>
    pool.query("INSERT INTO app.memberships(tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4)", [
      tenant,
      userId,
      roleId,
      status,
    ]);
  asha = await user("Asha");
  ravi = await user("Ravi");
  meena = await user("Meena");
  kumar = await user("Kumar");
  const sales = await role(T1, "sales", ["leads.read", "leads.write"]);
  const manager = await role(T1, "manager", ["leads.read", "leads.assign", "tenant.settings.update"]);
  const designer = await role(T1, "designer", ["projects.read"]);
  await join(T1, asha, sales);
  await join(T1, ravi, manager);
  await join(T1, meena, designer);
  await join(T1, kumar, manager, "disabled");
  // Ravi also manages the other workspace: nothing from T1 may show up there.
  await join(T2, ravi, await role(T2, "manager", ["leads.assign", "tenant.settings.update"]));
});

afterAll(async () => {
  await db.close();
  await pool.end();
});

describe("reminders reach people", () => {
  it("tells the person who has to do a follow-up, filed under the project when there is one", async () => {
    const onLead = await lead("Anitha Kumar", asha);
    const client = await one("INSERT INTO app.clients(tenant_id,name) VALUES ($1,'Anitha Kumar')", [T1]);
    const project = await one(
      "INSERT INTO app.projects(tenant_id,name,client_id) VALUES ($1,'Adyar 3BHK',$2)",
      [T1, client],
    );
    const call = await followUp({ lead: onLead }, asha);
    const visit = await followUp({ lead: onLead, project }, meena, "now() + interval '10 minutes'");
    await followUp({ lead: onLead }, asha, "now() + interval '3 hours'"); // not due yet
    await followUp({ lead: onLead }, null); // nobody to tell

    expect((await sweep()).followUps).toBe(3);
    expect(await mine(asha)).toMatchObject([
      {
        kind: "follow_up_due",
        subject: "Anitha Kumar",
        leadId: onLead,
        projectId: null,
        activityId: call,
        activityKind: "site_visit",
        readAt: null,
      },
    ]);
    const [forMeena] = await mine(meena);
    expect(forMeena).toMatchObject({ subject: "Adyar 3BHK", leadId: onLead, projectId: project });
    expect(forMeena?.activityId).toBe(visit);
    expect(Math.abs((forMeena?.dueAt?.getTime() ?? 0) - Date.now() - 10 * 60_000)).toBeLessThan(60_000);

    // A second sweep raises nothing again.
    expect((await sweep()).followUps).toBe(0);
    expect(await mine(asha)).toHaveLength(1);

    // A deleted project lets go of the shared history first: the notification stays, pointing at the lead.
    await pool.query("DELETE FROM app.projects WHERE id=$1", [project]);
    expect(await mine(meena)).toMatchObject([{ leadId: onLead, projectId: null, activityId: visit }]);
    // What a notification is about goes, and so does the notification.
    await pool.query("DELETE FROM app.activities WHERE id=$1", [visit]);
    expect(await mine(meena)).toEqual([]);
    await pool.query("DELETE FROM app.leads WHERE id=$1", [onLead]);
    expect(await mine(asha)).toEqual([]);
  });

  it("tells the owner of an unanswered lead, or those who hand out leads when it has no owner", async () => {
    const owned = await lead("Owned Lead", asha, "now() - interval '1 minute'");
    const unowned = await lead("Walk-in Lead", null, "now() - interval '1 minute'");
    await lead("Still In Time", asha, "now() + interval '1 hour'");

    expect((await sweep()).firstResponses).toBe(2);
    expect(await mine(asha)).toMatchObject([
      { kind: "first_response_overdue", subject: "Owned Lead", leadId: owned, activityId: null },
    ]);
    // Ravi may hand out leads. Kumar could too, but his membership is not active; Meena cannot.
    expect(await mine(ravi)).toMatchObject([
      { kind: "first_response_overdue", subject: "Walk-in Lead", leadId: unowned },
    ]);
    expect((await mine(ravi))[0]?.dueAt).toBeInstanceOf(Date);
    expect(await mine(kumar)).toEqual([]);
    expect(await mine(meena)).toEqual([]);
    expect(await mine(ravi, T2)).toEqual([]);
    await pool.query("DELETE FROM app.leads WHERE id = ANY($1)", [[owned, unowned]]);
  });
});

describe("the inbox", () => {
  it("lists a person's own notifications newest first, counts and marks them read", async () => {
    const ids: string[] = [];
    for (const [i, name] of ["First", "Second", "Third"].entries()) {
      const id = await lead(`${name} Lead`, asha);
      ids.push(id);
      expect(
        await db.withTenant(T1, (tx) => notifyLeadAssigned(tx, { leadId: id, userId: asha, byUserId: ravi })),
      ).toBe(true);
      await pool.query(
        "UPDATE app.notifications SET created_at = now() - make_interval(mins => $2) WHERE lead_id=$1",
        [id, 10 - i],
      );
    }
    // Taking a lead yourself is not news, and a lead that does not exist tells nobody.
    const [third] = ids.slice(-1);
    expect(
      await db.withTenant(T1, (tx) =>
        notifyLeadAssigned(tx, { leadId: third ?? "", userId: asha, byUserId: asha }),
      ),
    ).toBe(false);
    expect(
      await db.withTenant(T1, (tx) =>
        notifyLeadAssigned(tx, { leadId: randomUUID(), userId: asha, byUserId: null }),
      ),
    ).toBe(false);

    const all = await mine(asha);
    expect(all.map((n) => n.subject)).toEqual(["Third Lead", "Second Lead", "First Lead"]);
    expect(all.every((n) => n.kind === "lead_assigned" && n.readAt === null)).toBe(true);
    const [newest, middle] = all;
    if (!newest || !middle) throw new Error("expected three notifications");
    const page = await db.withTenant(T1, (tx) =>
      listNotifications(tx, { userId: asha, limit: 1, before: { at: newest.createdAtExact, id: newest.id } }),
    );
    expect(page.map((n) => n.subject)).toEqual(["Second Lead"]);
    await expect(
      db.withTenant(T1, (tx) =>
        listNotifications(tx, { userId: asha, before: { at: "yesterday", id: newest.id } }),
      ),
    ).rejects.toThrow(/page boundary/);
    expect(await db.withTenant(T1, (tx) => unreadNotifications(tx, asha))).toBe(3);
    expect(await db.withTenant(T1, (tx) => unreadNotifications(tx, ravi))).toBe(0);

    // Nobody marks another person's notification, in this workspace or from another one.
    expect(
      await db.withTenant(T1, (tx) => markNotificationRead(tx, { userId: ravi, id: newest.id })),
    ).toBeNull();
    expect(
      await db.withTenant(T2, (tx) => markNotificationRead(tx, { userId: asha, id: newest.id })),
    ).toBeNull();
    const read = await db.withTenant(T1, (tx) => markNotificationRead(tx, { userId: asha, id: newest.id }));
    expect(read?.readAt).toBeInstanceOf(Date);
    const again = await db.withTenant(T1, (tx) => markNotificationRead(tx, { userId: asha, id: newest.id }));
    expect(again?.readAt).toEqual(read?.readAt);
    const unread = await db.withTenant(T1, (tx) => listNotifications(tx, { userId: asha, unreadOnly: true }));
    expect(unread.map((n) => n.subject)).toEqual(["Second Lead", "First Lead"]);

    expect(await db.withTenant(T1, (tx) => markAllNotificationsRead(tx, asha))).toBe(2);
    expect(await db.withTenant(T1, (tx) => markAllNotificationsRead(tx, asha))).toBe(0);
    expect(await db.withTenant(T1, (tx) => unreadNotifications(tx, asha))).toBe(0);
    await pool.query("DELETE FROM app.leads WHERE id = ANY($1)", [ids]);
  });

  it("tells the people who look after the settings when an allowance runs low", async () => {
    expect(
      await db.withTenant(T1, (tx) =>
        notifyQuotaWarning(tx, { scope: "maps", key: "tiles", used: 1600, cap: 2000 }),
      ),
    ).toBe(1);
    expect(await mine(ravi)).toMatchObject([
      { kind: "quota_warning", subject: "maps:tiles", used: 1600, cap: 2000, leadId: null },
    ]);
    expect(await mine(asha)).toEqual([]);
    expect(await mine(kumar)).toEqual([]);
    expect(await mine(ravi, T2)).toEqual([]);
  });

  it("pages through notifications written in the same instant without losing any", async () => {
    await pool.query(
      "INSERT INTO app.notifications(tenant_id,user_id,kind,subject) SELECT $1,$2,'quota_warning','maps:tiles' FROM generate_series(1,5)",
      [T1, meena],
    );
    const seen: string[] = [];
    let before: { at: string; id: string } | undefined;
    for (let pages = 0; pages < 5; pages++) {
      const rows = await db.withTenant(T1, (tx) =>
        listNotifications(tx, { userId: meena, limit: 2, ...(before ? { before } : {}) }),
      );
      seen.push(...rows.map((n) => n.id));
      const last = rows.at(-1);
      if (!last || rows.length < 2) break;
      before = { at: last.createdAtExact, id: last.id };
    }
    expect(new Set(seen).size).toBe(5);
    expect(seen).toHaveLength(5);
    await pool.query("DELETE FROM app.notifications WHERE user_id=$1", [meena]);
  });

  it("refuses a notification that does not say what it is about", async () => {
    await expect(
      pool.query(
        "INSERT INTO app.notifications(tenant_id,user_id,kind,subject) VALUES ($1,$2,'follow_up_due','x')",
        [T1, asha],
      ),
    ).rejects.toThrow(/notifications_follow_up/);
    await expect(
      pool.query(
        "INSERT INTO app.notifications(tenant_id,user_id,kind,subject) VALUES ($1,$2,'lead_assigned','x')",
        [T1, asha],
      ),
    ).rejects.toThrow(/notifications_lead/);
    await expect(
      pool.query(
        "INSERT INTO app.notifications(tenant_id,user_id,kind,subject) VALUES ($1,$2,'quota_warning','x')",
        [T2, asha],
      ),
    ).rejects.toThrow(/foreign key/);
  });
});
