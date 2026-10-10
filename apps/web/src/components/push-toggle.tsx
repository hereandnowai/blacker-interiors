"use client";

import { buttonClass } from "@designos/ui";
import { useEffect, useState } from "react";
import { removePushSubscription, savePushSubscription } from "@/lib/notification-actions";

type Status = "checking" | "unsupported" | "off" | "on" | "denied" | "failed" | "working";

/** The key arrives as base64url text; the browser wants its bytes. */
function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = base64url.replaceAll("-", "+").replaceAll("_", "/");
  const raw = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

const supported = (): boolean =>
  typeof window !== "undefined" &&
  "serviceWorker" in navigator &&
  "PushManager" in window &&
  "Notification" in window;

/**
 * Turns web push on or off for the browser in use. Turning it on asks the browser's permission, registers the
 * service worker, subscribes with the installation's public key and hands the subscription to the server; turning
 * it off undoes both ends. Each browser a person uses is switched on by itself.
 */
export function PushToggle({
  slug,
  publicKey,
  labels,
}: {
  slug: string;
  publicKey: string;
  labels: {
    enable: string;
    disable: string;
    on: string;
    off: string;
    unsupported: string;
    denied: string;
    failed: string;
    working: string;
  };
}) {
  const [status, setStatus] = useState<Status>("checking");

  useEffect(() => {
    let cancelled = false;
    const check = async (): Promise<Status> => {
      if (!supported()) return "unsupported";
      if (Notification.permission === "denied") return "denied";
      const registration = await navigator.serviceWorker.getRegistration("/");
      const subscription = await registration?.pushManager.getSubscription();
      return subscription ? "on" : "off";
    };
    check().then(
      (found) => {
        if (!cancelled) setStatus(found);
      },
      () => {
        if (!cancelled) setStatus("off");
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const enable = async (): Promise<Status> => {
    const permission = await Notification.requestPermission();
    if (permission !== "granted") return permission === "denied" ? "denied" : "off";
    await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    const registration = await navigator.serviceWorker.ready;
    const subscription =
      (await registration.pushManager.getSubscription()) ??
      (await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: keyBytes(publicKey),
      }));
    const json = subscription.toJSON();
    const saved = await savePushSubscription({
      slug,
      endpoint: subscription.endpoint,
      p256dh: json.keys?.p256dh ?? "",
      auth: json.keys?.auth ?? "",
    });
    if (!saved.ok) {
      // The server would not take it: do not leave the browser subscribed to nothing.
      await subscription.unsubscribe();
      return "failed";
    }
    return "on";
  };

  const disable = async (): Promise<Status> => {
    const registration = await navigator.serviceWorker.getRegistration("/");
    const subscription = await registration?.pushManager.getSubscription();
    if (subscription) {
      await removePushSubscription({ slug, endpoint: subscription.endpoint });
      await subscription.unsubscribe();
    }
    return "off";
  };

  const run = (action: () => Promise<Status>): void => {
    setStatus("working");
    action().then(setStatus, () => {
      setStatus("failed");
    });
  };

  const message =
    status === "on"
      ? labels.on
      : status === "off"
        ? labels.off
        : status === "unsupported"
          ? labels.unsupported
          : status === "denied"
            ? labels.denied
            : status === "failed"
              ? labels.failed
              : labels.working;
  return (
    <div className="flex flex-col gap-2">
      <p role="status" className={status === "failed" || status === "denied" ? "text-bad" : "text-ink-soft"}>
        {message}
      </p>
      {status === "on" ? (
        <button
          type="button"
          className={`${buttonClass("secondary")} self-start`}
          onClick={() => {
            run(disable);
          }}
        >
          {labels.disable}
        </button>
      ) : status === "off" || status === "failed" ? (
        <button
          type="button"
          className={`${buttonClass("secondary")} self-start`}
          onClick={() => {
            run(enable);
          }}
        >
          {labels.enable}
        </button>
      ) : null}
    </div>
  );
}
