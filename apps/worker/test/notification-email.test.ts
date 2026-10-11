import type { NotificationDelivery } from "@designos/db";
import { describe, expect, it } from "vitest";
import {
  notificationUrl,
  renderNotificationEmail,
  renderNotificationPush,
} from "../src/notification-email.js";

const LEAD = "6f1f0a52-6c1e-4d0a-9a43-1d3b4f5a6b7c";
const PROJECT = "0b9f7c11-2a3d-4e5f-8a9b-0c1d2e3f4a5b";
const QUOTE = "3d2c1b0a-9f8e-4d7c-8b6a-5f4e3d2c1b0a";

const job = (over: Partial<NotificationDelivery> = {}): NotificationDelivery => ({
  id: "c2b0f6de-58c5-4b0e-bb53-3f6f1f0a52aa",
  kind: "follow_up_due",
  subject: "Anitha Kumar",
  leadId: LEAD,
  projectId: null,
  activityKind: "site_visit",
  dueAt: new Date("2026-10-12T05:00:00Z"),
  used: null,
  cap: null,
  quoteId: null,
  decision: null,
  note: null,
  invoiceId: null,
  dueDate: null,
  stage: null,
  contractId: null,
  productionOrderId: null,
  designId: null,
  to: { address: "asha@blacker.example", name: "Asha", locale: null },
  workspace: { name: "Blacker Interiors", slug: "blacker", timezone: "Asia/Kolkata", locale: "en" },
  ...over,
});
const at = { publicUrl: "https://designos.example.test/" };

describe("links", () => {
  it("leads to the quote, else the project when there is one, else the lead, else the inbox", () => {
    const base = "https://designos.example.test/t/blacker";
    expect(notificationUrl(at.publicUrl, job({ projectId: PROJECT, quoteId: QUOTE }))).toBe(
      `${base}/quotes/${QUOTE}`,
    );
    expect(notificationUrl(at.publicUrl, job())).toBe(`${base}/leads/${LEAD}`);
    expect(notificationUrl(at.publicUrl, job({ projectId: PROJECT }))).toBe(`${base}/projects/${PROJECT}`);
    expect(notificationUrl("http://localhost:3400", job({ leadId: null }))).toBe(
      "http://localhost:3400/t/blacker/notifications",
    );
  });
});

