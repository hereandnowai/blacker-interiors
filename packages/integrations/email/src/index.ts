// nodemailer has no types of its own. Other packages compile this file from source, so the declaration it needs has
// to travel with it, and an ambient declaration can only be pulled in this way.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- see above
/// <reference path="./nodemailer.d.ts" />
import { createTransport, type Transporter } from "nodemailer";

/**
 * E-mail behind an adapter (PRD 4.5: every external service has an adapter, a mock and a fallback). Mail leaves over
 * SMTP: the first server is the free transactional relay (Brevo, 300 messages a day), the second a plain mailbox
 * (Gmail) for when the first is used up or unreachable. `mock` keeps messages in memory for tests and development;
 * `off` sends nothing and the app relies on its in-app notifications alone.
 *
 * The adapter only sends. Who is counted against which daily allowance is decided by the caller, which owns the
 * quota counters.
 */
export interface EmailAddress {
  address: string;
  name?: string;
}

export interface EmailMessage {
  from: EmailAddress;
  to: EmailAddress;
  replyTo?: EmailAddress;
  subject: string;
  text: string;
  html?: string;
}

export interface EmailProvider {
  readonly kind: "smtp" | "mock";
  /** Short name of this route, used in logs and as the key of its allowance: `primary` or `fallback`. */
  readonly name: string;
  send(message: EmailMessage): Promise<{ messageId: string | null }>;
  close(): void;
}

export class EmailError extends Error {
  constructor(
    message: string,
    /**
     * `invalid`: the message itself is wrong and will never be sent. `rejected`: the server refused this message or
     * this recipient for good. `unavailable`: the server could not be reached or asked to try later, so another
     * route or a later attempt may work.
     */
    readonly reason: "invalid" | "rejected" | "unavailable",
  ) {
    super(message);
  }
}

