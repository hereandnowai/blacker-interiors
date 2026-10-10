import { expect, test } from "@playwright/test";
import { expectNoA11yViolations, signIn, USERS } from "./helpers";

const RUN = String(Date.now()).slice(-6);
const CSV_HEAD =
  "Part,Length (mm),Width (mm),Thickness (mm),Quantity,Material,Long edges banded,Short edges banded";

/**
 * Production (Phase 5 S6). A production order is written for a project; its cut list is read from a CSV file
 * (a row that is wrong is named and nothing is kept), added to by hand, and given out again as a file; the order
 * then moves through the stages one at a time, goes back one with a reason, and is dispatched.
 */
test("the owner writes a production order, gives it a cut list and takes it through the stages", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  const NAME = `Factory ${RUN}-${String(testInfo.retry)}`;
  await signIn(page, USERS.admin);
  await page.waitForURL(/\/t\/blacker$/);
  await page.goto("/t/blacker/clients/new");
  await page.getByLabel("Name", { exact: true }).fill(`${NAME} client`);
  await page.getByLabel("Phone").fill(`95${RUN}4${String(testInfo.retry)}`);
  await page.getByRole("button", { name: "Save client" }).click();
  await page.getByRole("region", { name: "Projects" }).getByRole("link", { name: "Add a project" }).click();
  await page.getByLabel("Project name").fill(`${NAME} project`);
  await page.getByRole("button", { name: "Save project" }).click();
  await expect(page.getByRole("heading", { level: 1, name: `${NAME} project` })).toBeVisible();

  // From the project to its production orders, and a new one for it.
  await page
    .getByRole("region", { name: "Production" })
    .getByRole("link", { name: "See this project's production orders" })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Production" })).toBeVisible();
  await expect(page.getByText("No production order matches.")).toBeVisible();
  await page.getByRole("link", { name: "New production order" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "New production order" })).toBeVisible();
  await expect(page.getByText(`${NAME} project`)).toBeVisible();
  await expect(page.getByText("This project has no signed contract yet")).toBeVisible();
  await page.getByLabel("What this job is").fill("Bedroom wardrobes");
  await page.getByRole("button", { name: "Save the production order" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Type at least one thing that is made." }),
  ).toBeVisible();
  await page.getByLabel("Row 1: what is made").fill("Wardrobe, 3 doors");
  await page.getByLabel("Row 1: quantity").fill("2");
  await page.getByLabel("Needed by").fill("2026-11-20");
  await page.getByRole("button", { name: "Save the production order" }).click();
  await page.waitForURL(/\/t\/blacker\/production\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1, name: /^PRD\/\d\d-\d\d\/\d{4}$/ })).toBeVisible();
  const number = (await page.getByRole("heading", { level: 1 }).innerText()).trim();
  await expect(page.getByText("Planned", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "What is made" })).toContainText("Wardrobe, 3 doors");

  // The cut list comes from the factory's spreadsheet. A row that is wrong is named, and nothing is kept.
  const cut = page.getByRole("region", { name: "Cut list" });
  await expect(cut).toContainText("There is no cut list yet.");
  const read = async (rows: string[]): Promise<void> => {
    // The form may still be open from the last time.
    if (!(await cut.getByLabel("CSV file").isVisible()))
      await cut.getByText("Read a cut list from a CSV file", { exact: true }).click();
    await cut.getByLabel("CSV file").setInputFiles({
      name: "cut-list.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(`${[CSV_HEAD, ...rows].join("\r\n")}\r\n`, "utf8"),
    });
    await cut.getByRole("button", { name: "Read the file" }).click();
  };
  await read(["Side panel,2100,560,18,2,Plywood BWP,2,0", "Shelf,864,wide,18,5,Plywood BWP,1,0"]);
  await expect(cut.getByRole("alert")).toContainText(
    "Row 3 of the file: The width is not a number of millimetres above nothing.",
  );
  await expect(cut).toContainText("There is no cut list yet.");
  await read(["Side panel,2100,560,18,2,Plywood BWP,2,0", "Shelf,864,540,18,5,Plywood BWP,1,0"]);
  await expect(cut.getByText("The cut list is saved.")).toBeVisible();
  // 2 x 2.1 x 0.56 + 5 x 0.864 x 0.54 square metres; 2 x 2 x 2.1 + 5 x 0.864 metres of edge band.
  const totals = cut.getByRole("table", { name: "What the cut list adds up to" });
  const thick = totals.getByRole("row").filter({ hasText: "18 mm thick" });
  await expect(thick).toContainText("Plywood BWP");
  await expect(thick.getByRole("cell").nth(1)).toHaveText("7");
  await expect(thick.getByRole("cell").nth(2)).toHaveText("4.685");
  await expect(thick.getByRole("cell").nth(3)).toHaveText("12.720");

  // A back panel is added by hand, of the same board but thinner.
  await cut.getByText("Change the cut list", { exact: true }).click();
  await expect(cut.getByLabel("Row 1: part")).toHaveValue("Side panel");
  await cut.getByLabel("Row 3: part").fill("Back");
  await cut.getByLabel("Row 3: length in mm").fill("2100");
  await cut.getByLabel("Row 3: width in mm").fill("900");
  await cut.getByLabel("Row 3: pieces").fill("1");
  await cut.getByRole("button", { name: "Save the cut list" }).click();
  await expect(cut.getByRole("alert")).toContainText("A size is a number of millimetres above nothing");
  await cut.getByLabel("Row 3: thickness in mm").fill("6");
  await expect(cut.getByLabel("Row 3: material")).toHaveValue("Plywood BWP");
  await cut.getByRole("button", { name: "Save the cut list" }).click();
  await expect(totals.getByRole("row").filter({ hasText: "6 mm thick" })).toContainText("1.890");
  const parts = cut.getByRole("table", { name: "Cut list", exact: true });
  await expect(parts.getByRole("row").filter({ hasText: "Back" })).toContainText("2100 × 900 × 6");
  await expect(parts.getByRole("row").filter({ hasText: "Shelf" })).toContainText("Long: 1, short: 0");
  const waiting = page.waitForEvent("download");
  await cut.getByRole("link", { name: "Download the cut list (CSV)" }).click();
  expect((await waiting).suggestedFilename()).toMatch(/^cut-list-[0-9a-f]{8}\.csv$/);
  await expectNoA11yViolations(page, "production order with a cut list (en)");
  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("heading", { level: 2, name: "قائمة القص" })).toBeVisible();
  await expectNoA11yViolations(page, "production order with a cut list (ar)");
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");

  // Through the stages, one at a time.
  const next = page.getByRole("region", { name: "What next" });
  const now = page.locator('[aria-current="step"]');
  for (const stage of ["Cutting", "Edge banding", "Assembly", "Quality check"]) {
    await next.getByRole("button", { name: `Move on to: ${stage}` }).click();
    await expect(now).toContainText(stage);
  }
  // The quality check fails: back to assembly, with the reason.
  await next.getByText("Send back to: Assembly", { exact: true }).click();
  await next.getByLabel("Why it goes back").fill("A door is scratched");
  await next.getByRole("button", { name: "Send it back" }).click();
  await expect(now).toContainText("Assembly");
  const history = page.getByRole("region", { name: "History" });
  await expect(history).toContainText(/Quality check to Assembly: .+\./);
  await expect(history).toContainText("A door is scratched");
  await next.getByRole("button", { name: "Move on to: Quality check" }).click();
  await expect(now).toContainText("Quality check");
  await next.getByRole("button", { name: "Move on to: Dispatch" }).click();
  await expect(now).toContainText("Dispatch");
  await next.getByRole("button", { name: "Mark as dispatched" }).click();
  await expect(page.getByText("Dispatched", { exact: true })).toBeVisible();
  // It has gone out: nothing more is done to it.
  await expect(page.getByRole("region", { name: "What next" })).toHaveCount(0);
  await expect(cut.getByText("Change the cut list", { exact: true })).toHaveCount(0);
  await expectNoA11yViolations(page, "production order that was dispatched (en)");

  // The list shows what is still on the floor unless everything is asked for.
  await page.getByRole("link", { name: "Back to production" }).click();
  const listed = page.getByRole("table", { name: "Production" }).getByRole("row").filter({ hasText: number });
  await expect(listed).toHaveCount(0);
  await page.getByLabel("Show").selectOption({ label: "Everything" });
  await page.getByRole("button", { name: "Show", exact: true }).click();
  await expect(listed).toContainText("Dispatched");
  await expect(listed).toContainText("Bedroom wardrobes");
  await expectNoA11yViolations(page, "production orders (en)");
});

/** Someone who neither runs nor follows production has no way in. */
test("sales has no way in to production", async ({ page }) => {
  await signIn(page, USERS.sales);
  await page.waitForURL(/\/t\/blacker$/);
  await expect(
    page.getByRole("navigation", { name: "Blacker Interiors" }).getByRole("link", { name: "Production" }),
  ).toHaveCount(0);
  await page.goto("/t/blacker/production");
  await expect(page.getByRole("heading", { name: "You do not have access" })).toBeVisible();
});