describe("the message", () => {
  it("says what is due and when, on the workspace's clock, with a link", () => {
    const mail = renderNotificationEmail(job(), at);
    expect(mail.locale).toBe("en");
    expect(mail.subject).toBe("Follow-up due: Site visit: Anitha Kumar");
    expect(mail.text).toContain("Hello Asha,");
    expect(mail.text).toMatch(/Site visit: Anitha Kumar is due on 12 Oct 2026, 10:30\s?am\./i); // 05:00 UTC in India
    expect(mail.text).toContain(
      `Open it in Blacker Interiors:\nhttps://designos.example.test/t/blacker/leads/${LEAD}`,
    );
    expect(mail.text).toContain("notification settings in Blacker Interiors");
    expect(mail.html).toContain('<html lang="en" dir="ltr">');
    expect(mail.html).toContain(`<a href="https://designos.example.test/t/blacker/leads/${LEAD}">`);
  });

  it("has words for every kind", () => {
    const late = renderNotificationEmail(job({ kind: "first_response_overdue", activityKind: null }), at);
    expect(late.subject).toBe("Anitha Kumar is waiting for a first answer");
    expect(late.text).toMatch(/Anitha Kumar has not had a first answer yet\. It was due by 12 Oct 2026/);

    const given = renderNotificationEmail(
      job({ kind: "lead_assigned", activityKind: null, dueAt: null }),
      at,
    );
    expect(given.subject).toBe("A lead was given to you: Anitha Kumar");
    expect(given.text).toContain("Anitha Kumar is now your lead.");

    const quota = (subject: string) =>
      renderNotificationEmail(
        job({
          kind: "quota_warning",
          subject,
          leadId: null,
          activityKind: null,
          dueAt: null,
          used: 80,
          cap: 100,
        }),
        at,
      );
    expect(quota("email:send").subject).toBe("Blacker Interiors: an allowance is nearly used up");
    expect(quota("email:send").text).toContain("E-mails sent today: 80 of 100 used.");
    expect(quota("maps:tiles").text).toContain("Map views today: 80 of 100 used.");
    expect(quota("something:else").text).toContain("80 of 100 used.");
    expect(quota("email:send").text).toContain("https://designos.example.test/t/blacker/notifications");
    // An allowance without numbers still reads as a sentence.
    const bare = renderNotificationEmail(
      job({ kind: "quota_warning", subject: "x:y", leadId: null, activityKind: null, dueAt: null }),
      at,
    );
    expect(bare.text).toContain("0 of 0 used.");

    const quote = (over: Partial<NotificationDelivery>) =>
      renderNotificationEmail(
        job({
          subject: "Q-2026-0007: Bedroom works",
          leadId: null,
          projectId: PROJECT,
          quoteId: QUOTE,
          activityKind: null,
          dueAt: null,
          ...over,
        }),
        at,
      );
    const waiting = quote({ kind: "quote_approval_requested" });
    expect(waiting.subject).toBe("Quote waiting for your approval: Q-2026-0007: Bedroom works");
    expect(waiting.text).toContain("Q-2026-0007: Bedroom works is waiting for your approval.");
    expect(waiting.text).toContain(`https://designos.example.test/t/blacker/quotes/${QUOTE}`);
    const approved = quote({ kind: "quote_decided", decision: "approved", note: "Agreed with\nthe client" });
    expect(approved.subject).toBe("A decision on your quote: Q-2026-0007: Bedroom works");
    expect(approved.body).toBe(
      "Q-2026-0007: Bedroom works was approved. It can be issued now. Note: Agreed with the client",
    );
    const returned = quote({ kind: "quote_decided", decision: "returned" });
    expect(returned.body).toBe("Q-2026-0007: Bedroom works was sent back to draft.");
    // In Arabic, right to left.
    const arabic = quote({
      kind: "quote_decided",
      decision: "returned",
      to: { address: "a@b.example", name: null, locale: "ar" },
    });
    expect(arabic.html).toContain('dir="rtl"');
    expect(arabic.body).toContain("إلى المسودة");
  });

  it("is written in the reader's language, else the workspace's, else English", () => {
    const tamil = renderNotificationEmail(
      job({ to: { address: "a@b.example", name: "ஆஷா", locale: "ta" } }),
      at,
    );
    expect(tamil.locale).toBe("ta");
    expect(tamil.subject).toBe("பின்தொடர்தல் கெடு: தள வருகை: Anitha Kumar");
    expect(tamil.text).toContain("வணக்கம் ஆஷா,");
    expect(tamil.html).toContain('<html lang="ta" dir="ltr">');

    const arabic = renderNotificationEmail(
      job({
        workspace: { name: "Test Interiors", slug: "test-interiors", timezone: "Asia/Dubai", locale: "ar" },
      }),
      at,
    );
    expect(arabic.locale).toBe("ar");
    expect(arabic.subject).toBe("حان موعد المتابعة: زيارة موقع: Anitha Kumar");
    expect(arabic.html).toContain('<html lang="ar" dir="rtl">');
    expect(arabic.text).toContain("https://designos.example.test/t/test-interiors/leads/");

    const unknown = renderNotificationEmail(
      job({
        to: { address: "a@b.example", name: null, locale: "fr" },
        workspace: { name: "Blacker Interiors", slug: "blacker", timezone: "Asia/Kolkata", locale: "xx" },
      }),
      at,
    );
    expect(unknown.locale).toBe("en");
    expect(unknown.text).toContain("Hello a@b.example,"); // no name on record: the address stands in
  });

  it("keeps a hostile name from breaking the header or the page", () => {
    const mail = renderNotificationEmail(
      job({
        subject: 'Eve\r\nBcc: all@x.example <script>alert("x")</script>',
        workspace: { name: "A & B <Studio>", slug: "a-b", timezone: "Asia/Kolkata", locale: "en" },
      }),
      at,
    );
    expect(mail.subject).not.toMatch(/[\r\n]/);
    expect(mail.subject).toContain("Eve Bcc: all@x.example");
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
    expect(mail.html).toContain("A &amp; B &lt;Studio&gt;");
    const long = renderNotificationEmail(job({ subject: "x".repeat(400) }), at);
    expect(long.subject.length).toBeLessThanOrEqual(300);
  });
});

