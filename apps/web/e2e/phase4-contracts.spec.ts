import { expect, test } from "@playwright/test";
import { expectNoA11yViolations, signIn, USERS } from "./helpers";

const RUN = String(Date.now()).slice(-6);
const CLIENT = `Contract client ${RUN}`;
const PROJECT = `Contract project ${RUN}`;

/**
 * Contracts (Phase 4 S2). A quote the client has accepted becomes a contract with one click: it keeps the value as
 * the quote was worked out, with its tax and its payment schedule. The sales manager changes the retention while
 * it is a draft, marks it as sent for signature and records who signed; the project and the quote show it.
 */
test("an accepted quote becomes a contract, which is sent and signed", async ({ page }) => {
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
  const projectUrl = page.url();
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
  await onQuote.getByRole("button", { name: "Make the contract" }).click();

  // The contract: the quote's figures, taken apart, and its schedule.
  await page.waitForURL(/\/t\/blacker\/contracts\/[0-9a-f-]{36}$/);
  const contractUrl = page.url();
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
  await expectNoA11yViolations(page, "contract in draft (en)");

  // While it is a draft, the retention can be set; a percentage that is none is refused.
  const change = page.locator("details").filter({ hasText: "Change the title or the retention" });
  await change.locator("summary").click();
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
  await expect(change).toHaveCount(0);
  const summaries = page.locator("details > summary");
  await expect(summaries).toHaveText(["Cancel the contract"]);

  // Signed: who signed for the client is recorded, and nothing is left to do.
  await expect(next.getByLabel("Who signed for the client")).toHaveValue(CLIENT);
  await next.getByLabel("Who signed for the client").fill("Sangeetha R");
  await next.getByRole("button", { name: "Record the signature" }).click();
  await expect(page.getByText("Signed", { exact: true })).toBeVisible();
  await expect(history).toContainText(/Signed by Sangeetha R on .+\. Recorded by .+\./);
  await expect(next).toHaveCount(0);
  await expect(summaries).toHaveCount(0);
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
