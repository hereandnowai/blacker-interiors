import { expect, test } from "@playwright/test";
import { expectNoA11yViolations, signIn, USERS } from "./helpers";

// The later tests read the vendor the first one added.
test.describe.configure({ mode: "serial" });

const RUN = String(Date.now()).slice(-6);
const VENDOR = `Sharon Ply Mart ${RUN}`;
let vendorUrl = "";

/**
 * Vendors (Phase 5 S1). Whoever does the buying keeps who the firm buys from and what each one charges: a price is
 * for one pack as the vendor sells it, and the page says what one unit comes to, so that vendors can be compared.
 */
test("the owner adds a vendor and what it charges for a catalogue item", async ({ page }) => {
  await signIn(page, USERS.admin);
  await page.waitForURL(/\/t\/blacker$/);
  await page
    .getByRole("navigation", { name: "Blacker Interiors" })
    .getByRole("link", { name: "Buying" })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Buying" })).toBeVisible();
  await page.getByRole("link", { name: "Vendors", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Vendors" })).toBeVisible();
  await page.getByRole("link", { name: "Add a vendor" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "New vendor" })).toBeVisible();

  // What is typed wrongly is said, and the rest of what was typed is kept.
  await page.getByLabel("Name", { exact: true }).fill(VENDOR);
  await page.getByLabel("City").fill("Chennai");
  await page.getByLabel("State or emirate").fill("Tamil Nadu");
  await page.getByLabel("Country (two letters, like IN or AE)").fill("in");
  await page.getByLabel("Tax registration number (GSTIN, TRN or VAT number)").fill("33aaacs1234a1z5");
  await page.getByLabel("E-mail").fill("not an address");
  await page.getByRole("button", { name: "Add the vendor" }).click();
  await expect(page.getByRole("alert")).toContainText("That is not an e-mail address.");
  await expect(page.getByLabel("City")).toHaveValue("Chennai");
  await page.getByLabel("E-mail").fill("sales@sharon.example");
  await page.getByRole("button", { name: "Add the vendor" }).click();

  await expect(page.getByRole("heading", { level: 1, name: VENDOR })).toBeVisible();
  vendorUrl = page.url();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  const details = page.getByRole("region", { name: "Details" });
  await expect(details).toContainText("Chennai");
  await expect(details).toContainText("33AAACS1234A1Z5"); // kept in capitals
  await expect(details).toContainText("IN");
  const charged = page.getByRole("region", { name: "What they charge" });
  await expect(charged).toContainText("No price has been added yet.");

  // A sheet that holds 32 of the item's unit at 2,400 comes to 75 a unit.
  const add = page.getByRole("region", { name: "Add or change a price" });
  const item = add.getByLabel("Item");
  const edge = await item.getByRole("option", { name: /^Edge banding/ }).getAttribute("value");
  await item.selectOption(edge ?? "");
  await add.getByLabel("Price of a pack (INR, before tax)").fill("2400");
  await add.getByLabel("A pack holds").fill("0");
  await add.getByRole("button", { name: "Save the price" }).click();
  await expect(add.getByRole("alert")).toContainText("What a pack holds is a number of more than nothing");
  await add.getByLabel("A pack holds").fill("32");
  await add.getByLabel("What the pack is called (optional)").fill("8 x 4 sheet");
  await add.getByLabel("Days to deliver (optional)").fill("3");
  await add.getByRole("button", { name: "Save the price" }).click();
  const row = charged.getByRole("row").filter({ hasText: "Edge banding" });
  await expect(row).toContainText("8 x 4 sheet");
  await expect(row).toContainText("₹2,400");
  await expect(row).toContainText("₹75 per");
  await expect(row).toContainText("3 days to deliver.");
  await expect(row).toContainText("Now");
  await expectNoA11yViolations(page, "vendor with a price (en)");

  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("heading", { level: 2, name: "أسعاره" })).toBeVisible();
  await expectNoA11yViolations(page, "vendor with a price (ar)");
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");

  // Found again from the list by a word of its name.
  await page.getByRole("link", { name: "Back to vendors" }).click();
  await page.getByLabel("Search").fill(RUN);
  await page.getByRole("button", { name: "Apply filters" }).click();
  const list = page.getByRole("table", { name: "Vendors" });
  await expect(list.getByRole("row")).toHaveCount(2); // the heading row and the vendor
  await expect(list).toContainText("Chennai, Tamil Nadu");
  await expectNoA11yViolations(page, "vendors (en)");
});

