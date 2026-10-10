import { expect, test } from "@playwright/test";
import { expectNoA11yViolations, signIn, USERS } from "./helpers";

// The later tests carry on with the quote the first one makes, so a retry must run them again together.
test.describe.configure({ mode: "serial" });

const RUN = String(Date.now()).slice(-6);
const CLIENT = `Quote client ${RUN}`;
const PROJECT = `Quote project ${RUN}`;
let quoteUrl = "";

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
  quoteUrl = page.url();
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

  // A line that is not complete yet counts for nothing and is listed; the rest is still worked out.
  await wardrobe.getByLabel("Rate", { exact: true }).fill("");
  await expect(check).toContainText("Bedroom, line 1: Not complete yet: it has no rate.");
  await expect(totals).toContainText("₹2,950"); // the transport alone, with tax
  await expect(
    page.getByText('Finish the lines listed under "To check" before this quote can be issued.'),
  ).toBeVisible();
  // Something typed wrongly cannot be worked out at all, and is named.
  await wardrobe.getByLabel("Rate", { exact: true }).fill("abc");
  await expect(check).toContainText(
    "The totals cannot be worked out yet. Bedroom, line 1: A number is not written as a number.",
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

  // The estimator joins the project's team, and so reaches its quotes.
  const team = page.getByRole("region", { name: "Team" });
  await team.getByText("Add someone to the team").click();
  await team.getByLabel("Person").selectOption({ label: "Blacker Estimator" });
  await team.getByRole("button", { name: "Add to the team" }).click();
  await expect(team.getByRole("listitem").filter({ hasText: "Blacker Estimator" })).toBeVisible();
});

/**
 * Versions and approval (Phase 2 S7). A discount above what the estimator may give alone (5%) makes the quote wait
 * for approval; the sales manager, whose limit (15%) covers it, approves it; it is issued; a change afterwards is a
 * new version that can be compared with the one before, and replaces it when issued.
 */
