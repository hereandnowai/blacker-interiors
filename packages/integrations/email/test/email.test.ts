import { createTransport, type MailOptions, type Transporter } from "nodemailer";
import { describe, expect, it } from "vitest";
import {
  classifySmtpError,
  createEmailRoutes,
  createMockEmailProvider,
  createSmtpProvider,
  EmailError,
  isEmailAddress,
  whyNotSendable,
  type EmailConfig,
  type EmailMessage,
} from "../src/index.js";

const message: EmailMessage = {
  from: { address: "no-reply@designos.example", name: "Blacker Interiors" },
  to: { address: "asha@blacker.example", name: "Asha" },
  subject: "Follow-up due: Site visit",
  text: "A site visit with Anitha Kumar is due at 10:30.",
};

const config = (over: Partial<EmailConfig> = {}): EmailConfig => ({
  provider: "smtp",
  from: "no-reply@designos.example",
  dailyCap: 300,
  smtp: { host: "smtp-relay.example", port: 587, user: "relay-user", password: "x" },
  fallback: { port: 587, dailyCap: 100 },
  ...over,
});

/** A transport that answers the way a server would, without a connection. */
const failing = (error: Record<string, unknown>): Transporter => ({
  sendMail: () => Promise.reject(Object.assign(new Error("server said no"), error)),
  close: () => undefined,
});

describe("addresses and messages", () => {
  it("accepts ordinary addresses and refuses anything that is not one", () => {
    for (const ok of ["a@b.co", "first.last+tag@sub.example.org", "x_y-z@blacker-interiors.in"])
      expect(isEmailAddress(ok), ok).toBe(true);
    for (const bad of [
      "",
      "plain",
      "a@b",
      "a b@c.example",
      "a@b..example",
      "<a@b.example>",
      "a@b.example\nBcc: x@y.example",
      `${"a".repeat(65)}@b.example`,
      `a@${"b".repeat(250)}.example`,
    ])
      expect(isEmailAddress(bad), bad).toBe(false);
  });

  it("refuses a message that could smuggle a header or says nothing", () => {
    expect(whyNotSendable(message)).toBeNull();
    const wrong = (over: Partial<EmailMessage>): string | undefined =>
      whyNotSendable({ ...message, ...over })?.reason;
    expect(wrong({ to: { address: "nobody" } })).toBe("invalid");
    expect(wrong({ replyTo: { address: "x@y" } })).toBe("invalid");
    expect(wrong({ from: { address: "a@b.example", name: "Eve\r\nBcc: all@x.example" } })).toBe("invalid");
    expect(wrong({ from: { address: "a@b.example", name: "n".repeat(201) } })).toBe("invalid");
    expect(wrong({ subject: "Hello\nBcc: all@x.example" })).toBe("invalid");
    expect(wrong({ subject: "   " })).toBe("invalid");
    expect(wrong({ subject: "s".repeat(301) })).toBe("invalid");
    expect(wrong({ text: " \n " })).toBe("invalid");
    expect(wrong({ replyTo: { address: "sales@blacker.example" } })).toBeUndefined();
  });
});