const ADDRESS = /^[^\s@<>(),;:"\\[\]]{1,64}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9-]{1,63})+$/i;
// Control characters (line breaks above all) in a header would let one field smuggle in another.
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const CONTROL = /[\u0000-\u001f\u007f]/;

export const isEmailAddress = (value: string): boolean => value.length <= 254 && ADDRESS.test(value);

/** What is wrong with the message, or null: every address well formed, no control character in a header. */
export function whyNotSendable(message: EmailMessage): EmailError | null {
  const people = [message.from, message.to, ...(message.replyTo ? [message.replyTo] : [])];
  for (const p of people) {
    if (!isEmailAddress(p.address)) return new EmailError("Not an e-mail address", "invalid");
    if (p.name !== undefined && (CONTROL.test(p.name) || p.name.length > 200))
      return new EmailError("Not a name for an e-mail header", "invalid");
  }
  const subject = message.subject.trim();
  if (subject === "" || subject.length > 300 || CONTROL.test(subject))
    return new EmailError("Not a subject line", "invalid");
  if (message.text.trim() === "") return new EmailError("The message has no text", "invalid");
  return null;
}

export interface SmtpOptions {
  name: string;
  host: string;
  port: number;
  user?: string | undefined;
  password?: string | undefined;
  timeoutMs?: number;
  /** For tests: the transport to use instead of opening a connection. */
  transport?: Transporter;
}

/** What an SMTP failure means for the caller: 5xx answers are final, everything else may work later or elsewhere. */
export function classifySmtpError(err: unknown): EmailError {
  const e = err as { message?: string; code?: string; responseCode?: number };
  const text = `SMTP: ${e.message ?? "send failed"}`;
  if (e.code === "EENVELOPE" && e.responseCode === undefined) return new EmailError(text, "invalid");
  // 535 and 530 are about our sign-in, not about the message: another route can still deliver it.
  const final = e.responseCode !== undefined && e.responseCode >= 500 && ![530, 535].includes(e.responseCode);
  return new EmailError(text, final ? "rejected" : "unavailable");
}

/** Port 465 speaks TLS from the first byte; every other port must upgrade with STARTTLS before anything is sent. */
export function createSmtpProvider(options: SmtpOptions): EmailProvider {
  const secure = options.port === 465;
  const timeout = options.timeoutMs ?? 15_000;
  const transport =
    options.transport ??
    createTransport({
      host: options.host,
      port: options.port,
      secure,
      requireTLS: !secure,
      ...(options.user && options.password ? { auth: { user: options.user, pass: options.password } } : {}),
      connectionTimeout: timeout,
      greetingTimeout: timeout,
      socketTimeout: timeout,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
  const address = (a: EmailAddress): { name: string; address: string } => ({
    name: a.name ?? "",
    address: a.address,
  });
  return {
    kind: "smtp",
    name: options.name,
    async send(message) {
      const wrong = whyNotSendable(message);
      if (wrong) throw wrong;
      try {
        const info = await transport.sendMail({
          from: address(message.from),
          to: address(message.to),
          ...(message.replyTo ? { replyTo: address(message.replyTo) } : {}),
          subject: message.subject.trim(),
          text: message.text,
          ...(message.html ? { html: message.html } : {}),
          disableFileAccess: true,
          disableUrlAccess: true,
        });
        return { messageId: info.messageId ?? null };
      } catch (err) {
        throw classifySmtpError(err);
      }
    },
    close() {
      transport.close();
    },
  };
}

/** No network: messages are kept in `sent`. `failWith` makes the next sends fail the way a server would. */
export function createMockEmailProvider(
  name = "primary",
): EmailProvider & { sent: EmailMessage[]; failWith: EmailError["reason"] | null } {
  const sent: EmailMessage[] = [];
  const provider = {
    kind: "mock" as const,
    name,
    sent,
    failWith: null as EmailError["reason"] | null,
    send(message: EmailMessage) {
      const wrong = whyNotSendable(message);
      if (wrong) return Promise.reject(wrong);
      if (provider.failWith)
        return Promise.reject(new EmailError(`Mock ${name}: ${provider.failWith}`, provider.failWith));
      sent.push(message);
      return Promise.resolve({ messageId: `<mock-${String(sent.length)}@${name}>` });
    },
    close() {
      // nothing to close
    },
  };
  return provider;
}

export interface EmailRoute {
  provider: EmailProvider;
  /** The sender this route may use (a mailbox can only send as itself). */
  from: string;
  /** Messages this route may carry in a day, for the whole installation. */
  dailyCap: number;
}

export interface EmailRoutes {
  primary: EmailRoute;
  fallback: EmailRoute | null;
}

export interface EmailConfig {
  provider: "off" | "mock" | "smtp";
  from?: string | undefined;
  dailyCap: number;
  smtp: { host?: string | undefined; port: number; user?: string | undefined; password?: string | undefined };
  fallback: {
    host?: string | undefined;
    port: number;
    user?: string | undefined;
    password?: string | undefined;
    from?: string | undefined;
    dailyCap: number;
  };
}

/** The routes the configuration asks for; `null` means e-mail is off. A fallback exists only when it has a host. */
export function createEmailRoutes(config: EmailConfig): EmailRoutes | null {
  if (config.provider === "off") return null;
  if (!config.from || !isEmailAddress(config.from))
    throw new Error("EMAIL_FROM must be an e-mail address when e-mail is on");
  if (config.provider === "mock") {
    return {
      primary: { provider: createMockEmailProvider("primary"), from: config.from, dailyCap: config.dailyCap },
      fallback: null,
    };
  }
  if (!config.smtp.host) throw new Error("SMTP_HOST is required when EMAIL_PROVIDER is smtp");
  const fallbackFrom = config.fallback.from ?? config.from;
  if (config.fallback.host && !isEmailAddress(fallbackFrom))
    throw new Error("EMAIL_FALLBACK_FROM must be an e-mail address");
  return {
    primary: {
      provider: createSmtpProvider({ name: "primary", ...config.smtp, host: config.smtp.host }),
      from: config.from,
      dailyCap: config.dailyCap,
    },
    fallback: config.fallback.host
      ? {
          provider: createSmtpProvider({
            name: "fallback",
            host: config.fallback.host,
            port: config.fallback.port,
            user: config.fallback.user,
            password: config.fallback.password,
          }),
          from: fallbackFrom,
          dailyCap: config.fallback.dailyCap,
        }
      : null,
  };
}
