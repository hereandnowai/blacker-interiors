import { describe, expect, it } from "vitest";
import { SERVICE_WORKER_SOURCE } from "../src/lib/service-worker";

type Listener = (event: Record<string, unknown>) => void;

/** Runs the service worker's script against a stand-in for the browser's worker scope. */
function boot(origin = "https://app.example.test") {
  const listeners = new Map<string, Listener>();
  const shown: { title: string; options: Record<string, unknown> }[] = [];
  const opened: string[] = [];
  const focused: string[] = [];
  const windows: { url: string; focus: () => Promise<void> }[] = [];
  const scope = {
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
  return { listeners, shown, opened, focused, fire, addWindow };
}

const push = (payload: unknown) => ({ data: { json: () => payload } });
const click = (url: unknown) => ({ notification: { close: () => undefined, data: { url } } });

describe("service worker", () => {
  it("only listens for what it needs", () => {
    expect([...boot().listeners.keys()].sort()).toEqual(["activate", "install", "notificationclick", "push"]);
    expect(SERVICE_WORKER_SOURCE).not.toMatch(/fetch|caches|importScripts/);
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
