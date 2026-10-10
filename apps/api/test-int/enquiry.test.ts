import { solvePowChallenge, type PowChallenge } from "@designos/auth";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { RateLimiter } from "../src/public/rate-limiter.js";
import { RATE_LIMITER } from "../src/tokens.js";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const ADMIN = "admin@test-interiors.example";
const EXEC = "enq-exec@test-interiors.example";
let exec = "";

/** An in-memory limiter, so the suite behaves the same with or without Valkey. */
const counts = new Map<string, number>();
const seen = new Set<string>();
const limiter: RateLimiter = {
  hit: (key, limit) => {
    counts.set(key, (counts.get(key) ?? 0) + 1);
    return Promise.resolve((counts.get(key) ?? 0) <= limit);
  },
  once: (key) => {
    if (seen.has(key)) return Promise.resolve(false);
    seen.add(key);
    return Promise.resolve(true);
  },
};

// Test Interiors is used so that Blacker, which other suites share, keeps its form off.
const staff = (method: "get" | "put", path: string, email: string, tenant = "test-interiors") =>
  h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
const visitor = (method: "get" | "post", path: string, ip = "203.0.113.7", tenant = "test-interiors") =>
  h.http()[method](`/t/${tenant}/public${path}`).set("Host", PLATFORM).set("x-client-ip", ip);
const solved = async (ip = "203.0.113.7"): Promise<string> =>
  solvePowChallenge((await visitor("get", "/enquiry-challenge", ip).expect(200)).body as PowChallenge);
const leadNamed = async (name: string): Promise<Record<string, unknown> | undefined> =>
  (
    await h.pool.query(
      "SELECT l.*, t.slug FROM app.leads l JOIN platform.tenants t ON t.id=l.tenant_id WHERE l.name=$1",
      [name],
    )
  ).rows[0] as Record<string, unknown> | undefined;

beforeAll(async () => {
  h = await startApp({ configure: (b) => b.overrideProvider(RATE_LIMITER).useValue(limiter) });
  exec = await h.addUser(EXEC, "Asha Exec", "test-interiors", "sales_executive");
});

afterAll(async () => {
  await staff("put", "/crm/assignment", ADMIN).send({ rules: [], roundRobin: [] });
  await staff("put", "/crm/capture", ADMIN).send({ enabled: false, embedOrigins: [] });
  await h.close();
});

