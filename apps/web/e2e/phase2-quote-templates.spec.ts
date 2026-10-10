import { expect, test } from "@playwright/test";
import { expectNoA11yViolations, signIn, USERS } from "./helpers";

// The second test starts its quote on the project the first one makes.
test.describe.configure({ mode: "serial" });

const RUN = String(Date.now()).slice(-6);
const CLIENT = `Template client ${RUN}`;
const PROJECT = `Template project ${RUN}`;
const STARTER = "Apartment interiors (3 BHK)";
let projectUrl = "";

/**
 * Quote templates (Phase 2 S6b). Blacker starts with its reference estimate as a template: rooms and items with
 * their rates, the 60 / 30 / 10 schedule, the terms and the materials. A quote started from it waits for the
 * measurements of the home, and can be saved before they are all in. A quote's shape can be kept as a template.
 */
test("a quote starts from the template, is saved before it is finished, and is kept as a template of its own", async ({
  page,
}) => {
  await signIn(page, USERS.sales);
  await page.waitForURL(/\/t\/blacker$/);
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

  const onProject = page.getByRole("region", { name: "Quotes" });
  await onProject.getByLabel("Start from").selectOption({ label: STARTER });
  await onProject.getByRole("button", { name: "Start a quote" }).click();
  await page.waitForURL(/\/t\/blacker\/quotes\/[0-9a-f-]{36}$/);

  // The rooms and items are there with their rates; the measured ones wait for their measurements.
  const kitchen = page.getByRole("region", { name: "Kitchen", exact: true });
  await expect(kitchen.locator("ol > li")).toHaveCount(9);
  await expect(page.getByRole("region", { name: "Design and Logistics", exact: true })).toBeVisible();
  const loft = kitchen.locator("ol > li").nth(0);
  await expect(loft.getByLabel("Description")).toHaveValue("Loft");
  await expect(loft.getByLabel("Rate", { exact: true })).toHaveValue("950");
  const check = page.getByRole("region", { name: "To check" });
  await expect(check).toContainText(
    "Kitchen, line 1: Not complete yet: it needs its measurements or a stated quantity.",
  );
  const totals = page.getByRole("region", { name: "Totals" });
  await expect(totals).toContainText("₹2,80,450"); // the lump sums, which need nothing more
  await expect(
    page.getByRole("region", { name: "Payment schedule" }).getByLabel("Milestone").first(),
  ).toHaveValue("Main advance");
  await expect(
    page.getByRole("region", { name: "Terms and conditions" }).getByLabel("Heading").first(),
  ).toHaveValue("Taxes");
  // It cannot go out like this.
  await expect(page.getByRole("region", { name: "Next steps" })).toHaveCount(0);
  await expect(
    page.getByText('Finish the lines listed under "To check" before this quote can be issued.'),
  ).toBeVisible();

  // One line gets its measurements; the quote is saved as far as it is.
  await loft.getByLabel("Width").fill("26");
  await loft.getByLabel("Height").fill("2.75");
  await expect(loft).toContainText("Measured: 71.5 sq.ft");
  await expect(loft).toContainText("₹67,925");
  await expect(totals).toContainText("₹3,48,375");
  await expect(check).not.toContainText("Kitchen, line 1:");
  await page.getByRole("button", { name: "Save the quote" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await expectNoA11yViolations(page, "quote from a template (en)");

  // Its shape is kept under a name of its own.
  await page.getByText("Save as a template", { exact: true }).click();
  await page.getByLabel("Name of the template").fill(`Kitchen first ${RUN}`);
  await page.getByRole("button", { name: "Save the template" }).click();
  await expect(page.getByText("Saved as a template.")).toBeVisible();
  await page.getByRole("status").getByRole("link", { name: "Quote templates" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Quote templates" })).toBeVisible();
  await expect(page.getByRole("region", { name: STARTER })).toContainText("Rooms: 7. Lines: 48.");
  const mine = page.getByRole("region", { name: `Kitchen first ${RUN}` });
  await expect(mine).toContainText(
    "Rooms: 7. Lines: 48. Milestones: 3. Groups of terms: 9. Rows of materials: 8.",
  );

  // A name is one template's alone; what was typed stays when it is refused.
  await mine.getByText("Rename", { exact: true }).click();
  await mine.getByLabel("Name", { exact: true }).fill(STARTER.toUpperCase());
  await mine.getByRole("button", { name: "Save the name" }).click();
  await expect(
    mine.getByRole("alert").filter({ hasText: "Another template already has this name." }),
  ).toBeVisible();
  await expect(mine.getByLabel("Name", { exact: true })).toHaveValue(STARTER.toUpperCase());
  await mine.getByLabel("Name", { exact: true }).fill(`Whole home ${RUN}`);
  await mine.getByRole("button", { name: "Save the name" }).click();
  const renamed = page.getByRole("region", { name: `Whole home ${RUN}` });
  await expect(renamed).toBeVisible();
  await expectNoA11yViolations(page, "quote templates (en)");
  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("heading", { level: 1, name: "قوالب عروض الأسعار" })).toBeVisible();
  await expectNoA11yViolations(page, "quote templates (ar)");
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");

  await renamed.getByText("Remove", { exact: true }).click();
  await renamed.getByRole("button", { name: "Yes, remove" }).click();
  await expect(page.getByRole("region", { name: `Whole home ${RUN}` })).toHaveCount(0);
  await expect(page.getByRole("region", { name: STARTER })).toBeVisible();
});

test("a template is added to a quote that is being written", async ({ page }) => {
  await signIn(page, USERS.sales);
  await page.waitForURL(/\/t\/blacker$/);
  await page.goto(projectUrl);
  const onProject = page.getByRole("region", { name: "Quotes" });
  await expect(onProject.getByRole("listitem")).toHaveCount(1);
  await onProject.getByRole("button", { name: "Start a quote" }).click(); // an empty one
  await page.waitForURL(/\/t\/blacker\/quotes\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("region", { name: "To check" })).toContainText("Nothing to check.");
  await expect(page.getByRole("region", { name: "Payment schedule" })).toContainText("No payment schedule.");

  const add = page.getByRole("region", { name: "Add from a template" });
  await add.getByLabel("Template").selectOption({ label: STARTER });
  await add.getByRole("button", { name: "Add its rooms and items" }).click();
  await expect(add).toContainText("Added. Type the measurements, then save.");
  await expect(page.getByRole("region", { name: "Living", exact: true }).locator("ol > li")).toHaveCount(9);
  await expect(
    page.getByRole("region", { name: "Payment schedule" }).getByLabel("Percent").first(),
  ).toHaveValue("60");
  await expect(
    page.getByRole("region", { name: "Materials and specifications" }).getByLabel("Item").first(),
  ).toHaveValue("Kitchen Floor modul and vanity");
  await expect(page.getByText("There are changes that are not saved yet.")).toBeVisible();
  await page.getByRole("button", { name: "Save the quote" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();

  // As a document it lists what is not finished, line by line.
  await page.getByRole("link", { name: "View as a document" }).click();
  await expect(page.getByRole("table", { name: "Kitchen" })).toContainText(
    "Not complete yet: it needs its measurements or a stated quantity.",
  );
  await expect(page.getByRole("region", { name: "Totals" })).toContainText("₹2,80,450");
});