describe("SMTP provider", () => {
  it("hands the server a complete message and returns its id", async () => {
    const seen: MailOptions[] = [];
    const json = createTransport({ jsonTransport: true });
    const transport: Transporter = {
      sendMail: (mail) => {
        seen.push(mail);
        return json.sendMail(mail);
      },
      close: () => undefined,
    };
    const smtp = createSmtpProvider({ name: "primary", host: "smtp.example", port: 587, transport });
    expect(smtp.kind).toBe("smtp");
    const sent = await smtp.send({
      ...message,
      subject: "  Follow-up due  ",
      replyTo: { address: "sales@blacker.example" },
      html: "<p>A site visit is due.</p>",
    });
    expect(sent.messageId).toMatch(/^<.+@designos\.example>$/);
    expect(seen).toEqual([
      {
        from: { name: "Blacker Interiors", address: "no-reply@designos.example" },
        to: { name: "Asha", address: "asha@blacker.example" },
        replyTo: { name: "", address: "sales@blacker.example" },
        subject: "Follow-up due",
        text: message.text,
        html: "<p>A site visit is due.</p>",
        disableFileAccess: true,
        disableUrlAccess: true,
      },
    ]);
    smtp.close();
  });

  it("never reaches the server with a message that is wrong", async () => {
    let calls = 0;
    const transport: Transporter = {
      sendMail: () => {
        calls++;
        return Promise.resolve({});
      },
      close: () => undefined,
    };
    const smtp = createSmtpProvider({ name: "primary", host: "smtp.example", port: 465, transport });
    await expect(smtp.send({ ...message, to: { address: "nobody" } })).rejects.toMatchObject({
      reason: "invalid",
    });
    expect(calls).toBe(0);
    expect(await smtp.send(message)).toEqual({ messageId: null }); // a server that gives no id is still a success
  });

  it("tells a final refusal from a failure worth another try", async () => {
    const reasonOf = async (error: Record<string, unknown>): Promise<string> => {
      const smtp = createSmtpProvider({
        name: "primary",
        host: "smtp.example",
        port: 587,
        transport: failing(error),
      });
      return smtp.send(message).then(
        () => "sent",
        (err: unknown) => (err instanceof EmailError ? err.reason : "other"),
      );
    };
    expect(await reasonOf({ responseCode: 550 })).toBe("rejected"); // no such mailbox
    expect(await reasonOf({ responseCode: 554 })).toBe("rejected");
    expect(await reasonOf({ responseCode: 421 })).toBe("unavailable"); // try again later
    expect(await reasonOf({ responseCode: 451 })).toBe("unavailable");
    expect(await reasonOf({ responseCode: 535 })).toBe("unavailable"); // our sign-in was refused, not the message
    expect(await reasonOf({ responseCode: 530 })).toBe("unavailable");
    expect(await reasonOf({ code: "ETIMEDOUT" })).toBe("unavailable");
    expect(await reasonOf({ code: "ECONNREFUSED" })).toBe("unavailable");
    expect(await reasonOf({ code: "EENVELOPE" })).toBe("invalid");
    expect(await reasonOf({ code: "EENVELOPE", responseCode: 550 })).toBe("rejected");
    expect(classifySmtpError("boom").message).toBe("SMTP: send failed");
  });

  it("opens a real transport from the settings, with or without a sign-in", () => {
    const withAuth = createSmtpProvider({
      name: "primary",
      host: "smtp.example",
      port: 587,
      user: "u",
      password: "p",
    });
    const noAuth = createSmtpProvider({
      name: "fallback",
      host: "smtp.example",
      port: 465,
      timeoutMs: 1_000,
    });
    expect([withAuth.name, noAuth.name]).toEqual(["primary", "fallback"]);
    withAuth.close();
    noAuth.close();
  });
});

describe("mock provider", () => {
  it("keeps what was sent and can be told to fail", async () => {
    const mock = createMockEmailProvider();
    expect(mock.kind).toBe("mock");
    expect(await mock.send(message)).toEqual({ messageId: "<mock-1@primary>" });
    expect(mock.sent).toEqual([message]);
    await expect(mock.send({ ...message, subject: "" })).rejects.toMatchObject({ reason: "invalid" });
    mock.failWith = "unavailable";
    await expect(mock.send(message)).rejects.toMatchObject({ reason: "unavailable" });
    mock.failWith = null;
    await mock.send(message);
    expect(mock.sent).toHaveLength(2);
    mock.close();
  });
});

describe("routes from configuration", () => {
  it("is off unless asked for", () => {
    expect(createEmailRoutes(config({ provider: "off", from: undefined }))).toBeNull();
  });

  it("gives the mock one route and SMTP one or two", () => {
    const mock = createEmailRoutes(config({ provider: "mock" }));
    expect(mock?.primary.provider.kind).toBe("mock");
    expect(mock?.primary).toMatchObject({ from: "no-reply@designos.example", dailyCap: 300 });
    expect(mock?.fallback).toBeNull();

    const one = createEmailRoutes(config());
    expect(one?.primary.provider).toMatchObject({ kind: "smtp", name: "primary" });
    expect(one?.fallback).toBeNull();

    const two = createEmailRoutes(
      config({
        fallback: {
          host: "smtp.mailbox.example",
          port: 465,
          user: "owner@mailbox.example",
          password: "x",
          from: "owner@mailbox.example",
          dailyCap: 100,
        },
      }),
    );
    expect(two?.fallback).toMatchObject({ from: "owner@mailbox.example", dailyCap: 100 });
    expect(two?.fallback?.provider.name).toBe("fallback");
    // A fallback without its own sender uses the main one.
    const same = createEmailRoutes(
      config({ fallback: { host: "smtp.mailbox.example", port: 587, dailyCap: 50 } }),
    );
    expect(same?.fallback?.from).toBe("no-reply@designos.example");
    for (const routes of [one, two, same]) {
      routes?.primary.provider.close();
      routes?.fallback?.provider.close();
    }
  });

  it("refuses settings that cannot work", () => {
    expect(() => createEmailRoutes(config({ from: undefined }))).toThrow(/EMAIL_FROM/);
    expect(() => createEmailRoutes(config({ provider: "mock", from: "not an address" }))).toThrow(
      /EMAIL_FROM/,
    );
    expect(() => createEmailRoutes(config({ smtp: { port: 587 } }))).toThrow(/SMTP_HOST/);
    expect(() =>
      createEmailRoutes(
        config({ fallback: { host: "smtp.mailbox.example", port: 587, from: "nobody", dailyCap: 1 } }),
      ),
    ).toThrow(/EMAIL_FALLBACK_FROM/);
  });
});
