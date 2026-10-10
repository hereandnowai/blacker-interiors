import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/client.js";
import {
  createMessageTemplate,
  deleteMessageTemplate,
  getMessageTemplates,
  updateMessageTemplate,
  type MessageTemplateRow,
} from "../src/message-templates.js";
import { urls } from "./env.js";

const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
const T1 = randomUUID();
const T2 = randomUUID();

const list = (tenant = T1, activeOnly = false) =>
  db.withTenant(tenant, (tx) => getMessageTemplates(tx, tenant, { activeOnly }));
const isRow = (r: unknown): r is MessageTemplateRow => typeof r === "object" && r !== null;

beforeAll(async () => {
  const tag = randomUUID().slice(0, 6);
  for (const [id, slug] of [
    [T1, `tpl-a-${tag}`],
    [T2, `tpl-b-${tag}`],
  ] as const) {
    await pool.query(
      "INSERT INTO platform.tenants(id,slug,name,region,base_currency,default_locale,length_unit,area_unit,timezone) VALUES ($1,$2,$2,'IN','INR','en','mm','sqm','Asia/Kolkata')",
      [id, slug],
    );
  }
});

afterAll(async () => {
  await db.close();
  await pool.end();
});

describe("message templates", () => {
  it("gives a workspace the built-in templates once, with no wording of its own", async () => {
    const first = await list();
    expect(first.map((t) => [t.key, t.name, t.bodies, t.active, t.position, t.channel])).toEqual([
      ["hello", null, {}, true, 0, "whatsapp"],
      ["site_visit", null, {}, true, 1, "whatsapp"],
      ["follow_up", null, {}, true, 2, "whatsapp"],
    ]);
    expect((await list()).map((t) => t.id)).toEqual(first.map((t) => t.id));
    expect(await list(T2)).toHaveLength(3);
    const ids = new Set([...first, ...(await list(T2))].map((t) => t.id));
    expect(ids.size).toBe(6);
  });

  it("adds a template of the workspace's own, which needs a name and a text", async () => {
    const made = await db.withTenant(T1, (tx) =>
      createMessageTemplate(tx, {
        tenantId: T1,
        name: "Festival greeting",
        bodies: { en: "Happy Pongal, {name}!", ta: "இனிய பொங்கல் வாழ்த்துக்கள், {name}!", ar: null },
        userId: null,
      }),
    );
    expect(made).toMatchObject({
      key: null,
      name: "Festival greeting",
      bodies: { en: "Happy Pongal, {name}!", ta: "இனிய பொங்கல் வாழ்த்துக்கள், {name}!" },
      active: true,
      position: 3,
    });
    expect(
      await db.withTenant(T1, (tx) =>
        createMessageTemplate(tx, { tenantId: T1, name: "Empty", bodies: { en: null }, userId: null }),
      ),
    ).toBe("text_required");
    expect((await list()).map((t) => t.name ?? t.key)).toEqual([
      "hello",
      "site_visit",
      "follow_up",
      "Festival greeting",
    ]);
    expect(await list(T2)).toHaveLength(3);
    // The database itself refuses a template with nothing to say, and a second copy of a built-in one.
    await expect(
      pool.query("INSERT INTO app.message_templates(tenant_id,name) VALUES ($1,'Nothing')", [T1]),
    ).rejects.toThrow(/message_templates_own_text/);
    await expect(
      pool.query("INSERT INTO app.message_templates(tenant_id,key) VALUES ($1,'hello')", [T1]),
    ).rejects.toThrow(/message_templates_builtin_idx/);
  });

  it("changes wording language by language, and puts a built-in one back", async () => {
    const [hello] = await list();
    const custom = (await list()).find((t) => t.key === null);
    if (!hello || !custom) throw new Error("expected templates");
    const update = (o: Parameters<typeof updateMessageTemplate>[1], tenant = T1) =>
      db.withTenant(tenant, (tx) => updateMessageTemplate(tx, o));

    const renamed = await update({
      id: hello.id,
      name: "Welcome",
      bodies: { en: "Hi {name}", ta: "வணக்கம் {name}" },
    });
    expect(renamed).toMatchObject({
      key: "hello",
      name: "Welcome",
      bodies: { en: "Hi {name}", ta: "வணக்கம் {name}" },
    });
    // One language cleared, the other kept; the name back to the built-in one.
    const back = await update({ id: hello.id, name: null, bodies: { en: null } });
    expect(back).toMatchObject({ name: null, bodies: { ta: "வணக்கம் {name}" } });
    expect(isRow(back) && "en" in back.bodies).toBe(false);
    expect(await update({ id: hello.id, bodies: { ta: null } })).toMatchObject({ bodies: {} });

    expect(await update({ id: custom.id, name: null })).toBe("name_required");
    expect(await update({ id: custom.id, bodies: { en: null, ta: null } })).toBe("text_required");
    expect(await update({ id: custom.id, bodies: { en: null } })).toMatchObject({
      bodies: { ta: "இனிய பொங்கல் வாழ்த்துக்கள், {name}!" },
    });
    expect(await update({ id: custom.id, active: false })).toMatchObject({
      active: false,
      name: "Festival greeting",
    });
    expect((await list(T1, true)).map((t) => t.key)).toEqual(["hello", "site_visit", "follow_up"]);
    expect(await list()).toHaveLength(4);

    // Another workspace cannot reach it.
    expect(await update({ id: custom.id, active: true }, T2)).toBe("not_found");
    expect(await update({ id: randomUUID(), active: true })).toBe("not_found");
  });

  it("deletes a workspace's own template, never a built-in one", async () => {
    const all = await list();
    const hello = all.find((t) => t.key === "hello");
    const custom = all.find((t) => t.key === null);
    if (!hello || !custom) throw new Error("expected templates");
    const remove = (id: string, tenant = T1) => db.withTenant(tenant, (tx) => deleteMessageTemplate(tx, id));
    expect(await remove(custom.id, T2)).toBe("not_found");
    expect(await remove(hello.id)).toBe("builtin");
    expect(await remove(custom.id)).toBe("deleted");
    expect(await remove(custom.id)).toBe("not_found");
    expect((await list()).map((t) => t.key)).toEqual(["hello", "site_visit", "follow_up"]);
  });

  it("ignores stored text that is not a language with a text", async () => {
    const [hello] = await list();
    await pool.query("UPDATE app.message_templates SET bodies = $2 WHERE id = $1", [
      hello?.id,
      JSON.stringify({ en: "  ", fr: "Bonjour", ta: 5, ar: "مرحبا {name}" }),
    ]);
    expect((await list())[0]?.bodies).toEqual({ ar: "مرحبا {name}" });
  });
});