describe("the push message", () => {
  it("is the subject line and the one sentence, with the link and one tag per notification", () => {
    const push = renderNotificationPush(job(), at);
    expect(push.title).toBe("Follow-up due: Site visit: Anitha Kumar");
    expect(push.body).toMatch(/^Site visit: Anitha Kumar is due on 12 Oct 2026, 10:30\s?am\.$/i);
    expect(push.url).toBe(`https://designos.example.test/t/blacker/leads/${LEAD}`);
    expect(push.tag).toBe("c2b0f6de-58c5-4b0e-bb53-3f6f1f0a52aa");
    const tamil = renderNotificationPush(
      job({ to: { address: "a@b.example", name: null, locale: "ta" } }),
      at,
    );
    expect(tamil.title).toBe("பின்தொடர்தல் கெடு: தள வருகை: Anitha Kumar");
  });
});

describe("an invoice that is due", () => {
  const INVOICE = "7a6b5c4d-3e2f-4a1b-9c8d-7e6f5a4b3c2d";
  const due = (stage: "soon" | "today" | "overdue", locale = "en") =>
    renderNotificationEmail(
      job({
        kind: "invoice_due",
        subject: "INV/26-27/0001: Mrs. Sangeetha",
        leadId: null,
        projectId: PROJECT,
        activityKind: null,
        dueAt: null,
        invoiceId: INVOICE,
        dueDate: "2026-10-17",
        stage,
        to: { address: "anil@blacker.example", name: "Anil", locale },
      }),
      at,
    );

  it("says whether it is ahead, today or past, with the date, and leads to the invoice", () => {
    const soon = due("soon");
    expect(soon.subject).toBe("Invoice due: INV/26-27/0001: Mrs. Sangeetha");
    expect(soon.body).toBe("INV/26-27/0001: Mrs. Sangeetha falls due on 17 Oct 2026.");
    expect(soon.url).toBe(`https://designos.example.test/t/blacker/invoices/${INVOICE}`);
    expect(due("today").body).toBe("INV/26-27/0001: Mrs. Sangeetha falls due today.");
    expect(due("overdue").body).toBe(
      "INV/26-27/0001: Mrs. Sangeetha has been due since 17 Oct 2026 and is not paid in full.",
    );
  });

  it("is written in the reader's language", () => {
    expect(due("today", "ta").body).toContain("இன்று");
    expect(due("overdue", "ar").subject).toContain("فاتورة مستحقة");
  });
});

describe("a production order that was dispatched", () => {
  const CONTRACT = "5d4c3b2a-1f0e-4d9c-8b7a-6f5e4d3c2b1a";
  const dispatched = (locale = "en") =>
    renderNotificationEmail(
      job({
        kind: "dispatch_payment_due",
        subject: "PRD/26-27/0001: Mrs. Sangeetha",
        leadId: null,
        projectId: PROJECT,
        activityKind: null,
        dueAt: null,
        note: "On dispatch",
        contractId: CONTRACT,
        productionOrderId: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
        to: { address: "anil@blacker.example", name: "Anil", locale },
      }),
      at,
    );

  it("names the payment line that is now to be invoiced, and leads to the contract", () => {
    const mail = dispatched();
    expect(mail.subject).toBe("Dispatched, payment to invoice: PRD/26-27/0001: Mrs. Sangeetha");
    expect(mail.body).toBe(
      'PRD/26-27/0001: Mrs. Sangeetha was dispatched. The payment "On dispatch" of its contract is now to be invoiced.',
    );
    expect(mail.url).toBe(`https://designos.example.test/t/blacker/contracts/${CONTRACT}`);
  });

  it("is written in the reader's language", () => {
    expect(dispatched("ta").body).toContain("On dispatch");
    expect(dispatched("ta").subject).toContain("அனுப்பப்பட்டது");
    expect(dispatched("ar").subject).toContain("تم الشحن");
  });
});

