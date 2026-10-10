import { createECDH, randomBytes } from "node:crypto";
import webpush from "web-push";
import { describe, expect, it } from "vitest";
import {
  classifyPushError,
  createMockPushProvider,
  createPushProvider,
  createWebPushProvider,
  generateVapidKeys,
  isPushEndpoint,
  PushError,
  pushPayload,
  whyNotSubscription,
  type PushSubscription,
} from "../src/index.js";

/** A subscription as a real browser would hand it over: a P-256 public key and a 16-byte secret. */
function browserSubscription(endpoint = "https://fcm.googleapis.com/fcm/send/abc123"): PushSubscription {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    endpoint,
    p256dh: ecdh.getPublicKey().toString("base64url"),
    auth: randomBytes(16).toString("base64url"),
  };
}
const message = {
  title: "Follow-up due",
  body: "Site visit: Anitha Kumar",
  url: "https://app.example.test/t/b",
};
const vapid = generateVapidKeys();
const options = { ...vapid, subject: "mailto:admin@example.test" };

describe("subscriptions", () => {
  it("accepts the push services of the browsers people use, and nothing else", () => {
    for (const ok of [
      "https://fcm.googleapis.com/fcm/send/abc",
      "https://updates.push.services.mozilla.com/wpush/v2/abc",
      "https://web.push.apple.com/abc",
      "https://db5p.notify.windows.com/w/?token=abc",
    ])
      expect(isPushEndpoint(ok), ok).toBe(true);
    for (const bad of [
      "",
      "not a url",
      "http://fcm.googleapis.com/fcm/send/abc",
      "https://fcm.googleapis.com.evil.example/x",
      "https://evilfcm.googleapis.com.example/x",
      "https://127.0.0.1/fcm",
      "https://postgres:5432/",
      "https://user:pw@fcm.googleapis.com/x",
      "https://fcm.googleapis.com:8443/x",
      `https://fcm.googleapis.com/${"x".repeat(2000)}`,
    ])
      expect(isPushEndpoint(bad), bad).toBe(false);
    expect(isPushEndpoint("https://push.example.test/x", ["push.example.test"])).toBe(true);
    expect(isPushEndpoint("https://fcm.googleapis.com/x", ["push.example.test"])).toBe(false);
  });

  it("checks the keys a browser sends", () => {
    const good = browserSubscription();
    expect(whyNotSubscription(good)).toBeNull();
    expect(whyNotSubscription({ ...good, endpoint: "https://internal.example/x" })).toMatch(/push service/);
    expect(whyNotSubscription({ ...good, p256dh: "short" })).toMatch(/key/);
    expect(whyNotSubscription({ ...good, p256dh: `${good.p256dh.slice(0, 86)}=` })).toMatch(/key/);
    expect(whyNotSubscription({ ...good, auth: "x".repeat(23) })).toMatch(/secret/);
    expect(whyNotSubscription({ ...good, auth: "has spaces in it!!!!!!" })).toMatch(/secret/);
  });
});

describe("payload and errors", () => {
  it("cuts a message to what a notification can show", () => {
    expect(JSON.parse(pushPayload({ ...message, tag: "n-1" }))).toEqual({ ...message, tag: "n-1" });
    const long = JSON.parse(pushPayload({ ...message, title: "t".repeat(200), body: "b".repeat(900) })) as {
      title: string;
      body: string;
    };
    expect([long.title.length, long.body.length]).toEqual([120, 400]);
    expect(long.title.endsWith("…")).toBe(true);
    expect("tag" in JSON.parse(pushPayload(message))).toBe(false);
  });

  it("tells a subscription that is gone from a failure worth another try", () => {
    expect(classifyPushError({ statusCode: 410 }).reason).toBe("gone");
    expect(classifyPushError({ statusCode: 404 }).reason).toBe("gone");
    expect(classifyPushError({ statusCode: 400 }).reason).toBe("invalid");
    expect(classifyPushError({ statusCode: 403 }).reason).toBe("invalid");
    expect(classifyPushError({ statusCode: 429 }).reason).toBe("unavailable");
    expect(classifyPushError({ statusCode: 503 }).reason).toBe("unavailable");
    expect(classifyPushError(new Error("socket hang up")).reason).toBe("unavailable");
    expect(classifyPushError("boom").message).toBe("Push service: send failed");
  });
});

