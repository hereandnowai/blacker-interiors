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
  // An address the browser lets through, and the server does not: it has no dot after the @.
  await page.getByLabel("E-mail").fill("sales@sharon");
  await page.getByRole("button", { name: "Add the vendor" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "That is not an e-mail address." })).toBeVisible();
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

/**
 * What a job needs (Phase 5 S3). A catalogue item gets a recipe: what one unit of it uses of a material. A quote
 * line picked from that item, once the quote is accepted, puts the material on the project's list, with wastage,
 * and the list says what is still missing.
 */
test("a recipe turns an accepted quote into the list of materials the project needs", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  const NAME = `Needs ${RUN}-${String(testInfo.retry)}`;
  await signIn(page, USERS.admin);
  await page.waitForURL(/\/t\/blacker$/);

  // One square foot of wardrobe uses half a unit of edge banding, with 10% wastage.
  await page.goto("/t/blacker/catalog?q=wardrobe");
  await page
    .getByRole("table", { name: "Catalogue" })
    .getByRole("link", { name: "Wardrobe", exact: true })
    .click();
  const recipe = page.getByRole("region", { name: "Recipe: what one unit uses" });
  const material = recipe.getByLabel("Row 1: material");
  const edge = await material.getByRole("option", { name: /^Edge banding/ }).getAttribute("value");
  await material.selectOption(edge ?? "");
  await recipe.getByLabel("Row 1: how much one unit uses").fill("");
  await recipe.getByRole("button", { name: "Save the recipe" }).click();
  await expect(recipe.getByRole("alert")).toContainText("Say how much of each material one unit uses");
  await recipe.getByLabel("Row 1: how much one unit uses").fill("0.5");
  await recipe.getByLabel("Row 1: wastage in percent").fill("10");
  await recipe.getByRole("button", { name: "Save the recipe" }).click();
  await expect(recipe.getByText("Recipe saved.", { exact: true })).toBeVisible();
  await expect(recipe.getByLabel("Row 1: how much one unit uses")).toHaveValue("0.5");
  await expectNoA11yViolations(page, "catalogue item with a recipe (en)");

  // A project whose accepted quote has 80 sq.ft of wardrobe, picked from the catalogue.
  await page.goto("/t/blacker/clients/new");
  await page.getByLabel("Name", { exact: true }).fill(`${NAME} client`);
  await page.getByLabel("Phone").fill(`96${RUN}3${String(testInfo.retry)}`);
  await page.getByRole("button", { name: "Save client" }).click();
  await page.getByRole("region", { name: "Projects" }).getByRole("link", { name: "Add a project" }).click();
  await page.getByLabel("Project name").fill(`${NAME} project`);
  await page.getByRole("button", { name: "Save project" }).click();
  await expect(page.getByRole("heading", { level: 1, name: `${NAME} project` })).toBeVisible();
  const projectUrl = page.url();
  // Nothing is needed before a quote is accepted.
  await page
    .getByRole("region", { name: "Materials" })
    .getByRole("link", { name: "See what the project needs" })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Materials" })).toBeVisible();
  await expect(page.getByText("No quote of this project has been accepted yet")).toBeVisible();
  await page.getByRole("link", { name: "Back to the project" }).click();

  await page.getByRole("region", { name: "Quotes" }).getByRole("button", { name: "Start a quote" }).click();
  await page.waitForURL(/\/t\/blacker\/quotes\/[0-9a-f-]{36}$/);
  await page.getByLabel("Title", { exact: true }).fill("Bedroom works");
  await page.getByRole("button", { name: "Add a room or section" }).click();
  await page.getByLabel("Room or section").fill("Bedroom");
  const bedroom = page.getByRole("region", { name: "Bedroom", exact: true });
  await bedroom.getByRole("button", { name: "Add from the catalogue" }).click();
  const picker = bedroom.getByRole("region", { name: "Catalogue item" });
  await picker.getByLabel("Search the catalogue").fill("wardrobe");
  await picker.getByRole("button", { name: "Add Wardrobe", exact: true }).click();
  await picker.getByRole("button", { name: "Close the catalogue" }).click();
  const line = bedroom.locator("ol > li").nth(0);
  await line.getByLabel("Width").fill("10");
  await line.getByLabel("Height").fill("8");
  await expect(line).toContainText("Measured: 80 sq.ft");
  await page.getByRole("button", { name: "Save the quote" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  const steps = page.getByRole("region", { name: "Next steps" });
  await steps.getByRole("button", { name: "Issue the quote" }).click();
  await steps.getByRole("button", { name: "Yes, go ahead" }).click();
  await expect(page.getByText("Issued", { exact: true })).toBeVisible();
  await steps.getByRole("button", { name: "Mark as accepted" }).click();
  await steps.getByRole("button", { name: "Yes, go ahead" }).click();
  await expect(page.getByText("Accepted", { exact: true })).toBeVisible();

  // 80 sq.ft at half a unit each is 40; with 10% on top, 44 are needed, and none has gone to the project yet.
  await page.goto(`${projectUrl}/materials`);
  await expect(page.getByText(/^Worked out from the accepted quotes: Q-\d{4}-\d{4} \(v1\)\.$/)).toBeVisible();
  const row = page
    .getByRole("table", { name: "Materials" })
    .getByRole("row")
    .filter({ hasText: "Edge banding" });
  const cells = row.getByRole("cell");
  await expect(cells.nth(1)).toContainText("44 ");
  await expect(cells.nth(1)).toContainText("The work itself uses 40 ");
  await expect(cells.nth(2)).toHaveText(/^0 /);
  // Nothing is on order for it, so all 44 are still to order.
  await expect(cells.nth(4)).toHaveText(/^0 /);
  await expect(cells.nth(5)).toHaveText(/^44 /);
  await expectNoA11yViolations(page, "materials a project needs (en)");
  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("heading", { level: 1, name: "المواد" })).toBeVisible();
  await expectNoA11yViolations(page, "materials a project needs (ar)");
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
});