test("a discount above the limit sends the quote for approval instead of out", async ({ page }) => {
  await signIn(page, USERS.estimator);
  await page.goto(quoteUrl);
  const steps = page.getByRole("region", { name: "Next steps" });
  await expect(steps.getByRole("button", { name: "Issue the quote" })).toBeEnabled();

  await page.getByLabel("Discount on the quote").selectOption({ label: "Percent" });
  await page.getByLabel("Discount value").fill("10");
  await expect(page.getByRole("region", { name: "Totals" })).toContainText(
    "The discounts add up to 10%, above the 5% you may give on your own. This quote needs approval before it is issued.",
  );
  // What is issued must be what is on the screen: the steps wait for the save.
  await expect(steps.getByRole("button", { name: "Issue the quote" })).toBeDisabled();
  await expect(steps).toContainText("Save your changes before taking the next step.");
  await page.getByRole("button", { name: "Save the quote" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await expect(steps.getByRole("button", { name: "Issue the quote" })).toHaveCount(0);

  await steps.getByRole("button", { name: "Send for approval" }).click();
  await expect(steps).toContainText("Send this quote to a manager for approval?");
  await expectNoA11yViolations(page, "quote step question (en)");
  await steps.getByRole("button", { name: "Cancel" }).click();
  await steps.getByRole("button", { name: "Send for approval" }).click();
  await steps.getByRole("button", { name: "Yes, go ahead" }).click();

  await expect(page.getByText("Waiting for approval", { exact: true })).toBeVisible();
  await expect(page.getByText("Waiting for approval. The discounts add up to 10%.")).toBeVisible();
  await expect(page.getByRole("region", { name: "History" })).toContainText(
    /Sent for approval by .+ on .+\./,
  );
  // It is a document now, not a builder; its author can still take it back.
  await expect(page.getByRole("button", { name: "Save the quote" })).toHaveCount(0);
  await expect(page.getByRole("table", { name: "Bedroom" })).toBeVisible();
  await expect(steps.getByRole("button")).toHaveText(["Send back to draft"]);
});

test("the sales manager was told that it is waiting, and approves it with a note", async ({ page }) => {
  await signIn(page, USERS.sales);
  await page.waitForURL(/\/t\/blacker$/);
  // The notification leads straight to the quote.
  await page.goto("/t/blacker/notifications?show=unread");
  const waiting = page
    .getByRole("listitem")
    .filter({ hasText: "A quote is waiting for your approval" })
    .filter({ hasText: "Interior works" });
  await waiting
    .first()
    .getByRole("button", { name: /^Open: / })
    .click();
  await expect(page).toHaveURL(quoteUrl);
  const steps = page.getByRole("region", { name: "Next steps" });
  await expect(steps.getByRole("button")).toHaveText(["Approve", "Send back to draft"]);
  await steps.getByRole("button", { name: "Approve" }).click();
  await steps.getByLabel("Note (optional)").fill("Fine for this client");
  await steps.getByRole("button", { name: "Yes, go ahead" }).click();
  await expect(page.getByText("Approved", { exact: true })).toBeVisible();
  const history = page.getByRole("region", { name: "History" });
  await expect(history).toContainText(/Approved by .+ on .+\./);
  await expect(history).toContainText("Note: Fine for this client");
  await expectNoA11yViolations(page, "approved quote (en)");
});

test("it is issued, changed in a new version that is compared with the first, and accepted", async ({
  page,
}) => {
  await signIn(page, USERS.estimator);
  // The author was told what was decided.
  await page.goto("/t/blacker/notifications?show=unread");
  await expect(
    page
      .getByRole("listitem")
      .filter({ hasText: "was approved. It can be issued now. Note: Fine for this client" })
      .first(),
  ).toBeVisible();
  await page.goto(quoteUrl);
  const steps = page.getByRole("region", { name: "Next steps" });
  await expect(steps.getByRole("button")).toHaveText(["Send back to draft", "Issue the quote"]);
  await steps.getByRole("button", { name: "Issue the quote" }).click();
  await expect(steps).toContainText("It can no longer be changed afterwards");
  await steps.getByRole("button", { name: "Yes, go ahead" }).click();
  await expect(page.getByText("Issued", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "History" })).toContainText(/Issued by .+ on .+\./);
  await expect(steps.getByRole("button")).toHaveText([
    "Mark as accepted",
    "Mark as declined",
    "Start a new version",
  ]);

  // A change now is a new version: a draft copy, with the first still in force.
  await steps.getByRole("button", { name: "Start a new version" }).click();
  await steps.getByRole("button", { name: "Yes, go ahead" }).click();
  await expect(page.getByText("Version 2", { exact: true })).toBeVisible();
  const versions = page.getByRole("region", { name: "Versions" });
  await expect(versions.getByRole("listitem")).toHaveCount(2);
  await expect(versions.getByRole("listitem").nth(0)).toContainText("Version 2 (shown)");
  await expect(versions.getByRole("listitem").nth(0)).toContainText("Draft");
  await expect(versions.getByRole("listitem").nth(1)).toContainText("Issued");
  const wardrobe = page.getByRole("region", { name: "Bedroom", exact: true }).locator("ol > li").nth(0);
  await expect(wardrobe.getByLabel("Description")).toHaveValue("Wardrobe");
  await wardrobe.getByLabel("Rate", { exact: true }).fill("1600");
  await page.getByLabel("Discount on the quote").selectOption({ label: "None" });
  await page.getByRole("button", { name: "Save the quote" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();

  await versions.getByRole("link", { name: "Compare with version 1" }).click();
  await expect(page.getByRole("heading", { level: 1, name: /: Version 1 and version 2$/ })).toBeVisible();
  const about = page.getByRole("table", { name: "About the quote" });
  await expect(about.getByRole("row").filter({ hasText: "Discount on the quote" })).toContainText("10%");
  const room = page.getByRole("table", { name: "Bedroom" });
  const changed = room.getByRole("row").filter({ hasText: "Wardrobe" });
  await expect(changed).toContainText("Changed");
  await expect(changed).toContainText("1600.00");
  await expect(changed).toContainText("was 1500.00");
  await expect(room.getByRole("row").filter({ hasText: "Transport" })).toHaveCount(0); // unchanged lines are left out
  await expect(page.getByRole("region", { name: "Totals" })).toContainText("Payable, rounded");
  await expectNoA11yViolations(page, "quote comparison (en)");
  // Changing the language keeps the page and its query, although it was reached by a link inside the app.
  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page).toHaveURL(/\/compare\?from=1&to=2$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("النسخة 1");
  await expectNoA11yViolations(page, "quote comparison (ar)");
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page).toHaveURL(/\/compare\?from=1&to=2$/);

  // Issuing the second replaces the first; the client then accepts it and the quote is closed.
  await page.getByRole("link", { name: "Back to the quote" }).click();
  await page
    .getByRole("region", { name: "Next steps" })
    .getByRole("button", { name: "Issue the quote" })
    .click();
  await page
    .getByRole("region", { name: "Next steps" })
    .getByRole("button", { name: "Yes, go ahead" })
    .click();
  await expect(versions.getByRole("listitem").nth(0)).toContainText("Issued");
  await expect(versions.getByRole("listitem").nth(1)).toContainText("Replaced by a newer version");
  await steps.getByRole("button", { name: "Mark as accepted" }).click();
  await steps.getByLabel("Note (optional)").fill("Confirmed by phone");
  await steps.getByRole("button", { name: "Yes, go ahead" }).click();
  await expect(page.getByRole("region", { name: "History" })).toContainText("Note: Confirmed by phone");
  await expect(versions.getByRole("listitem").nth(0)).toContainText("Accepted");
  await expect(page.getByRole("region", { name: "Next steps" })).toHaveCount(0);

  // The first version can still be read, and says what became of it.
  await versions.getByRole("link", { name: "Version 1", exact: true }).click();
  await expect(page.getByText("This is an older version. The newest is version 2.")).toBeVisible();
  await expect(page.getByRole("region", { name: "History" })).toContainText(
    /Replaced by a newer version on .+\./,
  );
});

/** The limits and defaults behind all of this are the workspace's own to set (P2-Q4 to P2-Q7). */
test("the owner sets the quote number prefix, the validity and the discount limits", async ({ page }) => {
  await signIn(page, USERS.admin);
  await page.waitForURL(/\/t\/blacker$/);
  await page.goto("/t/blacker/settings");
  await page.getByRole("link", { name: "Quotes", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Quote settings" })).toBeVisible();
  await expect(page.getByLabel("Prefix of quote numbers")).toHaveValue("Q");
  await expect(page.getByLabel("Days a new quote is valid")).toHaveValue("15");
  await expect(page.getByLabel("Limit for people who write quotes (%)")).toHaveValue("5");
  const approver = page.getByLabel("Limit for people who approve quotes (%)");
  await expect(approver).toHaveValue("15");
  await expectNoA11yViolations(page, "quote settings (en)");

  // An approver cannot be allowed less than the people they approve for; what was typed stays.
  await approver.fill("3");
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "The limit for approvers cannot be below the limit for writers." }),
  ).toBeVisible();
  await expect(approver).toHaveValue("3");

  await approver.fill("15");
  await page.getByLabel("Days a new quote is valid").fill("20");
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Days a new quote is valid")).toHaveValue("20");
  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expectNoA11yViolations(page, "quote settings (ar)");
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");

  // Back to the default, which the other tests count on. (Opened afresh, so that "Saved." is this save's.)
  await page.goto("/t/blacker/settings/quotes");
  await expect(page.getByText("Saved.", { exact: true })).toHaveCount(0);
  await page.getByLabel("Days a new quote is valid").fill("15");
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Days a new quote is valid")).toHaveValue("15");
});
