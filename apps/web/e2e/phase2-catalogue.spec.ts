import { expect, test } from "@playwright/test";
import { expectNoA11yViolations, signIn, USERS } from "./helpers";

test.describe.configure({ mode: "serial" });

const RUN = String(Date.now()).slice(-6);
const ITEM = `Shutter ${RUN}`;
const LIST = `Rate card ${RUN}`;

/**
 * The catalogue and its price lists (Phase 2 S4). Blacker starts with the items and rates of its reference
 * estimate. Sales reads the catalogue and what to charge; the estimator keeps it and is the only one to see costs.
 */
test("sales reads the catalogue and the rate card, without costs and without ways to change them", async ({
  page,
}) => {
  await signIn(page, USERS.sales);
  await page
    .getByRole("navigation", { name: "Blacker Interiors" })
    .getByRole("link", { name: "Catalogue" })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Catalogue" })).toBeVisible();
  const table = page.getByRole("table", { name: "Catalogue" });
  await expect(table.getByRole("row").filter({ hasText: "Wardrobe" })).toContainText("By area");
  await expect(page.getByRole("link", { name: "Add an item" })).toHaveCount(0);
  await expect(table.getByRole("link", { name: "Wardrobe" })).toHaveCount(0); // a name, not a way in
  await expectNoA11yViolations(page, "catalogue (en)");

  await page.getByLabel("Search").fill("granite");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(table.getByRole("row")).toHaveCount(2); // the heading row and one item
  await expect(table).toContainText("Granite, mid variant");
  await expect(table).toContainText("granite"); // its tag
  await page.getByRole("link", { name: "Reset" }).click();
  // The filters are empty again before the next one is chosen.
  await page.waitForURL(/\/t\/blacker\/catalog$/);
  await expect(page.getByLabel("Search")).toHaveValue("");
  await expect(table).toContainText("Wardrobe");
  await page.getByLabel("Category").selectOption({ label: "Finish" });
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(table).toContainText("Edge banding (matt / glossy)");
  await expect(table).not.toContainText("Wardrobe");

  await page.getByRole("link", { name: "Price lists" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Price lists" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Add a price list" })).toHaveCount(0);
  await page.getByRole("link", { name: "Rate card 2026" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Rate card 2026" })).toBeVisible();
  const prices = page.getByRole("table", { name: "Prices" });
  await expect(prices.getByRole("row").filter({ hasText: "Base unit" })).toContainText("1650");
  await expect(prices.getByRole("columnheader", { name: "Cost" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save prices" })).toHaveCount(0);
  await expect(page.getByText("Only someone who may change the catalogue can edit prices.")).toBeVisible();
  await expectNoA11yViolations(page, "price list, read only (en)");

  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expectNoA11yViolations(page, "price list, read only (ar)");
  await page.goto("/t/blacker/catalog");
  await expect(page.getByRole("heading", { level: 1, name: "الكتالوج" })).toBeVisible();
  await expectNoA11yViolations(page, "catalogue (ar)");
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
});

test("the estimator adds an item, is told what does not fit, and switches it off", async ({ page }) => {
  await signIn(page, USERS.estimator);
  await page.goto("/t/blacker/catalog");
  await page.getByRole("link", { name: "Add an item" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Add an item" })).toBeVisible();
  await page.getByLabel("Name", { exact: true }).fill(ITEM);
  await page.getByLabel("Code", { exact: true }).fill(`SH-${RUN}`);
  await page.getByLabel("Priced").selectOption({ label: "By formula" });
  await page.getByLabel("Unit", { exact: true }).selectOption({ label: "no." });
  await page.getByLabel("Tags", { exact: true }).fill("Shutter, Glass");
  await expectNoA11yViolations(page, "catalogue item form (en)");
  // Priced by formula, but no formula: the form comes back with what was typed.
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByText("An item priced by formula needs the formula, and only such an item has one."),
  ).toBeVisible();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue(ITEM);
  await expect(page.getByLabel("Priced")).toHaveValue("formula");
  await page.getByLabel("Formula", { exact: true }).fill("(W*H + 2*H*D) * rate");
  // How it is built and how large it usually is, for the 3D view of a design.
  await page.getByLabel("Built as").selectOption({ label: "Wall unit" });
  await page.getByLabel("Usual width (mm)").fill("900");
  await page.getByLabel("Usual depth (mm)").fill("350");
  await page.getByRole("button", { name: "Save", exact: true }).click();

  await expect(page.getByRole("heading", { level: 1, name: "Catalogue" })).toBeVisible();
  await page.getByLabel("Search").fill(ITEM);
  await page.getByRole("button", { name: "Apply filters" }).click();
  const row = page.getByRole("table", { name: "Catalogue" }).getByRole("row").filter({ hasText: ITEM });
  await expect(row).toContainText("By formula");
  await expect(row).toContainText("shutter, glass");
  await expect(row).toContainText(`SH-${RUN}`);

  // Switched off, it leaves the list people pick from, and stays findable for whoever keeps the catalogue.
  await row.getByRole("link", { name: ITEM }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Change the item" })).toBeVisible();
  await expect(page.getByLabel("Formula", { exact: true })).toHaveValue("(W*H + 2*H*D) * rate");
  await expect(page.getByLabel("Built as")).toHaveValue("wall_unit");
  await expect(page.getByLabel("Usual width (mm)")).toHaveValue("900");
  await expect(page.getByLabel("Usual height (mm)")).toHaveValue("");
  await page.getByLabel("In use").uncheck();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByLabel("Search").fill(ITEM);
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.getByText("No items match.")).toBeVisible();
  await page.getByLabel("Show").selectOption({ label: "All, also switched off" });
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.getByRole("row").filter({ hasText: ITEM })).toContainText("Switched off");
});

test("the estimator makes a price list, types rates and costs, and clears up", async ({ page }) => {
  await signIn(page, USERS.estimator);
  await page.goto("/t/blacker/catalog/price-lists");
  const add = page.getByRole("region", { name: "Add a price list" });
  await add.getByLabel("Name").fill(LIST);
  await expect(add.getByLabel("Currency")).toHaveValue("INR");
  await add.getByLabel("Valid from").fill("2027-06-01");
  await add.getByLabel("Valid until").fill("2027-01-01");
  await add.getByRole("button", { name: "Add a price list" }).click();
  await expect(add.getByText("The last day cannot be before the first.")).toBeVisible();
  await add.getByLabel("Valid until").fill("");
  await add.getByRole("button", { name: "Add a price list" }).click();

  await expect(page.getByRole("heading", { level: 1, name: LIST })).toBeVisible();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  const prices = page.getByRole("table", { name: "Prices" });
  await expect(prices.getByRole("columnheader", { name: "Cost" })).toBeVisible();
  await prices.getByLabel("Rate for Loft").fill("990.50");
  await prices.getByLabel("Cost of Loft").fill("700");
  await prices.getByLabel("Rate for Wardrobe").fill("fifteen hundred");
  await page.getByRole("button", { name: "Save prices" }).click();
  await expect(page.getByText("Enter amounts as numbers, for example 1350 or 1350.50.")).toBeVisible();
  await prices.getByLabel("Rate for Wardrobe").fill("1,600");
  await page.getByRole("button", { name: "Save prices" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await expect(prices.getByLabel("Rate for Loft")).toHaveValue("990.50");
  await expect(prices.getByLabel("Cost of Loft")).toHaveValue("700");
  await expect(prices.getByLabel("Rate for Wardrobe")).toHaveValue("1600");
  await expect(prices.getByLabel("Rate for Base unit")).toHaveValue("");
  await expectNoA11yViolations(page, "price list with prices (en)");

  // An emptied rate takes the item out of this list.
  await prices.getByLabel("Rate for Wardrobe").fill("");
  await page.getByRole("button", { name: "Save prices" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await expect(prices.getByLabel("Rate for Wardrobe")).toHaveValue("");
  await page.goto("/t/blacker/catalog/price-lists");
  await expect(page.getByRole("row").filter({ hasText: LIST }).getByRole("cell").last()).toHaveText("1"); // one item priced

  // Clearing up: the list, then the item of the test before.
  await page.getByRole("link", { name: LIST }).click();
  await page.getByText("Delete the price list").click();
  await page.getByRole("button", { name: "Yes, delete" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Price lists" })).toBeVisible();
  await expect(page.getByRole("link", { name: LIST })).toHaveCount(0);
  await page.goto(`/t/blacker/catalog?show=all&q=${encodeURIComponent(ITEM)}`);
  await page.getByRole("link", { name: ITEM }).click();
  await page.getByText("Delete the item").click();
  await page.getByRole("button", { name: "Yes, delete" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Catalogue" })).toBeVisible();
});
