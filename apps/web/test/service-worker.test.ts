import { describe, expect, it } from "vitest";
import { SERVICE_WORKER_SOURCE } from "../src/lib/service-worker";

type Listener = (event: Record<string, unknown>) => void;

/** Runs the service worker's script against a stand-in for the browser's worker scope. */
function boot(origin = "https://app.example.test", extra: Record<string, unknown> = {}) {
  const listeners = new Map<string, Listener>();
  const shown: { title: string; options: Record<string, unknown> }[] = [];
  const opened: string[] = [];
  const focused: string[] = [];
  const windows: { url: string; focus: () => Promise<void> }[] = [];
  /** The worker's caches, by name; each a map from what was asked for to what was kept. */
  const kept = new Map<string, Map<string, unknown>>();
  const keyOf = (asked: unknown): string =>
    typeof asked === "string" ? asked : new URL((asked as { url: string }).url).pathname;
  /** What the network answers; `null` means there is no network. */
  const network: { answer: ((url: string) => unknown) | null; asked: string[] } = { answer: null, asked: [] };
  const scope = {
    caches: {
      keys: () => Promise.resolve([...kept.keys()]),
      delete: (name: string) => Promise.resolve(kept.delete(name)),
      open: (name: string) => {
        const cache = kept.get(name) ?? new Map<string, unknown>();
        kept.set(name, cache);
        return Promise.resolve({
          put: (asked: unknown, response: unknown) => {
            cache.set(keyOf(asked), response);
            return Promise.resolve();
          },
          match: (asked: unknown) => Promise.resolve(cache.get(keyOf(asked))),
        });
      },
    },
    fetch: (request: { url: string }) => {
      network.asked.push(new URL(request.url).pathname);
      return network.answer
        ? Promise.resolve(network.answer(request.url))
        : Promise.reject(new TypeError("Failed to fetch"));
    },
    Response: { error: () => ({ error: true }) },
    location: { origin, hostname: new URL(origin).hostname },
    registration: {
      scope: `${origin}/`,
      showNotification: (title: string, options: Record<string, unknown>) => {
        shown.push({ title, options });
        return Promise.resolve();
      },
    },
    clients: {
      claim: () => Promise.resolve(),
      matchAll: () => Promise.resolve(windows),
      openWindow: (url: string) => {
        opened.push(url);
        return Promise.resolve();
      },
    },
    skipWaiting: () => undefined,
    addEventListener: (name: string, listener: Listener) => listeners.set(name, listener),
    ...extra,
  };
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- the script is our own constant, run the way a browser runs it
  new Function("self", "URL", SERVICE_WORKER_SOURCE)(scope, URL);
  const fire = async (name: string, event: Record<string, unknown>): Promise<void> => {
    const waits: Promise<unknown>[] = [];
    listeners.get(name)?.({ ...event, waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
  };
  const addWindow = (url: string): void => {
    windows.push({
      url,
      focus: () => {
        focused.push(url);
        return Promise.resolve();
      },
    });
  };
  /** Asks the worker for something, as a page would; what it answers with, or `undefined` when it leaves it alone. */
  const ask = async (url: string, o: { mode?: string; method?: string } = {}): Promise<unknown> => {
    let answer: Promise<unknown> | undefined;
    const waits: Promise<unknown>[] = [];
    listeners.get("fetch")?.({
      request: { url, method: o.method ?? "GET", mode: o.mode ?? "no-cors" },
      respondWith: (p: Promise<unknown>) => {
        answer = p;
      },
      waitUntil: (p: Promise<unknown>) => waits.push(p),
    });
    const result = await answer;
    await Promise.all(waits);
    return result;
  };
  return { listeners, shown, opened, focused, fire, addWindow, ask, kept, network };
}

const push = (payload: unknown) => ({ data: { json: () => payload } });
const click = (url: unknown) => ({ notification: { close: () => undefined, data: { url } } });

describe("service worker", () => {
  it("only listens for what it needs", () => {
    expect([...boot().listeners.keys()].sort()).toEqual([
      "activate",
      "fetch",
      "install",
      "notificationclick",
      "push",
    ]);
    expect(SERVICE_WORKER_SOURCE).not.toMatch(/importScripts/);
  });

  it("shows what was pushed, and something sensible when the payload is not what it expects", async () => {
    const sw = boot();
    await sw.fire(
      "push",
      push({ title: "Follow-up due", body: "Site visit: Anitha", url: "/t/b/leads/1", tag: "n1" }),
    );
    expect(sw.shown).toEqual([
      {
        title: "Follow-up due",
        options: { body: "Site visit: Anitha", data: { url: "/t/b/leads/1" }, tag: "n1" },
      },
    ]);
    await sw.fire("push", push({ title: 5, body: { x: 1 } }));
    await sw.fire("push", { data: null });
    await sw.fire("push", {
      data: {
        json: () => {
          throw new Error("not JSON");
        },
      },
    });
    expect(sw.shown.slice(1)).toEqual([
      { title: "app.example.test", options: { body: "", data: { url: "" } } },
      { title: "app.example.test", options: { body: "", data: { url: "" } } },
      { title: "app.example.test", options: { body: "", data: { url: "" } } },
    ]);
    await sw.fire("push", push({ title: "t".repeat(500), body: "b".repeat(900) }));
    expect([sw.shown[4]?.title.length, String(sw.shown[4]?.options.body).length]).toEqual([200, 600]);
  });

  it("opens the page a notification is about, inside this site only", async () => {
    const sw = boot();
    await sw.fire("notificationclick", click("https://app.example.test/t/blacker/leads/1"));
    await sw.fire("notificationclick", click("/t/blacker/notifications"));
    await sw.fire("notificationclick", click("https://evil.example/phish"));
    await sw.fire("notificationclick", click("javascript:alert(1)"));
    await sw.fire("notificationclick", click(undefined));
    await sw.fire("notificationclick", { notification: { close: () => undefined, data: null } });
    expect(sw.opened).toEqual([
      "https://app.example.test/t/blacker/leads/1",
      "https://app.example.test/t/blacker/notifications",
      "https://app.example.test/",
      "https://app.example.test/",
      "https://app.example.test/",
      "https://app.example.test/",
    ]);
    await sw.fire("notificationclick", click(""));
    await sw.fire("notificationclick", click("https://exa mple"));
    expect(sw.opened.slice(6)).toEqual(["https://app.example.test/", "https://app.example.test/"]);
  });

  it("goes to a tab that already shows the page instead of opening another", async () => {
    const sw = boot();
    sw.addWindow("https://app.example.test/t/blacker/leads/1");
    await sw.fire("notificationclick", click("https://app.example.test/t/blacker/leads/1"));
    expect(sw.focused).toEqual(["https://app.example.test/t/blacker/leads/1"]);
    expect(sw.opened).toEqual([]);
  });
});

describe("service worker, for the phone on site", () => {
  const page = "https://app.example.test/t/blacker/site";
  const response = (o: Record<string, unknown> = {}) => {
    const made: Record<string, unknown> = { ok: true, redirected: false, body: "page", ...o };
    made.clone = () => ({ ...made, copy: true });
    return made;
  };

  it("keeps the site page as it was last seen, and gives it back when there is no network", async () => {
    const sw = boot();
    sw.network.answer = () => response();
    expect(await sw.ask(`${page}?project=1`, { mode: "navigate" })).toMatchObject({ body: "page" });
    expect(sw.kept.get("designos-site-v1")?.get("/t/blacker/site")).toMatchObject({ copy: true });
    // The network comes first while there is one.
    sw.network.answer = () => response({ body: "newer" });
    expect(await sw.ask(page, { mode: "navigate" })).toMatchObject({ body: "newer" });
    sw.network.answer = null;
    expect(await sw.ask(page, { mode: "navigate" })).toMatchObject({ body: "newer", copy: true });
    // A workspace whose page was never seen has nothing to give.
    expect(await sw.ask("https://app.example.test/t/other/site", { mode: "navigate" })).toEqual({
      error: true,
    });
  });

  it("does not keep a page that is an error or a way to the sign-in", async () => {
    const sw = boot();
    sw.network.answer = () => response({ ok: false });
    await sw.ask(page, { mode: "navigate" });
    sw.network.answer = () => response({ redirected: true });
    await sw.ask(page, { mode: "navigate" });
    expect(sw.kept.get("designos-site-v1")?.size ?? 0).toBe(0);
  });

  it("keeps what the pages are built from, and asks the network for it once", async () => {
    const sw = boot();
    sw.network.answer = () => response({ body: "script" });
    const asset = "https://app.example.test/_next/static/chunks/site.js";
    expect(await sw.ask(asset)).toMatchObject({ body: "script" });
    sw.network.answer = null;
    expect(await sw.ask(asset)).toMatchObject({ body: "script", copy: true });
    expect(sw.network.asked).toEqual(["/_next/static/chunks/site.js"]);
  });

  it("leaves everything else to the network: other pages, data, other sites, and whatever changes something", async () => {
    const sw = boot();
    sw.network.answer = () => response();
    for (const [url, o] of [
      ["https://app.example.test/t/blacker/leads", { mode: "navigate" }],
      ["https://app.example.test/t/blacker/site/pack", {}],
      ["https://app.example.test/t/blacker/site/sync", { method: "POST" }],
      ["https://app.example.test/t/blacker/site", {}],
      ["https://app.example.test/t/blacker/site", { mode: "navigate", method: "POST" }],
      ["https://elsewhere.example/_next/static/x.js", {}],
      ["not a url", {}],
    ] as const)
      expect(await sw.ask(url, o), url).toBeUndefined();
    expect(sw.network.asked).toEqual([]);
    expect(sw.kept.size).toBe(0);
  });

  it("clears what an older version of itself kept", async () => {
    const sw = boot();
    sw.kept.set("designos-site-v0", new Map());
    sw.kept.set("someone-elses", new Map());
    await sw.fire("activate", {});
    expect([...sw.kept.keys()]).toEqual(["someone-elses"]);
  });
  it("throws the kept page away when someone signs out, and lets the sign-out itself through", async () => {
    const sw = boot();
    sw.network.answer = () => response();
    await sw.ask(page, { mode: "navigate" });
    expect(sw.kept.has("designos-site-v1")).toBe(true);
    expect(await sw.ask("https://app.example.test/auth/logout", { method: "POST" })).toBeUndefined();
    expect(sw.kept.has("designos-site-v1")).toBe(false);
    // Another site's address of the same name is not ours to act on.
    await sw.ask(page, { mode: "navigate" });
    await sw.ask("https://evil.example/auth/logout", { method: "POST" });
    expect(sw.kept.has("designos-site-v1")).toBe(true);
  });

  it("serves nothing from what was kept of a development build, whose scripts change under one name", async () => {
    const sw = boot("https://app.example.test", { DESIGNOS_DEVELOPMENT: true });
    sw.network.answer = () => response({ body: "script" });
    expect(await sw.ask("https://app.example.test/_next/static/chunks/site.js")).toBeUndefined();
    expect(sw.network.asked).toEqual([]);
  });
});
