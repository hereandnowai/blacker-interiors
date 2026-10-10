import { SITE_SHELL } from "./site-outbox";

/**
 * The service worker. It shows web push notifications (PRD M15), and it keeps the page for the phone on site
 * (`/t/<workspace>/site`, PRD M13 "offline PWA", Phase 5 S9) so that it opens without a signal: that page comes
 * from the network when there is one and is kept as it was last seen, and the scripts and styles it is built
 * from (`/_next/static/`, which never change under one name) are kept as they are fetched. Nothing else is kept:
 * every other page and all data always come from the network. What is entered offline is the page's own
 * business (see `lib/site-store.ts`). Signing out throws the kept page away: the next person to hold the phone
 * does not get to open it.
 * It is served as a script at `/sw.js` (see `app/sw.js/route.ts`), so it is kept here as text.
 *
 * A push carries `{ title, body, url, tag }`, written by the worker in the reader's language. A click opens the page
 * the notification is about, but only inside this site: an address anywhere else opens the site's start page.
 */
export const SERVICE_WORKER_SOURCE = `"use strict";
self.addEventListener("install", () => {
  self.skipWaiting();
});
const SHELL = "${SITE_SHELL}";
self.addEventListener("activate", (event) => {
  event.waitUntil(
    self.caches
      .keys()
      .then((names) =>
        Promise.all(names.filter((n) => n.startsWith("designos-site-") && n !== SHELL).map((n) => self.caches.delete(n))),
      )
      .then(() => self.clients.claim()),
  );
});
self.addEventListener("fetch", (event) => {
  const request = event.request;
  let url;
  try {
    url = new URL(request.url);
  } catch (err) {
    return;
  }
  if (url.origin !== self.location.origin) return;
  if (url.pathname === "/auth/logout") {
    // Signing out: what was kept of the pages goes. The request itself is left alone.
    event.waitUntil(self.caches.delete(SHELL));
    return;
  }
  if (request.method !== "GET") return;
  if (request.mode === "navigate" && /^\\/t\\/[a-z0-9-]+\\/site$/.test(url.pathname)) {
    // The page for the phone on site: from the network when there is one, else as it was last seen.
    event.respondWith(
      self
        .fetch(request)
        .then((response) => {
          if (response.ok && !response.redirected) {
            const copy = response.clone();
            event.waitUntil(self.caches.open(SHELL).then((cache) => cache.put(url.pathname, copy)));
          }
          return response;
        })
        .catch(() =>
          self.caches
            .open(SHELL)
            .then((cache) => cache.match(url.pathname))
            .then((kept) => kept || self.Response.error()),
        ),
    );
    return;
  }
  if (url.pathname.startsWith("/_next/static/") && !self.DESIGNOS_DEVELOPMENT) {
    // What the pages are built from never changes under one name: kept once, then served from here.
    event.respondWith(
      self.caches.open(SHELL).then((cache) =>
        cache.match(request).then(
          (kept) =>
            kept ||
            self.fetch(request).then((response) => {
              if (response.ok) event.waitUntil(cache.put(request, response.clone()));
              return response;
            }),
        ),
      ),
    );
  }
});
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (err) {
    data = {};
  }
  const text = (value, max) => (typeof value === "string" ? value.slice(0, max) : "");
  const title = text(data.title, 200) || self.location.hostname;
  const options = { body: text(data.body, 600), data: { url: text(data.url, 2000) } };
  const tag = text(data.tag, 100);
  if (tag) options.tag = tag;
  event.waitUntil(self.registration.showNotification(title, options));
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const wanted = event.notification.data && event.notification.data.url;
  let target = self.registration.scope;
  if (typeof wanted === "string" && wanted !== "") {
    try {
      const url = new URL(wanted, self.location.origin);
      if (url.origin === self.location.origin) target = url.href;
    } catch (err) {
      target = self.registration.scope;
    }
  }
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      for (const client of windows) {
        if (client.url === target && "focus" in client) return client.focus();
      }
      return self.clients.openWindow(target);
    }),
  );
});
`;