/**
 * Purchase orders (Phase 5 S4). An order is started from a vendor; a line whose price is left empty takes the
 * vendor's own price and pack. The order shows what it comes to with tax, is downloaded as a PDF, and once placed
 * has its number and does not change. Its vendor can then no longer be removed, only switched off.
 */
test("the owner orders from a vendor's price list, downloads the order and places it", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000); // printing the order may start the worker's browser
  const NAME = `Order vendor ${RUN}-${String(testInfo.retry)}`;
  await signIn(page, USERS.admin);
  await page.waitForURL(/\/t\/blacker$/);

  // A vendor that sells edge banding by the 8 x 4 sheet's worth: 2,400 for a pack that holds 32.
  await page.goto("/t/blacker/buying/vendors/new");
  await page.getByLabel("Name", { exact: true }).fill(NAME);
  await page.getByRole("button", { name: "Add the vendor" }).click();
  await expect(page.getByRole("heading", { level: 1, name: NAME })).toBeVisible();
  const vendorUrlHere = page.url().split("?")[0] ?? "";
  const add = page.getByRole("region", { name: "Add or change a price" });
  const edge = await add
    .getByLabel("Item")
    .getByRole("option", { name: /^Edge banding/ })
    .getAttribute("value");
  await add.getByLabel("Item").selectOption(edge ?? "");
  await add.getByLabel("Price of a pack (INR, before tax)").fill("2400");
  await add.getByLabel("A pack holds").fill("32");
  await add.getByLabel("What the pack is called (optional)").fill("Roll of 32");
  await add.getByRole("button", { name: "Save the price" }).click();
  await expect(page.getByRole("region", { name: "What they charge" })).toContainText("Roll of 32");

  // Twelve packs, with the price left to the vendor's list.
  await page.getByRole("link", { name: "Start an order" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "New purchase order" })).toBeVisible();
  await page.getByRole("button", { name: "Save the order" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "An order needs at least one line." }),
  ).toBeVisible();
  await page.getByLabel("Line 1: item").selectOption(edge ?? "");
  await page.getByLabel("Line 1: packs").fill("12");
  await page.getByLabel("Notes for the vendor").fill("Deliver before noon.");
  await page.getByRole("button", { name: "Save the order" }).click();
  await page.waitForURL(/\/t\/blacker\/buying\/orders\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1, name: "Draft order" })).toBeVisible();
  await expect(page.getByText("Draft", { exact: true })).toBeVisible();
  const line = page
    .getByRole("region", { name: "Lines" })
    .getByRole("row")
    .filter({ hasText: "Edge banding" });
  await expect(line).toContainText("Roll of 32");
  await expect(line).toContainText("₹2,400");
  await expect(line).toContainText("₹28,800");
  // 28,800 and 18% on top, half central and half state.
  const totals = page.getByRole("region", { name: "What it comes to" });
  await expect(totals).toContainText("CGST 9%");
  await expect(totals).toContainText("₹2,592");
  await expect(totals).toContainText("₹33,984");
  await expectNoA11yViolations(page, "draft purchase order (en)");

  const waiting = page.waitForEvent("download", { timeout: 120_000 });
  await page.getByRole("button", { name: "Download as PDF" }).click();
  expect((await waiting).suggestedFilename()).toBe("purchase-order-en.pdf");

  // Placed: it has its number, and offers no more changes.
  await page
    .getByRole("region", { name: "Next steps" })
    .getByRole("button", { name: "Place the order" })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: /^PO\/\d\d-\d\d\/\d{4}$/ })).toBeVisible();
  await expect(page.getByText("Ordered", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "History" })).toContainText(/Placed by .+ on .+\./);
  await expect(page.getByText("Change the order", { exact: true })).toHaveCount(0);
  const number = (await page.getByRole("heading", { level: 1 }).innerText()).trim();
  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expectNoA11yViolations(page, "purchase order that was placed (ar)");
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");

  // The goods come in two lorries: five packs, then the other seven. Stock follows by itself.
  const receive = page.getByRole("region", { name: "Record a delivery" });
  await expect(receive.getByLabel(/packs arrived \(of 12 still to come\)$/)).toHaveValue("12");
  await receive.getByLabel(/packs arrived/).fill("5");
  await receive.getByLabel("Where the goods went").selectOption({ index: 1 });
  await receive.getByLabel("Vendor's bill number (optional)").fill("SB/101");
  await receive.getByRole("button", { name: "Record the delivery" }).click();
  await expect(page.getByText("Partly received", { exact: true })).toBeVisible();
  const goods = page.getByRole("region", { name: "Goods received" });
  await expect(goods.getByRole("listitem").filter({ hasText: "SB/101" })).toContainText(
    /GRN\/\d\d-\d\d\/\d{4}/,
  );
  await expect(goods).toContainText("5 packs (160 ");
  await expect(line).toContainText("7 still to come");
  // More than is still to come is refused.
  await receive.getByLabel(/packs arrived \(of 7 still to come\)$/).fill("8");
  await receive.getByLabel("Where the goods went").selectOption({ index: 1 });
  await receive.getByRole("button", { name: "Record the delivery" }).click();
  await expect(receive.getByRole("alert")).toContainText("That is more than is still to come");
  await receive.getByLabel(/packs arrived/).fill("7");
  await receive.getByRole("button", { name: "Record the delivery" }).click();
  await expect(page.getByText("Received", { exact: true })).toBeVisible();
  await expect(goods).toContainText("7 packs (224 ");
  await expect(page.getByRole("region", { name: "Record a delivery" })).toHaveCount(0);
  await expectNoA11yViolations(page, "purchase order with goods received (en)");

  // Found again in the list by its number.
  await page.getByRole("link", { name: "Back to purchase orders" }).click();
  await page.getByLabel("Search").fill(number);
  await page.getByRole("button", { name: "Apply filters" }).click();
  const listed = page
    .getByRole("table", { name: "Purchase orders" })
    .getByRole("row")
    .filter({ hasText: number });
  await expect(listed).toContainText(NAME);
  await expect(listed).toContainText("₹33,984");
  await expectNoA11yViolations(page, "purchase orders (en)");

  // A vendor that an order names is not removed: its page says to switch it off instead.
  await page.goto(vendorUrlHere);
  await page.getByText("Remove the vendor", { exact: true }).click();
  await page.getByRole("button", { name: "Yes, remove" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Purchase orders name this vendor" })).toBeVisible();
});

