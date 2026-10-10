import { expect, test } from "@playwright/test";
import { expectNoA11yViolations, signIn, USERS } from "./helpers";

const RUN = String(Date.now()).slice(-6);
const CLIENT = `Exit four client ${RUN}`;

/**
 * Phase 4 exit: contracts and billing work for a second workspace with another currency, tax and language. The
 * UAE workspace takes an accepted quote in dirhams with 5% VAT to a signed contract, invoices its advance, is
 * paid, and agrees a change order; what is still to be invoiced follows the new value. The same screens then read
 * right to left in Arabic. (Blacker's own path, with GST, is `phase4-contracts.spec.ts`.)
 */
test("the UAE workspace signs a contract in dirhams with VAT, invoices it, is paid and agrees a change order", async ({
  page,
}) => {
  test.setTimeout(240_000);
  await signIn(page, USERS.uaeSales);
  await page.waitForURL(/\/t\/test-interiors$/);
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl"); // the workspace's language is Arabic
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");

  // A client, a project and a quote of 10,000 dirhams with 5% VAT on top, in three parts.
  await page.goto("/t/test-interiors/clients/new");
  await page.getByLabel("Name", { exact: true }).fill(CLIENT);
  await page.getByLabel("Phone").fill(`050${RUN}4`);
  await page.getByRole("button", { name: "Save client" }).click();
  await page.getByRole("region", { name: "Projects" }).getByRole("link", { name: "Add a project" }).click();
  await page.getByLabel("Project name").fill(`Exit four villa ${RUN}`);
  await page.getByRole("button", { name: "Save project" }).click();
  await expect(page.getByRole("heading", { level: 1, name: `Exit four villa ${RUN}` })).toBeVisible();
  await page.getByRole("region", { name: "Quotes" }).getByRole("button", { name: "Start a quote" }).click();
  await page.waitForURL(/\/t\/test-interiors\/quotes\/[0-9a-f-]{36}$/);
  await page.getByLabel("Title", { exact: true }).fill("Majlis works");
  await page.getByRole("button", { name: "Add a room or section" }).click();
  await page.getByLabel("Room or section").fill("Majlis");
  const majlis = page.getByRole("region", { name: "Majlis", exact: true });
  await majlis.getByRole("button", { name: "Add a line" }).click();
  const line = majlis.locator("ol > li").nth(0);
  await line.getByLabel("Description").fill("Joinery");
  await line.getByLabel("Type").selectOption({ label: "Lump sum" });
  await line.getByLabel("Lump sum", { exact: true }).fill("10000");
  await page
    .getByRole("region", { name: "Payment schedule" })
    .getByRole("button", { name: "Use 60 / 30 / 10" })
    .click();
  await page.getByRole("button", { name: "Save the quote" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  const steps = page.getByRole("region", { name: "Next steps" });
  await steps.getByRole("button", { name: "Issue the quote" }).click();
  await steps.getByRole("button", { name: "Yes, go ahead" }).click();
  await expect(page.getByText("Issued", { exact: true })).toBeVisible();
  await steps.getByRole("button", { name: "Mark as accepted" }).click();
  await steps.getByRole("button", { name: "Yes, go ahead" }).click();
  await expect(page.getByText("Accepted", { exact: true })).toBeVisible();

  // The contract: dirhams and VAT, no Indian tax. This workspace has no wording of its own yet.
  await page
    .getByRole("region", { name: "Contract", exact: true })
    .getByRole("button", { name: "Make the contract" })
    .click();
  await page.waitForURL(/\/t\/test-interiors\/contracts\/[0-9a-f-]{36}$/);
  const contractUrl = page.url();
  await expect(page.getByRole("heading", { level: 1, name: /^C-\d{4}-\d{4}: Majlis works$/ })).toBeVisible();
  const agreed = page.getByRole("region", { name: "What was agreed" });
  await expect(agreed).toContainText("VAT 5%");
  await expect(agreed).toContainText(/AED\s500/);
  await expect(agreed).toContainText(/AED\s10,500/);
  await expect(agreed).not.toContainText("CGST");
  const next = page.getByRole("region", { name: "Next steps" });
  await expect(next.getByLabel("Who signed for the client")).toHaveValue(CLIENT);
  await next.getByRole("button", { name: "Record the signature" }).click();
  await expect(page.getByText("Signed", { exact: true })).toBeVisible();

  // The advance is invoiced with VAT, numbered by the calendar year, and paid in full.
  const invoices = page.getByRole("region", { name: "Invoices" });
  const advance = invoices.getByRole("row").filter({ hasText: "(60%)" });
  await expect(advance).toContainText(/AED\s6,300/);
  await advance.getByRole("button", { name: /^Raise a tax invoice for / }).click();
  await page.waitForURL(/\/t\/test-interiors\/invoices\/[0-9a-f-]{36}$/);
  const amounts = page.getByRole("region", { name: "Amounts" });
  await expect(amounts).toContainText("VAT 5%");
  await expect(amounts).toContainText(/AED\s300/);
  await expect(amounts).toContainText(/AED\s6,300/);
  await page
    .getByRole("region", { name: "Issue the invoice" })
    .getByRole("button", { name: "Issue the invoice" })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: /^INV\/\d{4}\/\d{4}: / })).toBeVisible();
  await expect(page.getByText("Issued", { exact: true })).toBeVisible();
  const payments = page.getByRole("region", { name: "Payments" });
  await expect(payments.getByLabel("Amount (AED)")).toHaveValue("6300");
  await payments.getByLabel("Reference (UTR, cheque or transfer number)").fill(`TRF${RUN}`);
  await payments.getByRole("button", { name: "Record the payment" }).click();
  await expect(page.getByText("Paid", { exact: true })).toBeVisible();
  await expect(payments.getByRole("listitem")).toContainText(/RCT\/\d{4}\/\d{4}/);

  // A change order adds 1,000 dirhams of work: 1,050 with VAT. The two parts that are left share the rest.
  await page.goto(contractUrl);
  const changes = page.getByRole("region", { name: "Change orders" });
  await changes.getByText("Write a change order", { exact: true }).click();
  await changes.getByLabel("What it is about").fill("A pergola");
  await changes.getByLabel("Line 1: what").fill("Pergola in the courtyard");
  await changes.getByLabel("Line 1: amount (AED)").fill("1000");
  await changes.getByRole("button", { name: "Save the change order" }).click();
  const order = changes.getByRole("region", { name: "CO-1: A pergola" });
  await expect(order).toContainText("VAT 5%");
  await expect(order).toContainText(/\+AED\s1,050/);
  await expect(order.getByRole("definition").last()).toHaveText(/AED\s11,550/);
  await order.getByText("Record the client's agreement to CO-1", { exact: true }).click();
  await order.getByRole("button", { name: "Record the agreement" }).click();
  await expect(order.getByText("Agreed", { exact: true })).toBeVisible();
  // 11,550 less the 6,300 already invoiced, at 30 to 10.
  await expect(invoices.getByRole("row").filter({ hasText: "(30%)" })).toContainText(/AED\s3,937\.50/);
  await expect(invoices.getByRole("row").filter({ hasText: "(10%)" })).toContainText(/AED\s1,312\.50/);
  await expect(page.getByRole("region", { name: "Money at a glance" }).getByRole("definition")).toHaveText([
    /AED\s11,550/,
    /AED\s6,300/,
    /AED\s5,250/,
    /AED\s6,300/,
    /AED\s0/,
  ]);
  await expectNoA11yViolations(page, "UAE contract with invoices and a change order (en)");

  // The same page in Arabic, right to left.
  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("heading", { level: 2, name: "أوامر التغيير" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "الأموال في لمحة" })).toBeVisible();
  await expectNoA11yViolations(page, "UAE contract with invoices and a change order (ar)");
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
});
