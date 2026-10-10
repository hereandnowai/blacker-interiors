import webpush from "web-push";

/**
 * Web push behind an adapter (PRD 4.5: every external service has an adapter, a mock and a fallback; PRD M15: web
 * push with VAPID). A browser that was allowed to show notifications hands the app a subscription: an address at
 * its vendor's push service and two keys. The app encrypts each message for that browser and posts it to the
 * address; the push service only relays it and cannot read it. The services are free and publish no quota, so
 * nothing is metered here. `mock` keeps messages in memory for tests and development; `off` sends nothing and
 * people rely on the in-app notifications.
 */
export interface PushSubscription {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushMessage {
  title: string;
  body: string;
  /** Where a click on the notification leads. */
  url: string;
  /** Notifications with the same tag replace each other on the device. */
  tag?: string;
}

export interface PushProvider {
  readonly kind: "webpush" | "mock";
  /** The key a browser needs to subscribe; it is public by design. */
  readonly publicKey: string;
  send(to: PushSubscription, message: PushMessage): Promise<void>;
}

export class PushError extends Error {
  constructor(
    message: string,
    /**
     * `gone`: the browser has unsubscribed or the subscription expired, so it should be forgotten. `invalid`: not
     * something that can be sent. `unavailable`: the push service could not be reached or asked to try later.
     */
    readonly reason: "gone" | "invalid" | "unavailable",
  ) {
    super(message);
  }
}

/** The push services of the browsers people use. A subscription that points anywhere else is refused. */
export const DEFAULT_PUSH_HOSTS = [
  "fcm.googleapis.com",
  "updates.push.services.mozilla.com",
  "web.push.apple.com",
  "notify.windows.com",
] as const;

const BASE64URL = /^[A-Za-z0-9_-]+$/;

/**
 * True when the address is an https address at one of the allowed push services (the host itself or a subdomain of
 * it). The app posts to this address from inside its own network, so it must never be one a user could point at
 * something else.
 */
export function isPushEndpoint(
  endpoint: string,
  allowedHosts: readonly string[] = DEFAULT_PUSH_HOSTS,
): boolean {
  if (endpoint.length > 2000) return false;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "" || url.port !== "")
    return false;
  const host = url.hostname.toLowerCase();
  return allowedHosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
}

/** What is wrong with the subscription, or null. The keys are base64url text of the sizes the standard fixes. */
export function whyNotSubscription(
  subscription: PushSubscription,
  allowedHosts: readonly string[] = DEFAULT_PUSH_HOSTS,
): string | null {
  if (!isPushEndpoint(subscription.endpoint, allowedHosts)) return "Not the address of a known push service";
  // An uncompressed P-256 point is 65 bytes (87 characters), the shared secret 16 bytes (22 characters).
  if (!BASE64URL.test(subscription.p256dh) || subscription.p256dh.length !== 87) return "Not a browser key";
  if (!BASE64URL.test(subscription.auth) || subscription.auth.length !== 22) return "Not a browser secret";
  return null;
}

const MAX_TITLE = 120;
const MAX_BODY = 400;

/** The payload the service worker receives, cut to what a notification can show. */
export function pushPayload(message: PushMessage): string {
  const cut = (text: string, max: number): string =>
    text.length > max ? `${text.slice(0, max - 1)}…` : text;
  return JSON.stringify({
    title: cut(message.title, MAX_TITLE),
    body: cut(message.body, MAX_BODY),
    url: message.url,
    ...(message.tag ? { tag: message.tag } : {}),
  });
}

/** What a failed post means: 404 and 410 say the subscription is gone; 4xx otherwise is ours; the rest may pass. */
export function classifyPushError(err: unknown): PushError {
  const e = err as { statusCode?: number; message?: string };
  const text = `Push service: ${e.message ?? "send failed"}`;
  if (e.statusCode === 404 || e.statusCode === 410) return new PushError(text, "gone");
  if (e.statusCode !== undefined && e.statusCode >= 400 && e.statusCode < 500 && e.statusCode !== 429)
    return new PushError(text, "invalid");
  return new PushError(text, "unavailable");
}

export interface WebPushOptions {
  publicKey: string;
  privateKey: string;
  /** A `mailto:` or https address the push service can contact about this sender, as VAPID requires. */
  subject: string;
  allowedHosts?: readonly string[];
  timeoutMs?: number;
  /** For tests: stands in for the library's sender. */
  send?: typeof webpush.sendNotification;
}

export function createWebPushProvider(options: WebPushOptions): PushProvider {
  if (!/^(mailto:|https:\/\/)/.test(options.subject))
    throw new Error("VAPID_SUBJECT must be a mailto: or https: address");
  if (!BASE64URL.test(options.publicKey) || !BASE64URL.test(options.privateKey))
    throw new Error("The VAPID keys must be base64url text");
  const send = options.send ?? webpush.sendNotification.bind(webpush);
  const allowed = options.allowedHosts ?? DEFAULT_PUSH_HOSTS;
  return {
    kind: "webpush",
    publicKey: options.publicKey,
    async send(to, message) {
      const wrong = whyNotSubscription(to, allowed);
      if (wrong) throw new PushError(wrong, "invalid");
      try {
        await send(
          { endpoint: to.endpoint, keys: { p256dh: to.p256dh, auth: to.auth } },
          pushPayload(message),
          {
            vapidDetails: {
              subject: options.subject,
              publicKey: options.publicKey,
              privateKey: options.privateKey,
            },
            TTL: 3_600, // a reminder that could not be delivered within the hour is no longer worth showing
            urgency: "normal",
            timeout: options.timeoutMs ?? 10_000,
          },
        );
      } catch (err) {
        throw classifyPushError(err);
      }
    },
  };
}

/** No network: messages are kept in `sent`. `failWith` makes the next sends fail the way a push service would. */
export function createMockPushProvider(): PushProvider & {
  sent: { to: PushSubscription; message: PushMessage }[];
  failWith: PushError["reason"] | null;
} {
  const sent: { to: PushSubscription; message: PushMessage }[] = [];
  const provider = {
    kind: "mock" as const,
    publicKey: "BMockPublicKeyForDevelopmentAndTests",
    sent,
    failWith: null as PushError["reason"] | null,
    send(to: PushSubscription, message: PushMessage) {
      if (provider.failWith)
        return Promise.reject(new PushError(`Mock push: ${provider.failWith}`, provider.failWith));
      sent.push({ to, message });
      return Promise.resolve();
    },
  };
  return provider;
}

export interface PushConfig {
  provider: "off" | "mock" | "webpush";
  publicKey?: string | undefined;
  privateKey?: string | undefined;
  subject?: string | undefined;
  allowedHosts?: readonly string[] | undefined;
}

/** The provider the configuration asks for; `null` means web push is off. */
export function createPushProvider(config: PushConfig): PushProvider | null {
  if (config.provider === "off") return null;
  if (config.provider === "mock") return createMockPushProvider();
  if (!config.publicKey || !config.privateKey || !config.subject)
    throw new Error(
      "VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT are required when PUSH_PROVIDER is webpush",
    );
  return createWebPushProvider({
    publicKey: config.publicKey,
    privateKey: config.privateKey,
    subject: config.subject,
    ...(config.allowedHosts ? { allowedHosts: config.allowedHosts } : {}),
  });
}

/** A fresh VAPID key pair, for the one-time setup (`docs/runbooks/web-push.md`). */
export const generateVapidKeys = (): { publicKey: string; privateKey: string } => webpush.generateVAPIDKeys();