describe("web push provider", () => {
  it("encrypts for the browser and signs with the VAPID key", async () => {
    const seen: { endpoint: string; headers: Record<string, string | number>; body: Buffer | null }[] = [];
    const provider = createWebPushProvider({
      ...options,
      // The library builds the real request (encryption, signature); only the network call is left out.
      send: (subscription, payload, o) => {
        const d = webpush.generateRequestDetails(subscription, payload ?? "", o) as unknown as {
          endpoint: string;
          headers: Record<string, string | number>;
          body: Buffer | null;
        };
        seen.push({ endpoint: d.endpoint, headers: d.headers, body: d.body });
        return Promise.resolve({ statusCode: 201, body: "", headers: {} });
      },
    });
    expect(provider.kind).toBe("webpush");
    expect(provider.publicKey).toBe(vapid.publicKey);
    const to = browserSubscription();
    await provider.send(to, message);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.endpoint).toBe(to.endpoint);
    expect(seen[0]?.headers).toMatchObject({ TTL: 3600, "Content-Encoding": "aes128gcm", Urgency: "normal" });
    expect(String(seen[0]?.headers.Authorization)).toMatch(/^vapid t=.+, k=.+/);
    // The push service gets ciphertext: the words of the message are nowhere in it.
    expect(seen[0]?.body?.includes("Anitha")).toBe(false);
    expect(seen[0]?.body?.length).toBeGreaterThan(50);
  });

  it("never posts to an address that is not a push service, and passes on what the service says", async () => {
    let calls = 0;
    const failing = (statusCode: number) =>
      createWebPushProvider({
        ...options,
        send: () => {
          calls++;
          return Promise.reject(Object.assign(new Error("refused"), { statusCode }));
        },
      });
    await expect(failing(410).send(browserSubscription("https://10.0.0.5/x"), message)).rejects.toMatchObject(
      {
        reason: "invalid",
      },
    );
    expect(calls).toBe(0);
    await expect(failing(410).send(browserSubscription(), message)).rejects.toMatchObject({ reason: "gone" });
    await expect(failing(500).send(browserSubscription(), message)).rejects.toBeInstanceOf(PushError);
    expect(calls).toBe(2);
    // A self-hosted push service can be allowed by name.
    const own = createWebPushProvider({
      ...options,
      allowedHosts: ["push.example.test"],
      send: () => Promise.resolve({ statusCode: 201, body: "", headers: {} }),
    });
    await own.send(browserSubscription("https://push.example.test/x"), message);
    await expect(own.send(browserSubscription(), message)).rejects.toMatchObject({ reason: "invalid" });
  });

  it("refuses keys or a contact address that cannot work", () => {
    expect(() => createWebPushProvider({ ...options, subject: "admin@example.test" })).toThrow(
      /VAPID_SUBJECT/,
    );
    expect(() => createWebPushProvider({ ...options, privateKey: "not base64 url!" })).toThrow(/base64url/);
    expect(createWebPushProvider(options).kind).toBe("webpush"); // the library's own sender by default
  });
});

describe("mock and configuration", () => {
  it("keeps what was sent and can be told to fail", async () => {
    const mock = createMockPushProvider();
    const to = browserSubscription();
    await mock.send(to, message);
    expect(mock.sent).toEqual([{ to, message }]);
    mock.failWith = "gone";
    await expect(mock.send(to, message)).rejects.toMatchObject({ reason: "gone" });
    expect(mock.sent).toHaveLength(1);
    expect(mock.publicKey.length).toBeGreaterThan(10);
  });

  it("is off unless asked for, and needs its keys when on", () => {
    expect(createPushProvider({ provider: "off" })).toBeNull();
    expect(createPushProvider({ provider: "mock" })?.kind).toBe("mock");
    expect(() => createPushProvider({ provider: "webpush" })).toThrow(/VAPID_PUBLIC_KEY/);
    expect(() => createPushProvider({ provider: "webpush", ...vapid })).toThrow(/VAPID_SUBJECT/);
    const real = createPushProvider({
      provider: "webpush",
      ...vapid,
      subject: "https://app.example.test/contact",
      allowedHosts: ["push.example.test"],
    });
    expect(real).toMatchObject({ kind: "webpush", publicKey: vapid.publicKey });
    expect(createPushProvider({ provider: "webpush", ...options })?.kind).toBe("webpush");
    expect(vapid.publicKey).toMatch(/^[A-Za-z0-9_-]{87}$/);
  });
});