test("the estimator reads vendors and their prices, without ways to change them", async ({ page }) => {
  await signIn(page, USERS.estimator);
  await page.waitForURL(/\/t\/blacker$/);
  await page.goto(vendorUrl);
  await expect(page.getByRole("heading", { level: 1, name: VENDOR })).toBeVisible();
  await expect(page.getByRole("region", { name: "What they charge" })).toContainText("₹2,400");
  await expect(page.getByRole("region", { name: "Add or change a price" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Remove/ })).toHaveCount(0);
  await expect(page.locator("details")).toHaveCount(0);
  await page.getByRole("link", { name: "Back to vendors" }).click();
  await expect(page.getByRole("link", { name: "Add a vendor" })).toHaveCount(0);
});

test("sales has no way in to buying", async ({ page }) => {
  await signIn(page, USERS.sales);
  await page.waitForURL(/\/t\/blacker$/);
  await expect(
    page.getByRole("navigation", { name: "Blacker Interiors" }).getByRole("link", { name: "Buying" }),
  ).toHaveCount(0);
  await page.goto(vendorUrl);
  await expect(page.getByRole("heading", { name: "You do not have access" })).toBeVisible();
});

test("the owner removes the vendor, and it is gone from the list", async ({ page }) => {
  await signIn(page, USERS.admin);
  await page.waitForURL(/\/t\/blacker$/);
  await page.goto(vendorUrl);
  await page.getByText("Remove the vendor", { exact: true }).click();
  await page.getByRole("button", { name: "Yes, remove" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Vendors" })).toBeVisible();
  await page.getByLabel("Search").fill(RUN);
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.getByText("No vendor matches.")).toBeVisible();
});

/**
 * Stock (Phase 5 S2). A store is added; an item's stock is counted, issued to a project, moved to the project's
 * site and given a low-stock level. What is on hand is what the movements add up to, place by place, and a
 * movement that would take a place below nothing is refused.
 */
test("the owner counts stock into a store, issues it to a project and moves some to its site", async ({
  page,
}, testInfo) => {
  // A store of its own for each attempt, so that a retry does not meet the first attempt's stock.
  const STORE = `Main store ${RUN}-${String(testInfo.retry)}`;
  const SAMPLE = "Sample apartment (reference estimate 216/4)";
  await signIn(page, USERS.admin);
  await page.waitForURL(/\/t\/blacker$/);
  await page.goto("/t/blacker/buying");
  await page.getByRole("link", { name: "Stock", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Stock" })).toBeVisible();
  const places = page.getByRole("region", { name: "Stores and sites" });
  await places.getByLabel("Name of the store").fill(STORE);
  await places.getByRole("button", { name: "Add the store" }).click();
  await expect(places.getByRole("listitem").filter({ hasText: STORE })).toBeVisible();
  await expectNoA11yViolations(page, "stock (en)");

  // An item of the catalogue is opened, and what was counted is recorded.
  const open = page.getByRole("region", { name: "Record stock for an item" });
  const edge = await open
    .getByLabel("Item")
    .getByRole("option", { name: /^Edge banding/ })
    .getAttribute("value");
  await open.getByLabel("Item").selectOption(edge ?? "");
  await open.getByRole("button", { name: "Open the item" }).click();
  await expect(page.getByRole("heading", { level: 1, name: /^Edge banding/ })).toBeVisible();
  const onHand = page.getByRole("region", { name: "On hand" });
  const inStore = onHand.getByRole("listitem").filter({ hasText: STORE });
  const record = page.getByRole("region", { name: "Record a movement" });
  await record.getByLabel("Place").selectOption({ label: STORE });
  await record.getByLabel(/^Quantity/).fill("40");
  await record.getByRole("button", { name: "Record it" }).click();
  await expect(inStore).toContainText("40 ");

  // More than the store holds cannot be issued; an issue names its project.
  await record.getByLabel("What happened").selectOption({ label: "Issued to a project" });
  await record.getByLabel("Place").selectOption({ label: STORE });
  await record.getByLabel(/^Quantity/).fill("50");
  await record.getByRole("button", { name: "Record it" }).click();
  await expect(record.getByRole("alert")).toContainText(
    "Choose the project it was issued to or came back from.",
  );
  await record.getByLabel("Project (for an issue or a return)").selectOption({ label: SAMPLE });
  await record.getByRole("button", { name: "Record it" }).click();
  await expect(record.getByRole("alert")).toContainText("That place does not hold that much of this item.");
  await record.getByLabel(/^Quantity/).fill("12.5");
  await record.getByRole("button", { name: "Record it" }).click();
  await expect(inStore).toContainText("27.5 ");

  // Some of it goes to the project's site, which becomes a place of its own.
  const move = page.getByRole("region", { name: "Move to another place" });
  const from = await move
    .getByLabel("From")
    .getByRole("option")
    .filter({ hasText: STORE })
    .getAttribute("value");
  await move.getByLabel("From").selectOption(from ?? "");
  const site = move.getByLabel("To", { exact: true }).getByRole("option", { name: `Site: ${SAMPLE}` });
  await move.getByLabel("To", { exact: true }).selectOption((await site.getAttribute("value")) ?? "");
  await move.getByLabel(/^Quantity/).fill("7.5");
  await move.getByRole("button", { name: "Move it" }).click();
  await expect(inStore).toContainText("20 ");
  await expect(onHand.getByRole("listitem").filter({ hasText: `Site: ${SAMPLE}` })).toBeVisible();
  const ledger = page.getByRole("table", { name: "Movements" });
  await expect(ledger).toContainText("Counted");
  await expect(ledger).toContainText("Issued to a project");
  await expect(ledger).toContainText("Moved in");
  await expect(ledger).toContainText("-12.5");

  // A level far above what is there: the item is running low, here and in the list.
  const level = page.getByRole("region", { name: "Low-stock level" });
  await level.getByLabel(/^Running low at/).fill("100000");
  await level.getByRole("button", { name: "Save the level" }).click();
  await expect(onHand.getByText("Running low", { exact: true })).toBeVisible();
  await expectNoA11yViolations(page, "stock of an item (en)");
  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("heading", { level: 2, name: "الحركات" })).toBeVisible();
  await expectNoA11yViolations(page, "stock of an item (ar)");
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");

  await page.getByRole("link", { name: "Back to stock" }).click();
  await page.getByLabel("Only what is running low").check();
  await page.getByRole("button", { name: "Apply filters" }).click();
  const row = page.getByRole("table", { name: "Stock" }).getByRole("row").filter({ hasText: "Edge banding" });
  await expect(row).toContainText("Running low");
  await expect(row).toContainText(STORE);
  // The level is taken away again, for whoever comes next.
  await row.getByRole("link", { name: /^Edge banding/ }).click();
  await level.getByLabel(/^Running low at/).fill("");
  await level.getByRole("button", { name: "Save the level" }).click();
  await expect(onHand.getByText("Running low", { exact: true })).toHaveCount(0);
});

test("the estimator sees what is in stock, without ways to move it", async ({ page }) => {
  await signIn(page, USERS.estimator);
  await page.waitForURL(/\/t\/blacker$/);
  await page.goto("/t/blacker/buying/stock");
  await expect(page.getByRole("heading", { level: 1, name: "Stock" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Record stock for an item" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add the store" })).toHaveCount(0);
  await page
    .getByRole("table", { name: "Stock" })
    .getByRole("link", { name: /^Edge banding/ })
    .click();
  await expect(page.getByRole("region", { name: "On hand" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Record a movement" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Move to another place" })).toHaveCount(0);
  await expect(page.getByRole("table", { name: "Movements" })).toContainText("Counted");
});
