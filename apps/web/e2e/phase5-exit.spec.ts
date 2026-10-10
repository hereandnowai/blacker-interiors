import { expect, test } from "@playwright/test";
import { expectNoA11yViolations, signIn, USERS } from "./helpers";

const RUN = String(Date.now()).slice(-6);

/**
 * Phase 5 exit: buying and site work for a second workspace with another currency, tax and language. The UAE
 * workspace adds a material and a vendor, orders in dirhams with 5% VAT and places the order, numbered by the
 * calendar year; the order then reads right to left in Arabic. On site, the page for the phone keeps and sends
 * the day's log there too. (Blacker's own paths, with GST, are the other `phase5-*` files; working without a
 * signal is in `phase5-site.spec.ts`.)
 */
test("the UAE workspace orders in dirhams with VAT, and writes a site log from the phone page", async ({
  page,
}, testInfo) => {
  test.setTimeout(240_000);
  const ITEM = `Marble slab ${RUN}-${String(testInfo.retry)}`;
  const VENDOR = `Gulf Stone ${RUN}-${String(testInfo.retry)}`;
  const NAME = `Exit five ${RUN}-${String(testInfo.retry)}`;
  await signIn(page, USERS.uaeAdmin);
  await page.waitForURL(/\/t\/test-interiors$/);
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl"); // the workspace's language is Arabic
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");

  // This workspace starts with an empty catalogue: a material, sold by the sheet.
  await page.goto("/t/test-interiors/catalog");
  await page.getByRole("link", { name: "Add an item" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Add an item" })).toBeVisible();
  await page.getByLabel("Name", { exact: true }).fill(ITEM);
  await page.getByLabel("Category", { exact: true }).selectOption({ label: "Material" });
  await page.getByLabel("Priced").selectOption({ label: "Per unit" });
  await page.getByLabel("Unit", { exact: true }).selectOption({ label: "sheet" });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Catalogue" })).toBeVisible();

  // A vendor that sells it at 200 dirhams a sheet.
  await page.goto("/t/test-interiors/buying/vendors/new");
  await page.getByLabel("Name", { exact: true }).fill(VENDOR);
  await page.getByRole("button", { name: "Add the vendor" }).click();
  await expect(page.getByRole("heading", { level: 1, name: VENDOR })).toBeVisible();
  const add = page.getByRole("region", { name: "Add or change a price" });
  const marble = await add.getByLabel("Item").getByRole("option", { name: ITEM }).getAttribute("value");
  await add.getByLabel("Item").selectOption(marble ?? "");
  await add.getByLabel("Price of a pack (AED, before tax)").fill("200");
  await add.getByLabel("A pack holds").fill("1");
  await add.getByRole("button", { name: "Save the price" }).click();
  await expect(page.getByRole("region", { name: "What they charge" })).toContainText(/AED\s200/);

  // Three sheets: 600 dirhams and 5% VAT on top, with no Indian tax.
  await page.getByRole("link", { name: "Start an order" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "New purchase order" })).toBeVisible();
  await page.getByLabel("Line 1: item").selectOption(marble ?? "");
  await page.getByLabel("Line 1: packs").fill("3");
  await page.getByRole("button", { name: "Save the order" }).click();
  await page.waitForURL(/\/t\/test-interiors\/buying\/orders\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1, name: "Draft order" })).toBeVisible();
  const totals = page.getByRole("region", { name: "What it comes to" });
  await expect(totals).toContainText("VAT 5%");
  await expect(totals).toContainText(/AED\s30/);
  await expect(totals).toContainText(/AED\s630/);
  await expect(totals).not.toContainText("CGST");
  await page
    .getByRole("region", { name: "Next steps" })
    .getByRole("button", { name: "Place the order" })
    .click();
  // Numbered by the calendar year here, not by the Indian financial year.
  await expect(page.getByRole("heading", { level: 1, name: /^PO\/\d{4}\/\d{4}$/ })).toBeVisible();
  await expect(page.getByText("Ordered", { exact: true })).toBeVisible();
  await expectNoA11yViolations(page, "UAE purchase order (en)");
  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expectNoA11yViolations(page, "UAE purchase order (ar)");
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");

  // On site: a project, and the page for the phone. With a signal, what is entered goes at once.
  await page.goto("/t/test-interiors/clients/new");
  await page.getByLabel("Name", { exact: true }).fill(`${NAME} client`);
  await page.getByLabel("Phone").fill(`050${RUN}6`);
  await page.getByRole("button", { name: "Save client" }).click();
  await page.getByRole("region", { name: "Projects" }).getByRole("link", { name: "Add a project" }).click();
  await page.getByLabel("Project name").fill(`${NAME} villa`);
  await page.getByRole("button", { name: "Save project" }).click();
  await expect(page.getByRole("heading", { level: 1, name: `${NAME} villa` })).toBeVisible();
  await page
    .getByRole("region", { name: "Site", exact: true })
    .getByRole("link", { name: "Open the site days" })
    .click();
  await page.getByRole("link", { name: "Use on the phone" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "On site today" })).toBeVisible();
  const log = page.getByRole("region", { name: /^Today's log/ });
  await log.getByLabel("What was done").fill("Marble laid in the majlis");
  await log.getByRole("button", { name: "Save the log" }).click();
  await expect(page.getByText("1 entry was sent.")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Everything is sent.")).toBeVisible();
  await expect(log.getByLabel("What was done")).toHaveValue("Marble laid in the majlis");
  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("heading", { level: 1, name: "اليوم في الموقع" })).toBeVisible();
  await expectNoA11yViolations(page, "UAE site on the phone (ar)");
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await page.getByRole("link", { name: "Open the project's full site pages" }).click();
  await expect(page.getByRole("region", { name: /^Site log of / }).getByLabel("What was done")).toHaveValue(
    "Marble laid in the majlis",
  );
});