describe("a task of the schedule that names a payment and was finished", () => {
  const CONTRACT = "5d4c3b2a-1f0e-4d9c-8b7a-6f5e4d3c2b1a";
  const finished = (locale = "en") =>
    renderNotificationEmail(
      job({
        kind: "milestone_payment_due",
        subject: "Handover: Mrs. Sangeetha",
        leadId: null,
        projectId: PROJECT,
        activityKind: null,
        dueAt: null,
        note: "On handover",
        contractId: CONTRACT,
        to: { address: "anil@blacker.example", name: "Anil", locale },
      }),
      at,
    );

  it("names the payment line that is now to be invoiced, and leads to the contract", () => {
    const mail = finished();
    expect(mail.subject).toBe("Finished, payment to invoice: Handover: Mrs. Sangeetha");
    expect(mail.body).toBe(
      'Handover: Mrs. Sangeetha is finished. The payment "On handover" of the contract is now to be invoiced.',
    );
    expect(mail.url).toBe(`https://designos.example.test/t/blacker/contracts/${CONTRACT}`);
  });

  it("is written in the reader's language", () => {
    expect(finished("ta").subject).toContain("முடிந்தது");
    expect(finished("ar").body).toContain("On handover");
  });
});

describe("a render that someone asked for and that is finished", () => {
  const DESIGN = "7f6e5d4c-3b2a-4c1d-9e8f-0a1b2c3d4e5f";
  const finished = (note: string, locale = "en") =>
    renderNotificationEmail(
      job({
        kind: "render_done",
        subject: "Living: First look",
        leadId: null,
        projectId: PROJECT,
        activityKind: null,
        dueAt: null,
        note,
        designId: DESIGN,
        to: { address: "deepa@blacker.example", name: "Deepa", locale },
      }),
      at,
    );

  it("says that the picture is there, and leads to the design", () => {
    const mail = finished("done");
    expect(mail.subject).toBe("Render finished: Living: First look");
    expect(mail.body).toBe("Living: First look: the render is ready. It is among the design’s pictures.");
    expect(mail.url).toBe(`https://designos.example.test/t/blacker/projects/${PROJECT}/designs/${DESIGN}`);
  });

  it("says so when it could not be made, in the reader's language", () => {
    expect(finished("failed").body).toContain("could not be made");
    expect(finished("failed", "ta").body).toContain("முடியவில்லை");
    expect(finished("done", "ar").subject).toContain("اكتمل الإخراج");
  });

  it("words an allowance of renders that is running low", () => {
    const low = renderNotificationEmail(
      job({
        kind: "quota_warning",
        subject: "render:final",
        leadId: null,
        activityKind: null,
        dueAt: null,
        used: 16,
        cap: 20,
      }),
      at,
    );
    expect(low.body).toContain("Final renders today: 16 of 20 used.");
  });
});

describe("a client's answer to a design that was shown to them", () => {
  const DESIGN = "8a7b6c5d-4e3f-4a2b-9c1d-0e9f8a7b6c5d";
  const answered = (note: string, locale = "en") =>
    renderNotificationEmail(
      job({
        kind: "design_answered",
        subject: "Warm and plain",
        leadId: null,
        projectId: PROJECT,
        activityKind: null,
        dueAt: null,
        note,
        designId: DESIGN,
        to: { address: "deepa@blacker.example", name: "Deepa", locale },
      }),
      at,
    );

  it("says what the client answered, and leads to the design, where their words are", () => {
    const yes = answered("approved");
    expect(yes.subject).toBe("The client answered: Warm and plain");
    expect(yes.body).toBe("Warm and plain: the client approved the design.");
    expect(yes.url).toBe(`https://designos.example.test/t/blacker/projects/${PROJECT}/designs/${DESIGN}`);
    expect(answered("changes_requested").body).toBe(
      "Warm and plain: the client asked for changes. Their words are on the design’s page.",
    );
  });

  it("is written in the reader's language", () => {
    expect(answered("approved", "ta").body).toContain("ஏற்றார்");
    expect(answered("changes_requested", "ar").body).toContain("تعديلات");
  });
});
