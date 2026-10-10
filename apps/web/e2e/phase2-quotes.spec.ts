import { expect, test } from "@playwright/test";
import { expectNoA11yViolations, signIn, USERS } from "./helpers";

const RUN = String(Date.now()).slice(-6);
const CLIENT = `Quote client ${RUN}`;
const PROJECT = `Quote project ${RUN}`;

/**
 * The quote builder (Phase 2 S6). A sales executive starts a quote on a project, adds a room, picks a line from the
 * catalogue with its rate, types measurements and sees the totals, the tax and the things to check follow at once.
 * What is saved is what the server works out, and it reads as a document afterwards.
 */
test("sales builds a quote from the catalogue, sees it worked out while typing, and saves it", async ({
  page,
}) => {
  await signIn(page, USERS.sales);
  await page.waitForURL(/\/t\/blacker$/);

  // A client and a project to quote for.
  await page.goto("/t/blacker/clients/new");
  await page.getByLabel("Name", { exact: true }).fill(CLIENT);
  await page.getByLabel("Phone").fill(`98${RUN}11`);
  await page.getByRole("button", { name: "Save client" }).click();
  await expect(page.getByRole("heading", { level: 1, name: CLIENT })).toBeVisible();
  await page.getByRole("region", { name: "Projects" }).getByRole("link", { name: "Add a project" }).click();
  await page.getByLabel("Project name").fill(PROJECT);
  await page.getByRole("button", { name: "Save project" }).click();
  await expect(page.getByRole("heading", { level: 1, name: PROJECT })).toBeVisible();

  const onProject = page.getByRole("region", { name: "Quotes" });
  await expect(onProject).toContainText("No quotes yet.");
  await onProject.getByRole("button", { name: "Start a quote" }).click();
  await page.waitForURL(/\/t\/blacker\/quotes\/[0-9a-f-]{36}$/);
  const quoteUrl = page.url();
  await expect(page.getByRole("heading", { level: 1, name: /^Q-\d{4}-\d{4}$/ })).toBeVisible();
  await expect(page.getByText("Draft", { exact: true })).toBeVisible();
  const check = page.getByRole("region", { name: "To check" });
  await expect(check).toContainText("Nothing to check.");

  // A room, and a line picked from the catalogue: its name, unit and today's rate come with it.
  await page.getByLabel("Title", { exact: true }).fill("Interior works");
  await page.getByRole("button", { name: "Add a room or section" }).click();
  await page.getByLabel("Room or section").fill("Bedroom");
  const bedroom = page.getByRole("region", { name: "Bedroom", exact: true });
  await expect(bedroom).toContainText("No lines yet.");
  await bedroom.getByRole("button", { name: "Add from the catalogue" }).click();
  const picker = bedroom.getByRole("region", { name: "Catalogue item" });
  await picker.getByLabel("Search the catalogue").fill("wardrobe");
  await expect(picker.getByRole("listitem").filter({ hasText: "Wardrobe" })).toContainText("₹1,500 / sq.ft");
  await picker.getByRole("button", { name: "Add Wardrobe", exact: true }).click();
  await picker.getByRole("button", { name: "Close the catalogue" }).click();
  await expect(picker).toHaveCount(0);

  const lines = bedroom.locator("ol > li");
  const wardrobe = lines.nth(0);
  await expect(wardrobe.getByLabel("Description")).toHaveValue("Wardrobe");
  await expect(wardrobe.getByLabel("Rate", { exact: true })).toHaveValue("1500");
  await expect(wardrobe.getByLabel("Unit")).toHaveValue("sqft");
  await wardrobe.getByLabel("Width").fill("10");
  await wardrobe.getByLabel("Height").fill("8");
  await expect(wardrobe).toContainText("Measured: 80 sq.ft");
  await expect(wardrobe).toContainText("₹1,20,000");
  const totals = page.getByRole("region", { name: "Totals" });
  await expect(totals).toContainText("Total before tax");
  await expect(totals).toContainText("CGST 9%");
  await expect(totals).toContainText("SGST 9%");
  await expect(totals).toContainText("₹10,800");
  await expect(totals).toContainText("₹1,41,600");

  // A quantity stated by hand is used instead of the measured one, and is something to check.
  await wardrobe.getByLabel("Stated quantity").fill("90");
  await expect(wardrobe).toContainText("₹1,35,000");
  await expect(check).toContainText(
    "Bedroom, line 1: The stated quantity (90) is not what the measurements give (80).",
  );
  await expect(wardrobe).toContainText("The stated quantity (90) is not what the measurements give (80).");

  // A line typed by hand, as a lump sum.
  await bedroom.getByRole("button", { name: "Add a line" }).click();
  const transport = lines.nth(1);
  await transport.getByLabel("Description").fill("Transport");
  await transport.getByLabel("Type").selectOption({ label: "Lump sum" });
  await transport.getByLabel("Lump sum", { exact: true }).fill("2500");
  await expect(bedroom).toContainText("₹1,37,500"); // the section's subtotal
  await expect(totals).toContainText("₹12,375");
  await expect(totals).toContainText("₹1,62,250");

  // The usual payment schedule, split over what is payable.
  const schedule = page.getByRole("region", { name: "Payment schedule" });
  await schedule.getByRole("button", { name: "Use 60 / 30 / 10" }).click();
  await expect(schedule.getByLabel("Milestone").first()).toHaveValue("Main advance");
  await expect(schedule).toContainText("₹97,350");
  await expect(schedule).toContainText("₹48,675");
  await expect(schedule).toContainText("₹16,225");

  // A line that cannot be worked out is named, and the totals wait for it.
  await wardrobe.getByLabel("Rate", { exact: true }).fill("");
  await expect(check).toContainText(
    "The totals cannot be worked out yet. Bedroom, line 1: A line has no rate.",
  );
  await expect(totals).toContainText("The totals cannot be worked out yet.");
  await wardrobe.getByLabel("Rate", { exact: true }).fill("1500");
  await expect(totals).toContainText("₹1,62,250");

  // Lines move; saving keeps the order.
  await transport.getByRole("button", { name: "Move the line Transport up" }).click();
  await expect(lines.nth(0).getByLabel("Description")).toHaveValue("Transport");
  await lines.nth(0).getByRole("button", { name: "Move the line Transport down" }).click();
  await expect(lines.nth(0).getByLabel("Description")).toHaveValue("Wardrobe");

  await expect(page.getByText("There are changes that are not saved yet.")).toBeVisible();
  await expectNoA11yViolations(page, "quote builder (en)");
  await page.getByRole("button", { name: "Save the quote" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 1, name: /^Q-\d{4}-\d{4}: Interior works$/ }),
  ).toBeVisible();

  // The same quote as a document: the server's figures.
  await page.getByRole("link", { name: "View as a document" }).click();
  const room = page.getByRole("table", { name: "Bedroom" });
  await expect(room.getByRole("row").filter({ hasText: "Wardrobe" })).toContainText("₹1,35,000");
  await expect(room.getByRole("row").filter({ hasText: "Transport" })).toContainText("₹2,500");
  await expect(page.getByRole("region", { name: "Totals" })).toContainText("₹1,62,250");
  await expect(page.getByRole("region", { name: "Totals" })).toContainText("rupees only");
  await expect(page.getByRole("region", { name: "To check" })).toContainText(
    "is not what the measurements give",
  );
  await expect(page.getByRole("table", { name: "Payment schedule" })).toContainText("₹97,350");
  await expectNoA11yViolations(page, "quote document (en)");

  // Back in the builder everything is as it was saved; it reads right to left in Arabic.
  await page.getByRole("link", { name: "Change the quote" }).click();
  await expect(page).toHaveURL(quoteUrl);
  const again = page.getByRole("region", { name: "Bedroom", exact: true }).locator("ol > li");
  await expect(again.nth(0).getByLabel("Width")).toHaveValue("10");
  await expect(again.nth(0).getByLabel("Stated quantity")).toHaveValue("90");
  await expect(again.nth(1).getByLabel("Lump sum", { exact: true })).toHaveValue("2500");
  await expect(page.getByText("There are changes that are not saved yet.")).toHaveCount(0);
  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("button", { name: "حفظ عرض السعر" })).toBeVisible();
  await expectNoA11yViolations(page, "quote builder (ar)");
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");

  // The project lists its quote with what is payable.
  await page.getByRole("link", { name: "Back to the project" }).click();
  await expect(page.getByRole("heading", { level: 1, name: PROJECT })).toBeVisible();
  const listed = page.getByRole("region", { name: "Quotes" }).getByRole("listitem");
  await expect(listed).toHaveCount(1);
  await expect(listed).toContainText("Interior works");
  await expect(listed).toContainText("Draft");
});
