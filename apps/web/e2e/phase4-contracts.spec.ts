import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { expectNoA11yViolations, signIn, USERS } from "./helpers";

// The second test starts a contract with the template the first one made.
test.describe.configure({ mode: "serial" });

const RUN = String(Date.now()).slice(-6);
const CLIENT = `Contract client ${RUN}`;
const PROJECT = `Contract project ${RUN}`;
const TEMPLATE = `Villa agreement ${RUN}`;
const CLAUSE = `Warranty ${RUN}`;
const SAMPLE = "Interior works agreement (sample wording)";
// Where the second test leaves the project and its signed contract, for the third.
let projectUrl = "";
let contractUrl = "";

/**
 * Contract wording (Phase 4 S3). The sales manager keeps a clause in the library and writes a template with it:
 * sections, clauses typed and taken from the library, merge fields. What is written like a merge field but is none
 * is pointed out while typing.
 */
test("the manager keeps a clause library and writes a contract template", async ({ page }) => {
  await signIn(page, USERS.sales);
  await page.waitForURL(/\/t\/blacker$/);
  await page.goto("/t/blacker/settings");
  await page.getByRole("link", { name: "Contract templates" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Contract templates" })).toBeVisible();
  const templates = page.getByRole("region", { name: "Templates" });
  // Blacker starts with the sample wording as its default.
  await expect(templates.getByRole("listitem").filter({ hasText: SAMPLE })).toContainText("Default");

  // A clause for the library.
  const library = page.getByRole("region", { name: "Clause library" });
  await library.getByLabel("Title").last().fill(CLAUSE);
  await library
    .getByLabel("Clause", { exact: true })
    .last()
    .fill("The works carry a warranty of one year from handover.");
  await library.getByRole("button", { name: "Add to the library" }).click();
  await expect(library.getByRole("heading", { level: 3, name: CLAUSE })).toBeVisible();
  // The same title twice is refused.
  await library.getByLabel("Title").last().fill(CLAUSE);
  await library.getByLabel("Clause", { exact: true }).last().fill("Again.");
  await library.getByRole("button", { name: "Add to the library" }).click();
  await expect(library.getByRole("alert")).toContainText("Another clause already has this title.");
  await expectNoA11yViolations(page, "contract templates (en)");

  // A template: a typed clause with merge fields, and the clause from the library.
  await templates.getByLabel("Name of a new template").fill(TEMPLATE);
  await templates.getByRole("button", { name: "Add a template" }).click();
  await expect(page.getByRole("heading", { level: 1, name: TEMPLATE })).toBeVisible();
  await expect(page.getByText("No wording yet. Add a section to start.")).toBeVisible();
  await page.getByRole("button", { name: "Add a section" }).click();
  await page.getByLabel("Heading", { exact: true }).fill("Parties");
  const parties = page.getByRole("region", { name: "Parties", exact: true });
  await parties
    .getByLabel("Clause 1.1", { exact: true })
    .fill("Between {{workspace.name}} and {{clinet.name}}.");
  const check = page.getByRole("region", { name: "To check" });
  await expect(check).toContainText("{{clinet.name}} is not a merge field.");
  await parties
    .getByLabel("Clause 1.1", { exact: true })
    .fill("Between {{workspace.name}} and {{client.name}}.");
  await expect(check).toHaveCount(0);
  await parties.getByLabel("From the library", { exact: true }).selectOption({ label: CLAUSE });
  await parties.getByRole("button", { name: "Add this clause to Parties" }).click();
  await expect(parties.getByLabel("Clause 1.2", { exact: true })).toHaveValue(
    "The works carry a warranty of one year from handover.",
  );
  // The library clause first, then back again.
  await parties.getByRole("button", { name: "Move clause 1.2 up" }).click();
  await expect(parties.getByLabel("Clause 1.1", { exact: true })).toHaveValue(
    "The works carry a warranty of one year from handover.",
  );
  await parties.getByRole("button", { name: "Move clause 1.1 down" }).click();
  await expect(parties.getByLabel("Clause 1.1", { exact: true })).toHaveValue(
    "Between {{workspace.name}} and {{client.name}}.",
  );
  // A section without a heading is not saved.
  await page.getByRole("button", { name: "Add a section" }).click();
  await expect(page.getByText("There are changes that are not saved yet.")).toBeVisible();
  await page.getByRole("button", { name: "Save the wording" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Every section needs a heading" })).toBeVisible();
  await page.getByRole("button", { name: "Remove the section Section 2" }).click();
  await page.getByText("Merge fields", { exact: true }).click();
  await expect(page.getByText("{{contract.total_words}}")).toBeVisible();
  await expectNoA11yViolations(page, "contract template (en)");
  await page.getByRole("button", { name: "Save the wording" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();

  await page.getByRole("link", { name: "Back to contract templates" }).click();
  const made = templates.getByRole("listitem").filter({ hasText: TEMPLATE });
  await expect(made).toContainText("Sections: 1. Clauses: 2.");
  await expect(made).not.toContainText("Default");
});

/**
 * Contracts (Phase 4 S2). A quote the client has accepted becomes a contract with one click: it keeps the value as
 * the quote was worked out, with its tax and its payment schedule. The sales manager changes the retention while
 * it is a draft, marks it as sent for signature and records who signed; the project and the quote show it.
 */
test("an accepted quote becomes a contract, which is sent and signed", async ({ page }) => {
  test.setTimeout(240_000); // a long path, and the first PDF starts the worker's browser
  await signIn(page, USERS.sales);
  await page.waitForURL(/\/t\/blacker$/);

  // A client, a project and a quote of 1,00,000 with 18% GST on top and the usual schedule.
  await page.goto("/t/blacker/clients/new");
  await page.getByLabel("Name", { exact: true }).fill(CLIENT);
  await page.getByLabel("Phone").fill(`97${RUN}22`);
  await page.getByRole("button", { name: "Save client" }).click();
  await expect(page.getByRole("heading", { level: 1, name: CLIENT })).toBeVisible();
  await page.getByRole("region", { name: "Projects" }).getByRole("link", { name: "Add a project" }).click();
  await page.getByLabel("Project name").fill(PROJECT);
  await page.getByRole("button", { name: "Save project" }).click();
  await expect(page.getByRole("heading", { level: 1, name: PROJECT })).toBeVisible();
  projectUrl = page.url();
  await expect(page.getByRole("region", { name: "Contracts" })).toHaveCount(0);
  await page.getByRole("region", { name: "Quotes" }).getByRole("button", { name: "Start a quote" }).click();
  await page.waitForURL(/\/t\/blacker\/quotes\/[0-9a-f-]{36}$/);
  const quoteUrl = page.url();
  await page.getByLabel("Title", { exact: true }).fill("Bedroom works");
  await page.getByRole("button", { name: "Add a room or section" }).click();
  await page.getByLabel("Room or section").fill("Bedroom");
  const bedroom = page.getByRole("region", { name: "Bedroom", exact: true });
  await bedroom.getByRole("button", { name: "Add a line" }).click();
  const line = bedroom.locator("ol > li").nth(0);
  await line.getByLabel("Description").fill("Wardrobe");
  await line.getByLabel("Type").selectOption({ label: "Lump sum" });
  await line.getByLabel("Lump sum", { exact: true }).fill("100000");
  await page
    .getByRole("region", { name: "Payment schedule" })
    .getByRole("button", { name: "Use 60 / 30 / 10" })
    .click();
  await page.getByRole("button", { name: "Save the quote" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();

  // No contract before the client has accepted.
  const steps = page.getByRole("region", { name: "Next steps" });
  await steps.getByRole("button", { name: "Issue the quote" }).click();
  await steps.getByRole("button", { name: "Yes, go ahead" }).click();
  await expect(page.getByText("Issued", { exact: true })).toBeVisible();
  const onQuote = page.getByRole("region", { name: "Contract", exact: true });
  await expect(onQuote).toHaveCount(0);
  await steps.getByRole("button", { name: "Mark as accepted" }).click();
  await steps.getByRole("button", { name: "Yes, go ahead" }).click();
  await expect(page.getByText("Accepted", { exact: true })).toBeVisible();
  await expect(onQuote).toContainText("The client has accepted this quote.");
  // With more than one template, the wording is chosen; the default is offered first.
  await expect(onQuote.getByLabel("Wording").locator("option:checked")).toHaveText(SAMPLE);
  await expect(onQuote.getByLabel("Wording").getByRole("option", { name: TEMPLATE })).toHaveCount(1);
  await onQuote.getByRole("button", { name: "Make the contract" }).click();

  // The contract: the quote's figures, taken apart, and its schedule.
  await page.waitForURL(/\/t\/blacker\/contracts\/[0-9a-f-]{36}$/);
  contractUrl = page.url();
  await expect(page.getByRole("heading", { level: 1, name: /^C-\d{4}-\d{4}: Bedroom works$/ })).toBeVisible();
  const number = ((await page.getByRole("heading", { level: 1 }).innerText()).split(":")[0] ?? "").trim();
  await expect(page.getByText("Draft", { exact: true })).toBeVisible();
  await expect(page.getByText(/^From quote Q-\d{4}-\d{4}, version 1$/)).toBeVisible();
  const agreed = page.getByRole("region", { name: "What was agreed" });
  await expect(agreed).toContainText("Taxable amount");
  await expect(agreed).toContainText("₹1,00,000");
  await expect(agreed).toContainText("CGST 9%");
  await expect(agreed).toContainText("SGST 9%");
  await expect(agreed).toContainText("₹9,000");
  await expect(agreed).toContainText("Contract value");
  await expect(agreed).toContainText("₹1,18,000");
  await expect(agreed).toContainText("One lakh eighteen thousand rupees only");
  const schedule = page.getByRole("region", { name: "Payment schedule" });
  for (const part of ["Main advance", "₹70,800", "₹35,400", "₹11,800"])
    await expect(schedule).toContainText(part);
  const history = page.getByRole("region", { name: "History" });
  await expect(history).toContainText(/Prepared by .+ on .+\./);
  // The sample wording, with its merge fields filled in from this contract.
  const wording = page.getByRole("region", { name: "Wording", exact: true });
  await expect(wording).toContainText("1. Parties");
  await expect(wording).toContainText(
    `between Blacker Interiors ("the Company") and ${CLIENT} ("the Client") for the project ${PROJECT}.`,
  );
  await expect(wording).toContainText(
    "The price for the works is ₹1,18,000 (One lakh eighteen thousand rupees only)",
  );
  await expect(wording).not.toContainText("{{");
  await expectNoA11yViolations(page, "contract in draft (en)");

  // As a PDF: a draft, in English.
  const pdf = page.getByRole("region", { name: "PDF" });
  await expect(pdf).toContainText('This contract has not gone out yet: the PDF says "Draft" across it.');
  const waiting = page.waitForEvent("download", { timeout: 120_000 });
  await pdf.getByRole("button", { name: "Download PDF" }).click();
  const refused = pdf
    .getByRole("alert")
    .waitFor({ timeout: 120_000 })
    .then(async () => {
      throw new Error(`The page says: ${await pdf.getByRole("alert").innerText()}`);
    });
  refused.catch(() => undefined);
  const download = await Promise.race([waiting, refused]);
  expect(download.suggestedFilename()).toMatch(/^C-\d{4}-\d{4}-en\.pdf$/);
  const chunks: Buffer[] = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk as Buffer);
  const bytes = Buffer.concat(chunks);
  expect(bytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");
  expect(bytes.length).toBeGreaterThan(20_000);
  await expect(pdf).toContainText("The PDF is ready.");

  // A field that has nothing to give (the project has no address) keeps the contract from going out.
  const rewrite = page.locator("details").filter({ hasText: "Change the wording" });
  await rewrite.locator(":scope > summary").click();
  const scope = rewrite.getByRole("region", { name: "Scope of work", exact: true });
  await scope.getByRole("button", { name: "Add a clause to Scope of work" }).click();
  await scope
    .getByLabel("Clause 2.3", { exact: true })
    .fill("The works are carried out at {{property.address}}.");
  await expect(rewrite.getByRole("region", { name: "To check" })).toContainText(
    "{{property.address}} has nothing to give yet for this contract.",
  );
  await expectNoA11yViolations(page, "contract wording being changed (en)");
  await rewrite.getByRole("button", { name: "Save the wording" }).click();
  await expect(wording).toContainText("These merge fields cannot be filled in yet.");
  await expect(wording).toContainText("The works are carried out at {{property.address}}.");
  const blocked = page.getByRole("region", { name: "Next steps" });
  await blocked.getByRole("button", { name: "Mark as sent for signature" }).click();
  await expect(blocked.getByRole("alert")).toContainText(
    "The wording has merge fields that cannot be filled in.",
  );
  await expect(page.getByText("Draft", { exact: true })).toBeVisible();
  await scope.getByRole("button", { name: "Remove clause 2.3" }).click();
  await rewrite.getByRole("button", { name: "Save the wording" }).click();
  await expect(wording).not.toContainText("{{");

  // While it is a draft, the retention can be set; a percentage that is none is refused.
  const change = page.locator("details").filter({ hasText: "Change the title or the retention" });
  await change.locator(":scope > summary").click();
  await change.getByLabel("Retention (percent of each invoice held back until handover)").fill("500");
  await change.getByRole("button", { name: "Save", exact: true }).click();
  await expect(change.getByRole("alert")).toContainText("The retention is a percentage from 0 to 100");
  await change.getByLabel("Retention (percent of each invoice held back until handover)").fill("5");
  await change.getByRole("button", { name: "Save", exact: true }).click();
  await expect(agreed).toContainText("Retention: 5% of each invoice is held back until handover.");

  // Sent for signature: it can no longer be changed or removed.
  const next = page.getByRole("region", { name: "Next steps" });
  await next.getByRole("button", { name: "Mark as sent for signature" }).click();
  await expect(page.getByText("Sent for signature", { exact: true })).toBeVisible();
  await expect(history).toContainText(/Sent for signature by .+ on .+\./);
  await expect(wording).toContainText("The wording was fixed when the contract went out.");
  await expect(rewrite).toHaveCount(0);
  await expect(pdf).not.toContainText("has not gone out yet");
  await expect(change).toHaveCount(0);
  const summaries = page.locator("details > summary");
  await expect(summaries).toHaveText(["Cancel the contract"]);

  // Signed: who signed for the client is recorded, and nothing is left to do.
  await expect(next.getByLabel("Who signed for the client")).toHaveValue(CLIENT);
  await next.getByLabel("Who signed for the client").fill("Sangeetha R");
  await next.getByRole("button", { name: "Record the signature" }).click();
  await expect(page.getByText("Signed", { exact: true })).toBeVisible();
  await expect(history).toContainText(/Signed by Sangeetha R on .+\. Recorded by .+\./);
  // What is left to do at handover: release the 5% that the contract holds back.
  await expect(next.getByRole("button", { name: "Record the signature" })).toHaveCount(0);
  await expect(next.getByRole("button", { name: "Release the retention" })).toBeVisible();
  // Nothing about the contract itself can be opened and changed any more; its value changes by a change order.
  await expect(summaries).toHaveText(["Write a change order"]);

  // The signed copy: attached, listed with who attached it, and handed back exactly as it was.
  const copy = page.getByRole("region", { name: "Signed copy" });
  await expect(copy).toContainText("No signed copy has been attached yet.");
  await expect(copy).toContainText("Aadhaar eSign or a qualified signature is signed outside this app");
  const scan = Buffer.from("%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n");
  await copy
    .getByLabel("File", { exact: true })
    .setInputFiles({ name: "Signed contract.pdf", mimeType: "application/pdf", buffer: scan });
  await copy.getByRole("button", { name: "Attach the signed copy" }).click();
  const attached = copy.getByRole("listitem");
  await expect(attached).toHaveCount(1);
  await expect(attached).toContainText("Signed contract.pdf");
  await expect(attached).toContainText(/Attached by .+ on .+\./);
  const saving = page.waitForEvent("download");
  await attached.getByRole("link", { name: "Signed contract.pdf" }).click();
  const saved = await saving;
  expect(saved.suggestedFilename()).toBe("Signed contract.pdf");
  const parts: Buffer[] = [];
  for await (const part of await saved.createReadStream()) parts.push(part as Buffer);
  expect(Buffer.compare(Buffer.concat(parts), scan)).toBe(0);
  // What is called a PDF but is none is refused.
  await copy.getByLabel("File", { exact: true }).setInputFiles({
    name: "notes.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("<html>no</html>"),
  });
  await copy.getByRole("button", { name: "Attach the signed copy" }).click();
  await expect(copy.getByRole("alert")).toContainText("The file is not a PDF, a JPEG or a PNG.");
  await expect(attached).toHaveCount(1);
  await expectNoA11yViolations(page, "signed contract (en)");

  // The project lists it; the quote points to it and can no longer be deleted.
  await page.goto(projectUrl);
  const listed = page.getByRole("region", { name: "Contracts" }).getByRole("listitem");
  await expect(listed).toHaveCount(1);
  await expect(listed).toContainText(number);
  await expect(listed).toContainText("Signed");
  await expect(listed).toContainText("₹1,18,000");
  await page.goto(quoteUrl);
  await expect(onQuote.getByRole("link", { name: number })).toBeVisible();
  await expect(onQuote).toContainText("Signed");
  await expect(page.getByText("This quote has a contract, so it cannot be deleted.")).toBeVisible();
  await expect(page.getByText("Delete the quote")).toHaveCount(0);

  // The same contract in Arabic, right to left.
  await page.goto(contractUrl);
  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("region", { name: "ما تم الاتفاق عليه" })).toContainText("قيمة العقد");
  await expect(page.getByText("موقَّع", { exact: true })).toBeVisible();
  await expectNoA11yViolations(page, "signed contract (ar)");
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
});

/**
 * Invoices (Phase 4 S5). The signed contract is invoiced milestone by milestone: a tax invoice is raised in draft
 * with the milestone's share of the contract, and issuing it gives it the next number of the financial year.
 */
test("the signed contract is invoiced by milestone, and the invoice is issued with a number", async ({
  page,
}) => {
  test.setTimeout(180_000); // printing the invoice may start the worker's browser
  await signIn(page, USERS.sales);
  await page.waitForURL(/\/t\/blacker$/);
  await page.goto(contractUrl);
  const invoices = page.getByRole("region", { name: "Invoices" });
  const advance = invoices.getByRole("row").filter({ hasText: "Main advance (60%)" });
  await expect(advance).toContainText("₹70,800");
  await expect(invoices.getByRole("row")).toHaveCount(4); // the heading and the three milestones
  await advance.getByRole("button", { name: "Raise a tax invoice for Main advance" }).click();

  // A draft: no number yet, the milestone's share of the contract, and what it would lack if issued now.
  await page.waitForURL(/\/t\/blacker\/invoices\/[0-9a-f-]{36}$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Draft tax invoice: Main advance" }),
  ).toBeVisible();
  await expect(page.getByText("Draft", { exact: true })).toBeVisible();
  const amounts = page.getByRole("region", { name: "Amounts" });
  await expect(amounts).toContainText("Taxable amount");
  await expect(amounts).toContainText("₹60,000");
  await expect(amounts).toContainText("CGST 9%");
  await expect(amounts).toContainText("₹5,400");
  await expect(amounts).toContainText("Invoice total");
  await expect(amounts).toContainText("₹70,800");
  await expect(amounts).toContainText("Seventy thousand eight hundred rupees only");
  // The contract holds back 5% until handover: this invoice's share of it, and what is to be paid now.
  await expect(amounts).toContainText("Held back until handover (retention)");
  await expect(amounts).toContainText("₹3,540");
  await expect(amounts).toContainText("₹67,260");
  const lacking = page.getByRole("note");
  await expect(lacking).toContainText("Issued now, this invoice would lack:");
  await expect(lacking).toContainText("Your tax registration number.");
  await expectNoA11yViolations(page, "draft invoice (en)");

  // Issued: it has its number, says who it is from and for, and offers nothing more.
  const issue = page.getByRole("region", { name: "Issue the invoice" });
  await issue.getByLabel("Client's tax number, if they have one (optional)").fill("33aaacb1234c1z5");
  await issue.getByLabel("Note on the invoice (optional)").fill("Thank you.");
  await issue.getByRole("button", { name: "Issue the invoice" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: /^INV\/\d\d-\d\d\/\d{4}: Main advance$/ }),
  ).toBeVisible();
  const number = ((await page.getByRole("heading", { level: 1 }).innerText()).split(":")[0] ?? "").trim();
  await expect(page.getByText("Issued", { exact: true })).toBeVisible();
  const says = page.getByRole("region", { name: "What the invoice says" });
  await expect(says).toContainText("Blacker Interiors");
  await expect(says).toContainText(CLIENT);
  await expect(says).toContainText("33AAACB1234C1Z5");
  await expect(says).toContainText("Thank you.");
  await expect(page.getByRole("region", { name: "History" })).toContainText(/Issued by .+ on .+\./);
  await expect(issue).toHaveCount(0);
  await expectNoA11yViolations(page, "issued invoice (en)");

  // As a PDF, named after its number.
  const pdf = page.getByRole("region", { name: "PDF" });
  const waiting = page.waitForEvent("download", { timeout: 120_000 });
  await pdf.getByRole("button", { name: "Download PDF" }).click();
  const refused = pdf
    .getByRole("alert")
    .waitFor({ timeout: 120_000 })
    .then(async () => {
      throw new Error(`The page says: ${await pdf.getByRole("alert").innerText()}`);
    });
  refused.catch(() => undefined);
  const download = await Promise.race([waiting, refused]);
  expect(download.suggestedFilename()).toBe(`${number.replace(/\//g, "-")}-en.pdf`);
  const chunks: Buffer[] = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk as Buffer);
  expect(Buffer.concat(chunks).subarray(0, 5).toString("latin1")).toBe("%PDF-");

  // Money arrives in two parts: each gets a receipt number, and the invoice follows.
  const payments = page.getByRole("region", { name: "Payments" });
  await expect(payments).toContainText("No payment has been recorded yet.");
  await expect(payments.getByLabel("Amount (INR)")).toHaveValue("70800");
  await payments.getByLabel("Amount (INR)").fill("99999");
  await payments.getByRole("button", { name: "Record the payment" }).click();
  await expect(payments.getByRole("alert")).toContainText(
    "That is more than is still to come on this invoice.",
  );
  await payments.getByLabel("Amount (INR)").fill("50000");
  await payments.getByLabel("Reference (UTR, cheque or transfer number)").fill(`UTR${RUN}`);
  await payments.getByRole("button", { name: "Record the payment" }).click();
  await expect(page.getByText("Partly paid", { exact: true })).toBeVisible();
  const received = payments.getByRole("listitem");
  await expect(received).toHaveCount(1);
  await expect(received).toContainText(/RCT\/\d\d-\d\d\/\d{4}/);
  await expect(received).toContainText(`Reference: UTR${RUN}`);
  await expect(payments).toContainText("₹50,000");
  await expect(payments).toContainText("₹20,800");
  // Its receipt, as a PDF named after its number.
  const receipt = page.waitForEvent("download", { timeout: 120_000 });
  await received.getByRole("button", { name: /^Download receipt RCT/ }).click();
  expect((await receipt).suggestedFilename()).toMatch(/^RCT-\d\d-\d\d-\d{4}-en\.pdf$/);
  // The same reference again is usually the same money typed twice: it is taken only when that is meant.
  await expect(payments.getByLabel("Amount (INR)")).toHaveValue("20800");
  await payments.getByLabel("Reference (UTR, cheque or transfer number)").fill(`UTR${RUN}`);
  await payments.getByRole("button", { name: "Record the payment" }).click();
  await expect(payments.getByRole("alert")).toContainText("Another payment already carries this reference.");
  await payments
    .getByLabel("Another payment already carries this reference, and this is a different payment")
    .check();
  await payments.getByRole("button", { name: "Record the payment" }).click();
  await expect(page.getByText("Paid", { exact: true })).toBeVisible();
  await expect(received).toHaveCount(2);
  await expect(payments.getByRole("button", { name: "Record the payment" })).toHaveCount(0);
  await expectNoA11yViolations(page, "paid invoice (en)");

  // The contract shows the number against the milestone; the project lists the invoice.
  await page.getByRole("link", { name: /^Contract C-/ }).click();
  await expect(advance.getByRole("link", { name: number })).toBeVisible();
  await expect(advance).toContainText("Paid");
  await expect(advance.getByRole("button", { name: "Raise a proforma for Main advance" })).toBeVisible();
  // The contract's money at a glance: the advance is invoiced and received, the rest is still to be invoiced.
  const glance = page.getByRole("region", { name: "Money at a glance" });
  await expect(glance.getByRole("term")).toHaveText([
    "Contract value",
    "Invoiced",
    "Still to invoice",
    "Received",
    "Invoiced and still to come",
  ]);
  await expect(glance.getByRole("definition")).toHaveText([
    "₹1,18,000",
    "₹70,800",
    "₹47,200",
    "₹70,800",
    "₹0",
  ]);
  await page.goto(projectUrl);
  await expect(glance.getByRole("term").first()).toHaveText("Signed contract");
  await expect(glance.getByRole("definition")).toHaveText([
    "₹1,18,000",
    "₹70,800",
    "₹47,200",
    "₹70,800",
    "₹0",
  ]);
  const listed = page.getByRole("region", { name: "Invoices" }).getByRole("listitem");
  await expect(listed).toHaveCount(1);
  await expect(listed).toContainText(number);
  await expect(listed).toContainText("₹70,800");
  await expect(listed).toContainText("Tax invoice · Main advance");

  // The list of what is due: nothing of this project, since its one invoice is paid.
  await page.goto("/t/blacker/invoices");
  await expect(page.getByRole("heading", { level: 1, name: "Invoices" })).toBeVisible();
  await expect(page.getByRole("link", { name: number })).toHaveCount(0);
  await page.getByRole("link", { name: "Show paid invoices too" }).click();
  const paidRow = page.getByRole("row").filter({ hasText: number });
  await expect(paidRow).toContainText("Paid");
  await expect(paidRow).toContainText(CLIENT);
  await expect(paidRow).toContainText("Not due");
  await expectNoA11yViolations(page, "invoices that are due (en)");

  // For the accountant: the month's invoices as a spreadsheet file and as vouchers for Tally.
  const exports = page.getByRole("region", { name: "For your accountant" });
  const csvFile = page.waitForEvent("download");
  await exports.getByRole("button", { name: "Invoices and credit notes (CSV)" }).click();
  const csv = await csvFile;
  expect(csv.suggestedFilename()).toMatch(/^invoices-\d{4}-\d\d-01-to-\d{4}-\d\d-\d\d\.csv$/);
  const sheet = await readFile(await csv.path(), "utf8");
  expect(sheet).toContain("Type,Number,Date,");
  expect(sheet).toContain(`Tax invoice,${number},`);
  expect(sheet).toContain(CLIENT);
  const xmlFile = page.waitForEvent("download");
  await exports.getByRole("button", { name: "Vouchers for Tally (XML)" }).click();
  const xml = await xmlFile;
  expect(xml.suggestedFilename()).toMatch(/^tally-\d{4}-\d\d-01-to-\d{4}-\d\d-\d\d\.xml$/);
  const vouchers = await readFile(await xml.path(), "utf8");
  expect(vouchers).toContain(`<VOUCHERNUMBER>${number}</VOUCHERNUMBER>`);
  expect(vouchers).toContain(`<PARTYLEDGERNAME>${CLIENT}</PARTYLEDGERNAME>`);
  // Days the wrong way round are sent back with the reason.
  await exports.getByLabel("From").fill("2026-12-31");
  await exports.getByLabel("To", { exact: true }).fill("2026-01-01");
  await exports.getByRole("button", { name: "Payments (CSV)" }).click();
  await expect(exports.getByRole("alert")).toContainText("Choose a first day that is not after the last");

  // An invoice raised by mistake is taken back with a credit note; its milestone is then free again.
  await page.goto(contractUrl);
  const DISPATCH = "After dispatch of materials from the factory";
  const dispatch = invoices.getByRole("row").filter({ hasText: `${DISPATCH} (30%)` });
  await dispatch.getByRole("button", { name: `Raise a tax invoice for ${DISPATCH}` }).click();
  await page.waitForURL(/\/t\/blacker\/invoices\/[0-9a-f-]{36}$/);
  await page
    .getByRole("region", { name: "Issue the invoice" })
    .getByRole("button", { name: "Issue the invoice" })
    .click();
  await expect(page.getByText("Issued", { exact: true })).toBeVisible();
  const settle = page.getByRole("region", { name: "Payments" });
  await settle.getByText("Issue a credit note", { exact: true }).click();
  await expect(settle.getByLabel("Amount to take back (INR)")).toHaveValue("35400");
  await settle.getByLabel("Reason").fill("Raised too early");
  await settle.getByRole("button", { name: "Issue the credit note" }).click();
  await expect(page.getByText("Credited", { exact: true })).toBeVisible();
  await expect(settle).toContainText(/CN\/\d\d-\d\d\/\d{4}/);
  await expect(settle).toContainText("Raised too early");
  await expect(settle).toContainText("Taken back by credit notes");
  const creditPdf = page.waitForEvent("download", { timeout: 120_000 });
  await settle.getByRole("button", { name: /^Download credit note CN/ }).click();
  expect((await creditPdf).suggestedFilename()).toMatch(/^CN-\d\d-\d\d-\d{4}-en\.pdf$/);
  await page.getByRole("link", { name: /^Contract C-/ }).click();
  await expect(dispatch.getByRole("button", { name: `Raise a tax invoice for ${DISPATCH}` })).toBeVisible();

  // Handover: the retention is released, once.
  const steps = page.getByRole("region", { name: "Next steps" });
  await steps.getByRole("button", { name: "Release the retention" }).click();
  await expect(page.getByRole("region", { name: "History" })).toContainText(
    /Retention released by .+ on .+\./,
  );
  await expect(steps).toHaveCount(0);
});

/**
 * Change orders (Phase 4 S8). After signing, the contract's value changes only through a change order. It is
 * written as lines that add or take off, shows what it would do to the value, and counts once the client's
 * agreement is recorded; the lines that are still to be invoiced then share what is left of the new value.
 */
test("a change order changes the signed contract's value, and what is still to be invoiced follows", async ({
  page,
}) => {
  test.setTimeout(180_000); // printing the change order may start the worker's browser
  await signIn(page, USERS.sales);
  await page.waitForURL(/\/t\/blacker$/);
  await page.goto(contractUrl);
  const changes = page.getByRole("region", { name: "Change orders" });
  await expect(changes).toContainText("No change order has been written.");
  await changes.getByText("Write a change order", { exact: true }).click();
  await changes.getByLabel("What it is about").fill(`Swing ${RUN}`);
  // A line that is half filled in is said, and what was typed is kept.
  await changes.getByLabel("Line 1: what").fill("A swing in the balcony");
  await changes.getByRole("button", { name: "Save the change order" }).click();
  await expect(changes.getByRole("alert")).toContainText("A line needs both what it is and its amount.");
  await expect(changes.getByLabel("Line 1: what")).toHaveValue("A swing in the balcony");
  await changes.getByLabel("Line 1: amount (INR)").fill("10000");
  await changes.getByLabel("Line 2: what").fill("The loft is left out");
  await changes.getByLabel("Line 2: amount (INR)").fill("5000");
  await changes.getByLabel("Line 2: added or taken off").selectOption({ label: "Taken off" });
  await changes.getByRole("button", { name: "Save the change order" }).click();

  // A draft: 10,000 added and 5,000 taken off, with the contract's tax on the difference. Nothing has changed yet.
  const order = changes.getByRole("region", { name: `CO-1: Swing ${RUN}` });
  await expect(order.getByText("Draft", { exact: true })).toBeVisible();
  await expect(order).toContainText("Added: A swing in the balcony");
  await expect(order).toContainText("Taken off: The loft is left out");
  await expect(order).toContainText("+₹5,900");
  const figures = order.getByRole("definition");
  await expect(order.getByRole("term").last()).toHaveText("Contract value if agreed");
  await expect(figures.last()).toHaveText("₹1,23,900");
  const invoices = page.getByRole("region", { name: "Invoices" });
  await expect(invoices).toContainText("₹35,400");
  await expectNoA11yViolations(page, "contract with a draft change order (en)");
  // The draft as a PDF, to hand to the client to sign.
  const waiting = page.waitForEvent("download", { timeout: 120_000 });
  await order.getByRole("button", { name: "Download CO-1 as PDF" }).click();
  expect((await waiting).suggestedFilename()).toMatch(/^C-\d{4}-\d{4}-CO-1-en\.pdf$/);

  // The client agrees: the contract is worth more, and the two lines that are left share the rest at 30 to 10.
  await order.getByText("Record the client's agreement to CO-1", { exact: true }).click();
  await expect(order.getByLabel("Who agreed for the client")).toHaveValue(CLIENT);
  await order.getByRole("button", { name: "Record the agreement" }).click();
  await expect(order.getByText("Agreed", { exact: true })).toBeVisible();
  await expect(order).toContainText(`Agreed by ${CLIENT} on`);
  await expect(order.getByRole("term").last()).toHaveText("Contract value after");
  // Agreed is agreed: it can still be printed, and nothing else.
  await expect(order.getByRole("button")).toHaveCount(1);
  await expect(order.getByRole("button", { name: "Download CO-1 as PDF" })).toBeVisible();
  await expect(invoices.getByRole("row").filter({ hasText: "Main advance (60%)" })).toContainText("₹70,800");
  await expect(invoices).toContainText("₹39,825");
  await expect(invoices).toContainText("₹13,275");
  await expect(invoices).not.toContainText("₹35,400");
  await expect(page.getByRole("region", { name: "Payment schedule" })).toContainText(
    "These are the amounts first agreed.",
  );
  await expect(page.getByRole("region", { name: "Money at a glance" }).getByRole("definition")).toHaveText([
    "₹1,23,900",
    "₹70,800",
    "₹53,100",
    "₹70,800",
    "₹0",
  ]);

  // The next invoice is for the line's new amount.
  await invoices
    .getByRole("row")
    .filter({ hasText: "(10%)" })
    .getByRole("button", { name: /^Raise a tax invoice for / })
    .click();
  await page.waitForURL(/\/t\/blacker\/invoices\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("region", { name: "Amounts" })).toContainText("₹13,275");

  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await page.goto(contractUrl);
  await expect(page.getByRole("heading", { level: 2, name: "أوامر التغيير" })).toBeVisible();
  await expectNoA11yViolations(page, "contract with change orders (ar)");
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
});

/**
 * Billing settings (Phase 4 S5). The owner says how the firm is paid and what its tax number is; the page lists
 * what an invoice would still lack. The settings are put back as they were at the end.
 */
test("the owner fills in the billing settings, and is told what is still missing", async ({ page }) => {
  await signIn(page, USERS.admin);
  await page.waitForURL(/\/t\/blacker$/);
  await page.goto("/t/blacker/settings");
  await page.getByRole("link", { name: "Billing", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Billing" })).toBeVisible();
  const lacking = page.getByRole("note");
  await expect(lacking).toContainText("Your tax registration number.");
  await expect(lacking).toContainText("A way to pay you: a UPI ID or a bank account.");
  await expect(lacking).toContainText("The HSN or SAC code of your work.");
  await expect(page.getByLabel("Tax invoices")).toHaveValue("INV");
  await expect(page.getByLabel("Days until an invoice is due")).toHaveValue("7");
  await expect(page.getByLabel("Sales ledger")).toHaveValue("Sales");
  await expect(page.getByLabel("Rounding ledger")).toHaveValue("Round Off");
  await expectNoA11yViolations(page, "billing settings (en)");

  // A UPI ID without the name shown to the payer is half a way to pay.
  await page.getByLabel("Tax registration number (GSTIN, TRN or VAT number)").fill("33aabcu9603r1zm");
  await page.getByLabel("UPI ID").fill("blacker@okbank");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Give the UPI ID and the name" })).toBeVisible();
  await page.getByLabel("Name shown to the payer").fill("Blacker Interiors");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Tax registration number (GSTIN, TRN or VAT number)")).toHaveValue(
    "33AABCU9603R1ZM",
  );
  await expect(lacking).not.toContainText("Your tax registration number.");
  await expect(lacking).not.toContainText("A way to pay you");
  await expect(lacking).toContainText("The HSN or SAC code of your work.");

  // As it was, for whoever comes next.
  await page.getByLabel("Tax registration number (GSTIN, TRN or VAT number)").fill("");
  await page.getByLabel("UPI ID").fill("");
  await page.getByLabel("Name shown to the payer").fill("");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(lacking).toContainText("Your tax registration number.");
});

/**
 * Production and billing (Phase 5 S6). A production order for the project names the payment of the signed
 * contract that falls due on dispatch (the second line of its schedule is offered first). When the order is
 * dispatched, whoever bills is told which payment to invoice; the invoice is not raised by itself.
 */
test("a production order is dispatched, and those who bill are told which payment to invoice", async ({
  page,
}) => {
  await signIn(page, USERS.admin);
  await page.waitForURL(/\/t\/blacker$/);
  const projectId = projectUrl.split("?")[0]?.split("/").pop() ?? "";
  await page.goto(`/t/blacker/production/new?project=${projectId}`);
  await expect(page.getByRole("heading", { level: 1, name: "New production order" })).toBeVisible();
  const payment = page.getByLabel("Payment that falls due on dispatch");
  await expect(payment).not.toHaveValue("");
  // "<contract number>: <the line's label>".
  const line = (await payment.locator("option:checked").innerText()).split(": ").slice(1).join(": ").trim();
  expect(line).not.toBe("");
  await page.getByLabel("What this job is").fill(`Wardrobes ${RUN}`);
  await page.getByLabel("Row 1: what is made").fill("Wardrobe");
  await page.getByLabel("Row 1: quantity").fill("1");
  await page.getByRole("button", { name: "Save the production order" }).click();
  await page.waitForURL(/\/t\/blacker\/production\/[0-9a-f-]{36}$/);
  const number = (await page.getByRole("heading", { level: 1 }).innerText()).trim();
  expect(number).toMatch(/^PRD\/\d\d-\d\d\/\d{4}$/);
  await expect(page.getByRole("region", { name: "Details" })).toContainText(line);

  const next = page.getByRole("region", { name: "What next" });
  const now = page.locator('[aria-current="step"]');
  for (const stage of ["Cutting", "Edge banding", "Assembly", "Quality check", "Dispatch"]) {
    await next.getByRole("button", { name: `Move on to: ${stage}` }).click();
    await expect(now).toContainText(stage);
  }
  await expect(next).toContainText(`The people who bill will be told to raise the invoice for "${line}".`);
  await next.getByRole("button", { name: "Mark as dispatched" }).click();
  await expect(page.getByText("Dispatched", { exact: true })).toBeVisible();

  await page.goto("/t/blacker/notifications");
  const told = page.getByRole("listitem").filter({ hasText: number });
  await expect(told).toContainText("Goods dispatched: a payment is to be invoiced");
  await expect(told).toContainText(
    `was dispatched. The payment "${line}" of its contract is now to be invoiced.`,
  );
});

/**
 * Change requests (Phase 5 S8; P5-Q17). A change the client asks for is written down on the project's site
 * pages; whoever writes contracts takes it up by writing a change order on the signed contract, which names
 * the request. The request then shows the change order it became.
 */
test("a change asked for on site is written down and taken up by a change order", async ({ page }) => {
  await signIn(page, USERS.admin);
  await page.waitForURL(/\/t\/blacker$/);
  const projectId = projectUrl.split("?")[0]?.split("/").pop() ?? "";
  const WHAT = `A second loft ${RUN}`;
  await page.goto(`/t/blacker/projects/${projectId}/site/changes`);
  await expect(page.getByRole("heading", { level: 1, name: "Change requests" })).toBeVisible();
  const raising = page.getByRole("region", { name: "Write a change request down" });
  await raising.getByLabel("What is asked for").fill(WHAT);
  await raising.getByLabel("More about it").fill("Asked for during the site visit");
  await raising.getByRole("button", { name: "Save the change request" }).click();
  const request = page.getByRole("region", { name: new RegExp(`^Change request \\d+: ${WHAT}`) });
  await expect(request.getByText("Open", { exact: true })).toBeVisible();
  await expect(request).toContainText("Asked for by the client");
  await expectNoA11yViolations(page, "change requests (en)");

  // Taken up on the contract: the change order form opens with the request's words.
  await request.getByRole("link", { name: /^Write a change order on C-/ }).click();
  await page.waitForURL(/\/contracts\/[0-9a-f-]{36}\?changeRequest=/);
  const changes = page.getByRole("region", { name: "Change orders" });
  await expect(changes.getByRole("note")).toContainText(
    `${WHAT}. Saving this change order takes the request up.`,
  );
  await expect(changes.getByLabel("What it is about")).toHaveValue(WHAT);
  await changes.getByLabel("Line 1: what").fill("Loft above the study table");
  await changes.getByLabel("Line 1: amount (INR)").fill("12000");
  await changes.getByRole("button", { name: "Save the change order" }).click();
  await expect(changes.getByRole("region", { name: new RegExp(`^CO-\\d+: ${WHAT}`) })).toBeVisible();

  await page.goto(`/t/blacker/projects/${projectId}/site/changes`);
  await expect(request.getByText("Taken up", { exact: true })).toBeVisible();
  await expect(request).toContainText(/Taken up in change order CO-\d+/);
  await expect(request.getByRole("link", { name: /^Write a change order/ })).toHaveCount(0);
});

/**
 * The handover pack (Phase 5 S8; P5-Q16). The page says how things stand; whoever inspects notes the day and
 * the warranty; the pack is a PDF and a zip of the project's documents and photos.
 */
test("the owner notes the handover and downloads the pack: a PDF and a zip of the documents", async ({
  page,
}) => {
  test.setTimeout(180_000); // printing the pack may start the worker's browser
  await signIn(page, USERS.admin);
  await page.waitForURL(/\/t\/blacker$/);
  const projectId = projectUrl.split("?")[0]?.split("/").pop() ?? "";
  await page.goto(`/t/blacker/projects/${projectId}/site`);
  await page.getByRole("link", { name: "Handover", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Handover" })).toBeVisible();
  await expect(page.getByRole("note")).toContainText("The day of the handover is not set.");
  const facts = page.getByRole("region", { name: "How things stand" });
  await expect(facts).toContainText(/C-\d{4}-\d{4}: ₹/);

  const said = page.getByRole("region", { name: "What is said at handover" });
  await said.getByLabel("Day of the handover").fill("2026-11-20");
  await said.getByLabel("Warranty").fill("Hardware: 5 years from the maker.\nWoodwork: 1 year.");
  await said.getByRole("button", { name: "Save", exact: true }).click();
  await expect(said.getByText("Saved.", { exact: true })).toBeVisible();
  await expect(said.getByLabel("Day of the handover")).toHaveValue("2026-11-20");
  await expect(page.getByText("The day of the handover is not set.")).toHaveCount(0);
  await expectNoA11yViolations(page, "handover (en)");

  const pack = page.getByRole("region", { name: "The handover pack" });
  const pdf = page.waitForEvent("download", { timeout: 120_000 });
  await pack.getByRole("button", { name: "Download the handover PDF" }).click();
  expect((await pdf).suggestedFilename()).toBe("handover-en.pdf");
  const zipped = page.waitForEvent("download");
  await pack.getByRole("link", { name: "Download the documents and photos (zip)" }).click();
  expect((await zipped).suggestedFilename()).toBe("handover-documents.zip");
});
