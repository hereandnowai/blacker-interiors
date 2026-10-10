/**
 * The service worker that shows web push notifications (PRD M15). It does nothing else: no caching, no offline mode.
 * It is served as a script at `/sw.js` (see `app/sw.js/route.ts`), so it is kept here as text.
 *
 * A push carries `{ title, body, url, tag }`, written by the worker in the reader's language. A click opens the page
 * the notification is about, but only inside this site: an address anywhere else opens the site's start page.
 */
export const SERVICE_WORKER_SOURCE = `"use strict";
self.addEventListener("install", () => {
  self.skipWaiting();
});
self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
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