describe("public enquiry form", () => {
  it("does not exist until the workspace switches it on", async () => {
    await visitor("get", "/enquiry-form").expect(404);
    await visitor("get", "/enquiry-challenge").expect(404);
    await visitor("post", "/enquiries").send({ name: "X", email: "x@example.com", captcha: "x" }).expect(404);
    expect((await staff("get", "/crm/capture", ADMIN).expect(200)).body).toEqual({
      enabled: false,
      embedOrigins: [],
    });
    await staff("get", "/crm/capture", EXEC).expect(403);
    await staff("put", "/crm/capture", EXEC).send({ enabled: true, embedOrigins: [] }).expect(403);
    await staff("put", "/crm/capture", ADMIN)
      .send({ enabled: true, embedOrigins: ["https://www.example.com/contact"] })
      .expect(400);
    const saved = await staff("put", "/crm/capture", ADMIN)
      .send({ enabled: true, embedOrigins: ["https://www.example.ae"] })
      .expect(200);
    expect(saved.body).toEqual({ enabled: true, embedOrigins: ["https://www.example.ae"] });
    await visitor("get", "/enquiry-form", "203.0.113.7", "blacker").expect(404); // each workspace decides for itself
  });

  it("gives a visitor the form's settings and a fresh challenge, and never the key", async () => {
    const res = await visitor("get", "/enquiry-form").expect(200);
    expect(res.body).toEqual({
      workspace: "Test Interiors LLC",
      defaultLocale: "ar",
      embedOrigins: ["https://www.example.ae"],
      marketingConsentVersion: expect.any(String) as string,
    });
    const first = (await visitor("get", "/enquiry-challenge").expect(200)).body as PowChallenge;
    expect(first).toMatchObject({ algorithm: "SHA-256", maxNumber: 50_000 });
    expect(Object.keys(first).sort()).toEqual(["algorithm", "challenge", "maxNumber", "salt", "signature"]);
    const second = (await visitor("get", "/enquiry-challenge").expect(200)).body as PowChallenge;
    expect(second.salt).not.toBe(first.salt);
    // Challenges are rationed per address too, so nobody can make the server sign them without end.
    for (let i = 0; i < 60; i += 1) await visitor("get", "/enquiry-challenge", "192.0.2.200");
    await visitor("get", "/enquiry-challenge", "192.0.2.200").expect(429);
  });

  it("turns an enquiry into a lead: assigned, timed, with the consent on record and an audit event", async () => {
    await staff("put", "/crm/assignment", ADMIN)
      .send({ rules: [], roundRobin: [exec] })
      .expect(200);
    // The proof is fetched before the request is built: supertest binds a request to the server when it is created.
    const proof = await solved();
    const res = await visitor("post", "/enquiries")
      .send({
        name: "Noor Al Hashimi",
        phone: "050 123 9876",
        email: "Noor@Example.ae",
        propertyType: "villa",
        city: "Dubai",
        message: "Full fit-out for a new villa.",
        marketingConsent: true,
        locale: "ar",
        embedded: true,
        captcha: proof,
        website: "",
      })
      .expect(201);
    const lead = await leadNamed("Noor Al Hashimi");
    expect(res.body).toEqual({ id: lead?.id });
    expect(lead).toMatchObject({
      slug: "test-interiors",
      phone: "+971501239876",
      email: "noor@example.ae",
      source: "widget",
      property_type: "villa",
      city: "Dubai",
      notes: "Full fit-out for a new villa.",
      owner_user_id: exec,
      status: "open",
      created_by: null,
    });
    expect(lead?.first_response_due_at).not.toBeNull();
    // The rules gave the lead to someone: they are told, and nobody is named as having done it.
    const told = await h.pool.query(
      "SELECT user_id, kind, subject, created_by FROM app.notifications WHERE lead_id=$1",
      [lead?.id],
    );
    expect(told.rows).toEqual([
      { user_id: exec, kind: "lead_assigned", subject: "Noor Al Hashimi", created_by: null },
    ]);
    const consent = await h.pool.query(
      "SELECT subject_kind, purpose, decision, locale FROM app.consents WHERE subject_ref=$1",
      [`lead:${String(lead?.id)}`],
    );
    expect(consent.rows).toEqual([
      { subject_kind: "visitor", purpose: "marketing_email", decision: "granted", locale: "ar" },
    ]);
    const audit = await h.pool.query(
      "SELECT action, actor_kind, actor_user_id FROM app.audit_events WHERE entity_type='lead' AND entity_id=$1",
      [lead?.id],
    );
    expect(audit.rows).toEqual([
      { action: "POST /public/enquiries", actor_kind: "system", actor_user_id: null },
    ]);
  });

  it("records no marketing consent unless it was given, and calls the plain form a website lead", async () => {
    const proof = await solved();
    await visitor("post", "/enquiries")
      .send({ name: "Plain Enquiry", email: "plain@example.ae", captcha: proof })
      .expect(201);
    const lead = await leadNamed("Plain Enquiry");
    expect(lead).toMatchObject({ source: "website", phone: null });
    const consent = await h.pool.query("SELECT 1 FROM app.consents WHERE subject_ref=$1", [
      `lead:${String(lead?.id)}`,
    ]);
    expect(consent.rowCount).toBe(0);
  });

  it("needs a real, unused proof of work and a way to reach the person", async () => {
    const send = (body: Record<string, unknown>, ip = "198.51.100.9") =>
      visitor("post", "/enquiries", ip).send({ name: "Checks", email: "c@example.ae", ...body });
    const failed = await send({ captcha: "bm90IGEgc29sdXRpb24=" }).expect(400);
    expect(failed.body.error).toMatchObject({ code: "captcha_failed", details: { reason: "malformed" } });
    const proof = await solved("198.51.100.9");
    await send({ captcha: proof }).expect(201);
    const reused = await send({ captcha: proof }).expect(400);
    expect(reused.body.error).toMatchObject({ code: "captcha_failed", details: { reason: "used" } });

    const noContact = await visitor("post", "/enquiries", "198.51.100.9")
      .send({ name: "No contact", captcha: proof })
      .expect(400);
    expect(noContact.body.error.code).toBe("validation_failed");
    const second = await solved("198.51.100.9");
    const badPhone = await send({ phone: "12345", captcha: second }).expect(400);
    expect(badPhone.body.error.code).toBe("invalid_phone");
    await send({ captcha: proof, ownerUserId: exec }).expect(400); // nothing but the form's own fields
    expect(await leadNamed("No contact")).toBeUndefined();
  });

  it("swallows a filled-in trap field without saving anything", async () => {
    const res = await visitor("post", "/enquiries", "198.51.100.20")
      .send({
        name: "Spam Bot",
        email: "bot@example.com",
        website: "https://spam.example",
        captcha: "whatever",
      })
      .expect(201);
    expect(res.body).toEqual({ id: null });
    expect(await leadNamed("Spam Bot")).toBeUndefined();
  });

  it("limits how many enquiries one address may send, per workspace", async () => {
    const ip = "192.0.2.44";
    for (let i = 0; i < 5; i += 1) {
      const proof = await solved(ip);
      await visitor("post", "/enquiries", ip)
        .send({ name: `Flood ${String(i)}`, email: "flood@example.ae", captcha: proof })
        .expect(201);
    }
    const sixth = await solved(ip);
    const blocked = await visitor("post", "/enquiries", ip)
      .send({ name: "Flood 6", email: "flood@example.ae", captcha: sixth })
      .expect(429);
    expect(blocked.body.error.code).toBe("rate_limited");
    expect(await leadNamed("Flood 6")).toBeUndefined();
    // Someone else is not affected.
    const theirs = await solved("192.0.2.45");
    await visitor("post", "/enquiries", "192.0.2.45")
      .send({ name: "Other visitor", email: "other@example.ae", captcha: theirs })
      .expect(201);
  });
});