/**
 * Requests for prices (Phase 5 S4). What is needed is put to several vendors; each answer is worked out for the
 * quantity that is needed (whole packs that cover it), so a lower price for a bigger pack does not pass for the
 * cheaper one. A draft purchase order is made from the answer that is taken, and the request is then closed.
 */
test("the owner asks two vendors for prices, compares the answers and orders from the cheaper", async ({
  page,
}, testInfo) => {
  const FIRST = `Asked first ${RUN}-${String(testInfo.retry)}`;
  const SECOND = `Asked second ${RUN}-${String(testInfo.retry)}`;
  await signIn(page, USERS.admin);
  await page.waitForURL(/\/t\/blacker$/);
  for (const name of [FIRST, SECOND]) {
    await page.goto("/t/blacker/buying/vendors/new");
    await page.getByLabel("Name", { exact: true }).fill(name);
    await page.getByRole("button", { name: "Add the vendor" }).click();
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  }

  await page.goto("/t/blacker/buying");
  await page.getByRole("link", { name: "Requests for prices", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Requests for prices" })).toBeVisible();
  await page.getByRole("link", { name: "Ask for prices" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Ask for prices" })).toBeVisible();
  await page.getByRole("button", { name: "Save the request" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "A request needs at least one line." }),
  ).toBeVisible();
  const edge = await page
    .getByLabel("Line 1: item")
    .getByRole("option", { name: /^Edge banding/ })
    .getAttribute("value");
  await page.getByLabel("Line 1: item").selectOption(edge ?? "");
  await page.getByLabel("Line 1: how much is needed").fill("100");
  await page.getByLabel(FIRST).check();
  await page.getByLabel(SECOND).check();
  await page.getByLabel("Notes").fill("For the wardrobes.");
  await page.getByRole("button", { name: "Save the request" }).click();
  await page.waitForURL(/\/t\/blacker\/buying\/rfqs\/[0-9a-f-]{36}$/);
  const rfqUrl = page.url();
  await expect(page.getByRole("heading", { level: 1, name: /^RFQ\/\d\d-\d\d\/\d{4}$/ })).toBeVisible();
  const number = (await page.getByRole("heading", { level: 1 }).innerText()).trim();
  await expect(page.getByText("0 of 2 answered")).toBeVisible();
  await expect(page.getByRole("region", { name: "The answers side by side" })).toHaveCount(0);

  // The first sells it by the roll of 32 at 2,400: four rolls cover 100. The second sells it loose at 85 each.
  const first = page.getByRole("region", { name: FIRST });
  await first.getByText("Record the answer", { exact: true }).click();
  await first.getByRole("button", { name: "Save the answer" }).click();
  await expect(first.getByRole("alert")).toContainText("Type at least one price");
  await first.getByLabel(/: price of a pack \(INR\)$/).fill("2400");
  await first.getByLabel(/: what a pack holds$/).fill("32");
  await first.getByLabel(/: what the vendor calls a pack$/).fill("Roll of 32");
  await first.getByLabel("Delivers in (days)").fill("4");
  await first.getByRole("button", { name: "Save the answer" }).click();
  await expect(first).toContainText("Answered on");
  const second = page.getByRole("region", { name: SECOND });
  await second.getByText("Record the answer", { exact: true }).click();
  await second.getByLabel(/: price of a pack \(INR\)$/).fill("85");
  await second.getByRole("button", { name: "Save the answer" }).click();
  await expect(second).toContainText("Answered on");
  await expect(page.getByText("2 of 2 answered")).toBeVisible();

  const compare = page.getByRole("region", { name: "The answers side by side" });
  const priced = compare.getByRole("row").filter({ hasText: "Edge banding" });
  await expect(priced).toContainText("4 packs at ₹2,400");
  await expect(priced).toContainText("Roll of 32");
  await expect(priced).toContainText("100 packs at ₹85");
  const total = compare.getByRole("row").filter({ hasText: "Comes to, before tax" });
  await expect(total.getByRole("cell").nth(0)).toContainText("₹9,600");
  await expect(total.getByRole("cell").nth(0)).not.toContainText("Lowest in all");
  await expect(total.getByRole("cell").nth(1)).toContainText("₹8,500");
  await expect(total.getByRole("cell").nth(1)).toContainText("Lowest in all");
  await expect(compare.getByRole("row").filter({ hasText: "Delivers in" })).toContainText("4 days");
  await expectNoA11yViolations(page, "request for prices with answers (en)");
  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("heading", { level: 2, name: "الإجابات جنبًا إلى جنب" })).toBeVisible();
  await expectNoA11yViolations(page, "request for prices with answers (ar)");
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");

  // A draft order from the cheaper answer: a hundred at 85, for the vendor that gave it.
  await second.getByRole("button", { name: `Make a purchase order for ${SECOND}` }).click();
  await page.waitForURL(/\/t\/blacker\/buying\/orders\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1, name: "Draft order" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Details" })).toContainText(SECOND);
  const line = page
    .getByRole("region", { name: "Lines" })
    .getByRole("row")
    .filter({ hasText: "Edge banding" });
  await expect(line).toContainText("₹85");
  await expect(line).toContainText("₹8,500");

  // The request shows the order, keeps the answer it came from, and can be closed but not deleted.
  await page.goto(rfqUrl);
  await expect(second).toContainText("Purchase order made from this answer");
  await expect(second.getByRole("link", { name: "Draft order" })).toBeVisible();
  await expect(second.getByText("Change the answer", { exact: true })).toHaveCount(0);
  await expect(second.getByRole("button", { name: /^Make a purchase order/ })).toHaveCount(0);
  await expect(page.getByText("Delete the request", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Close the request" }).click();
  await expect(page.getByText("Closed", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Make a purchase order/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Open it again" })).toBeVisible();

  await page.getByRole("link", { name: "Back to requests for prices" }).click();
  const listed = page
    .getByRole("table", { name: "Requests for prices" })
    .getByRole("row")
    .filter({ hasText: number });
  await expect(listed).toContainText("Closed");
  await expect(listed).toContainText("2 of 2 answered");
  await expectNoA11yViolations(page, "requests for prices (en)");
});
