import { expect, test } from "@playwright/test";
import { expectNoA11yViolations, signIn, USERS } from "./helpers";

test.describe.configure({ mode: "serial" });

const NAME = `Meena Subramanian ${String(Date.now()).slice(-6)}`;

test("a sales manager adds a lead, sees what needs fixing, and finds the lead in the list", async ({
  page,
}) => {
  expect(await signIn(page, USERS.sales)).toBe("plain");
  await page.waitForURL(/\/t\/blacker$/);
  await page
    .getByRole("navigation", { name: "Blacker Interiors" })
    .getByRole("link", { name: "Leads" })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Leads" })).toBeVisible();
  await expectNoA11yViolations(page, "leads list (en)");

  await page.getByRole("link", { name: "Add lead" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Add a lead" })).toBeVisible();
  await expectNoA11yViolations(page, "lead form (en)");

  // Nothing typed: the form comes back with a summary and a message on the field.
  await page.getByRole("button", { name: "Save lead" }).click();
  // Next.js adds its own role="alert" route announcer, so the summary is located by its text.
  await expect(
    page.getByRole("alert").filter({ hasText: "Please fix the highlighted fields." }),
  ).toBeVisible();
  await expect(page.getByText("Enter the lead's name.")).toBeVisible();

  // A phone number that is not valid: the typed values survive the round trip.
  await page.getByLabel("Name", { exact: true }).fill(NAME);
  await page.getByLabel("Phone").fill("12345");
  await page.getByLabel("Locality").fill("Anna Nagar");
  await page.getByLabel("Property type").selectOption({ label: "Villa" });
  await page.getByRole("button", { name: "Save lead" }).click();
  await expect(page.getByText("Enter a valid phone number")).toBeVisible();
  await expect(page.getByLabel("Locality")).toHaveValue("Anna Nagar");
  await expect(page.getByLabel("Property type")).toHaveValue("villa"); // choices survive too, not only text
  await expectNoA11yViolations(page, "lead form with errors (en)");

  await page.getByLabel("Phone").fill("98842 25678");
  await page.getByLabel("E-mail").fill("Meena@Example.com");
  await page.getByLabel("Source").selectOption({ label: "Referral" });
  await page.getByLabel("Property type").selectOption({ label: "Apartment" });
  await page.getByLabel("Configuration").fill("3BHK");
  await page.getByLabel("City").fill("Chennai");
  await page.getByLabel("Budget from (INR)").fill("15,00,000");
  await page.getByLabel("Budget up to (INR)").fill("2500000");
  await page.getByLabel("Notes").fill("Kitchen and two wardrobes first.");
  await page.getByRole("button", { name: "Save lead" }).click();

  await expect(page.getByRole("heading", { level: 1, name: NAME })).toBeVisible();
  await expect(page.getByText("+919884225678")).toBeVisible();
  await expect(page.getByText("meena@example.com")).toBeVisible();
  await expect(page.getByText("₹15,00,000 – ₹25,00,000")).toBeVisible();
  await expect(page.getByText("3BHK · Anna Nagar, Chennai")).toBeVisible();
  await expect(page.getByText("Referral")).toBeVisible();
  await expect(page.getByText(/^Answer by /)).toBeVisible(); // the first-response timer has started
  await expect(page.getByRole("definition").filter({ hasText: "Warm" })).toContainText("30"); // a referral
  await expectNoA11yViolations(page, "lead page (en)");

  // Nobody owns the lead yet, so it waits on the manager's "My day".
  await page.goto("/t/blacker");
  const waiting = page.getByRole("region", { name: "Waiting for a first response" });
  await expect(waiting.getByRole("link", { name: NAME })).toBeVisible();
  await page.goto(`/t/blacker/leads?q=${encodeURIComponent(NAME)}`);
  await page.getByRole("link", { name: NAME }).click();

  await page.getByRole("link", { name: "Back to leads" }).click();
  await page.getByLabel("Search").fill("anna nag");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page).toHaveURL(/q=anna\+nag/);
  const row = page.getByRole("row", { name: new RegExp(NAME) });
  await expect(row).toContainText("New");
  await expect(row).toContainText("₹15,00,000 – ₹25,00,000");
  await page.getByLabel("Search").fill("nobody-by-this-name");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.getByText("No leads match these filters.")).toBeVisible();
});

test("the lead screens work in Arabic, right to left", async ({ page }) => {
  await signIn(page, USERS.sales);
  await page.goto("/t/blacker/leads");
  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("heading", { level: 1, name: "العملاء المحتملون" })).toBeVisible();
  await expectNoA11yViolations(page, "leads list (ar)");
  await page.getByRole("link", { name: "إضافة عميل محتمل" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "إضافة عميل محتمل" })).toBeVisible();
  await expectNoA11yViolations(page, "lead form (ar)");
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
});

test("the manager moves the lead on the board and its page, records why it was lost, then wins it", async ({
  page,
}) => {
  await signIn(page, USERS.sales);
  await page.goto("/t/blacker/leads");
  await page.getByRole("navigation", { name: "View" }).getByRole("link", { name: "Board" }).click();
  await expect(page).toHaveURL(/\/t\/blacker\/leads\/board$/);
  const newColumn = page.getByRole("region", { name: "New", exact: true });
  await expect(newColumn.getByRole("link", { name: NAME })).toBeVisible();
  await expectNoA11yViolations(page, "leads board (en)");

  // The card's own Move control (keyboard and touch path; dragging does the same thing).
  const card = newColumn.getByRole("listitem").filter({ hasText: NAME });
  await card.locator("summary").click();
  await card.getByLabel("Move to stage").selectOption({ label: "Contacted" });
  await card.locator('button[type="submit"]').click();
  await expect(
    page.getByRole("region", { name: "Contacted" }).getByRole("link", { name: NAME }),
  ).toBeVisible();
  await expect(newColumn.getByRole("link", { name: NAME })).toHaveCount(0);

  await page.getByRole("region", { name: "Contacted" }).getByRole("link", { name: NAME }).click();
  await expect(page.getByRole("heading", { level: 1, name: NAME })).toBeVisible();
  await expect(page.getByText("Moved from New to Contacted")).toBeVisible();

  // Lost needs a reason: the app asks for it and then completes the move.
  await page.getByLabel("Move to stage").selectOption({ label: "Lost" });
  await page.getByRole("button", { name: "Move", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Mark as lost" })).toBeVisible();
  await expectNoA11yViolations(page, "mark as lost (en)");
  await page.getByLabel("Why was this lead lost?").selectOption({ label: "Price too high" });
  await page.getByRole("button", { name: "Mark as lost" }).click();
  await expect(page.getByRole("heading", { level: 1, name: NAME })).toBeVisible();
  await expect(page.getByText("Reason lost: Price too high")).toBeVisible();
  await expect(page.getByText("Moved from Contacted to Lost (Price too high)")).toBeVisible();
  await expectNoA11yViolations(page, "lead page with history (en)");

  await page.getByLabel("Move to stage").selectOption({ label: "Won" });
  await page.getByRole("button", { name: "Move", exact: true }).click();
  await expect(page.getByText("Moved from Lost to Won")).toBeVisible();
  await expect(page.getByText("Reason lost:")).toHaveCount(0);
});

test("the manager logs a note, plans a site visit, finds it on My day and marks it done", async ({
  page,
}) => {
  await signIn(page, USERS.sales);
  await page.goto(`/t/blacker/leads?q=${encodeURIComponent(NAME)}`);
  await page.getByRole("link", { name: NAME }).click();
  const activity = page.getByRole("region", { name: "Activity", exact: true });
  const save = activity.getByRole("button", { name: "Save", exact: true });

  // A note needs text; once saved it is on the timeline and the form is empty again.
  await activity.getByLabel("Type").selectOption({ label: "Note" });
  await save.click();
  await expect(activity.getByText("Write the note.")).toBeVisible();
  await activity.getByLabel("Summary").fill("Prefers teak and a quiet study.");
  await save.click();
  const timeline = activity.getByRole("region", { name: "Timeline" });
  await expect(timeline.getByText("Prefers teak and a quiet study.")).toBeVisible();
  await expect(activity.getByLabel("Summary")).toHaveValue("");

  // A follow-up needs a time. One hour ago on the workspace's clock (India, UTC+5:30) makes it overdue at once.
  await activity.getByLabel("Type").selectOption({ label: "Site visit" });
  await activity.getByLabel("Follow-up to do").check();
  await save.click();
  await expect(activity.getByText("Choose the date and time for the follow-up.")).toBeVisible();
  // What was chosen is still chosen after the form came back.
  await expect(activity.getByLabel("Type")).toHaveValue("site_visit");
  await expect(activity.getByLabel("Follow-up to do")).toBeChecked();
  const anHourAgo = new Date(Date.now() + 4.5 * 3_600_000).toISOString().slice(0, 16);
  await activity.getByLabel("Date and time").fill(anHourAgo);
  await activity.getByLabel("Summary").fill("Measure the kitchen");
  await activity.getByLabel("Place").fill("12 Lake View Road, Anna Nagar");
  // Mark the spot: the map opens on the workspace's country, and a click places the pin and fills the coordinates.
  await activity.getByRole("button", { name: "Show the map" }).click();
  const picker = activity.getByRole("application", { name: "Map" });
  await expect(picker.getByRole("button", { name: "Zoom in" })).toBeVisible();
  await picker.click();
  await expect(activity.getByLabel("Latitude")).toHaveValue(/^\d{1,2}(\.\d+)?$/);
  await expect(activity.getByLabel("Longitude")).toHaveValue(/^\d{1,3}(\.\d+)?$/);
  await expectNoA11yViolations(page, "activity form with the map open (en)");
  // Coordinates can be typed as well; half a pair is refused with the form left as it was.
  await activity.getByLabel("Longitude").fill("");
  await save.click();
  await expect(activity.getByText("Enter both coordinates as numbers")).toBeVisible();
  await expect(activity.getByLabel("Place")).toHaveValue("12 Lake View Road, Anna Nagar");
  await activity.getByLabel("Latitude").fill("13.085");
  await activity.getByLabel("Longitude").fill("80.2101");
  await save.click();
  const todo = activity.getByRole("region", { name: "To do" });
  await expect(todo).toContainText("Site visit"); // saved as what was chosen, not as the first type in the list
  await expect(todo.getByText("Measure the kitchen")).toBeVisible();
  await expect(todo.getByText("Place: 12 Lake View Road, Anna Nagar")).toBeVisible();
  await expect(todo.getByText("Coordinates: 13.08500, 80.21010")).toBeVisible();
  await expect(todo.getByText("Overdue")).toBeVisible();
  await expectNoA11yViolations(page, "lead page with activity (en)");

  await page.goto("/t/blacker");
  const myDay = page.getByRole("region", { name: "My day" });
  await expect(myDay.getByRole("link", { name: NAME })).toBeVisible();
  await expect(myDay.getByText("Site visit: Measure the kitchen")).toBeVisible();
  await expectNoA11yViolations(page, "dashboard with My day (en)");
  await myDay.getByRole("button", { name: `Mark done: ${NAME}, Site visit` }).click();
  await expect(myDay.getByRole("link", { name: NAME })).toHaveCount(0);

  // Done follow-ups move from "To do" to the timeline, which also carries the stage changes.
  await page.goto(`/t/blacker/leads?q=${encodeURIComponent(NAME)}`);
  await page.getByRole("link", { name: NAME }).click();
  await expect(page.getByText("No follow-ups planned.")).toBeVisible();
  const history = page.getByRole("region", { name: "Timeline" });
  await expect(history.getByText("Measure the kitchen")).toBeVisible();
  await expect(history.getByText("Moved from Lost to Won")).toBeVisible();
  // Finishing the visit was the first contact with this lead.
  await expect(page.getByText(/^Answered /)).toBeVisible();
  // The marked spot can be looked at on a map, which loads only when asked for.
  await expect(history.getByRole("application", { name: "Map" })).toHaveCount(0);
  await history.getByText("Show on map").click();
  await expect(
    history.getByRole("application", { name: "Map" }).getByRole("button", { name: "Zoom out" }),
  ).toBeVisible();
  await expectNoA11yViolations(page, "lead timeline with a map (en)");

  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expectNoA11yViolations(page, "lead page with activity (ar)");
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
});

test("the manager is warned about a duplicate lead and merges it", async ({ page }) => {
  await signIn(page, USERS.sales);
  const twin = `Meena (web form) ${NAME.slice(-6)}`;
  await page.goto("/t/blacker/leads/new");
  await page.getByLabel("Name", { exact: true }).fill(twin);
  await page.getByLabel("Phone").fill("+91 98842 25678"); // the same number, typed differently
  await page.getByLabel("Notes").fill("Asked for a call back in the evening.");
  await page.getByRole("button", { name: "Save lead" }).click();
  await expect(page.getByRole("heading", { level: 1, name: twin })).toBeVisible();
  const warning = page.getByRole("region", { name: "This may be the same person" });
  await expect(warning.getByRole("link", { name: `Open ${NAME}` })).toBeVisible();
  await expect(warning.getByText(/^Same phone number ·/).first()).toBeVisible();
  await expectNoA11yViolations(page, "lead page with a duplicate warning (en)");

  // Merge the new lead into the first one: its notes and history move over and it is gone.
  await warning.getByRole("link", { name: `Open ${NAME}` }).click();
  await expect(page.getByRole("heading", { level: 1, name: NAME })).toBeVisible();
  const merge = page.getByRole("region", { name: "This may be the same person" });
  // Named by the lead it merges, because an earlier attempt of this run may have left another duplicate behind.
  await merge.getByLabel(`Merge ${twin} into this lead`).click();
  await merge.getByRole("button", { name: "Yes, merge" }).click();
  await expect(page.getByRole("heading", { level: 1, name: NAME })).toBeVisible();
  await expect(page.getByText("Asked for a call back in the evening.")).toBeVisible();
  await expect(page.getByRole("link", { name: `Open ${twin}` })).toHaveCount(0);
  await page.goto(`/t/blacker/leads?q=${encodeURIComponent(twin)}`);
  await expect(page.getByText("No leads match these filters.")).toBeVisible();
});

test("the manager sets up lead assignment and a new lead is assigned by it", async ({ page }) => {
  await signIn(page, USERS.sales);
  await page.goto("/t/blacker/settings");
  await page.getByRole("link", { name: "Lead assignment" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Lead assignment" })).toBeVisible();
  await expect(page.getByText("No rules yet.")).toBeVisible();
  await expectNoA11yViolations(page, "lead assignment (en)");

  // A rule: walk-in leads go to the admin. Everything else: the sales manager takes every turn.
  const bySource = page.getByRole("form", { name: "Add a rule by source" });
  await bySource.getByLabel("Source").selectOption({ label: "Walk-in" });
  await bySource.getByLabel("Person").selectOption({ label: "Blacker Admin" });
  await bySource.getByRole("button", { name: "Add rule" }).click();
  const rules = page.getByRole("table", { name: "Rules" });
  await expect(rules.getByRole("row").nth(1)).toContainText("Source is Walk-in");
  await expect(rules.getByRole("row").nth(1)).toContainText("Blacker Admin");
  await page.getByLabel("Blacker Sales").check();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
  await expect(page.getByLabel("Blacker Sales")).toBeChecked();

  const assigned = `Assigned ${NAME.slice(-6)}`;
  await page.goto("/t/blacker/leads/new");
  await expect(page.getByLabel("Owner")).toContainText("Assign automatically");
  await page.getByLabel("Name", { exact: true }).fill(assigned);
  await page.getByLabel("Source").selectOption({ label: "Walk-in" });
  await page.getByRole("button", { name: "Save lead" }).click();
  await expect(page.getByRole("heading", { level: 1, name: assigned })).toBeVisible();
  await expect(page.getByText("Blacker Admin")).toBeVisible(); // the rule decided, not the round

  // Put things back so that the other tests start from "no automatic assignment".
  await page.goto("/t/blacker/settings/assignment");
  await page.getByRole("button", { name: "Remove rule 1" }).click();
  await expect(page.getByText("No rules yet.")).toBeVisible();
  await page.getByLabel("Blacker Sales").uncheck();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByLabel("Blacker Sales")).not.toBeChecked();
  await page.goto(`/t/blacker/leads?q=${encodeURIComponent(assigned)}`);
  await page.getByRole("link", { name: assigned }).click();
  await page.getByText("Delete lead").click();
  await page.getByRole("button", { name: "Yes, delete it" }).click();
  await page.waitForURL(/\/t\/blacker\/leads$/);
});

test("the manager changes the lead score weights and reads the source report", async ({ page }) => {
  await signIn(page, USERS.sales);
  // A referral (30) that was answered in time (20) and had its site visit (30).
  await page.goto("/t/blacker/leads?sort=score");
  const scoreOf = (name: string) =>
    page
      .getByRole("row", { name: new RegExp(name) })
      .getByRole("cell")
      .nth(7);
  await expect(scoreOf(NAME)).toHaveText(/^80\s*Hot$/);
  await expect(page.getByLabel("Sort by")).toHaveValue("score");

  await page.goto("/t/blacker/settings");
  await page.getByRole("link", { name: "Lead score" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Lead score" })).toBeVisible();
  await expectNoA11yViolations(page, "lead score settings (en)");
  await page.getByLabel("Referral").fill("5");
  await page.getByLabel("Budget from (row 1)").fill("10,00,000");
  await page.getByLabel("Points (row 1)").fill("10");
  await page.getByRole("button", { name: "Save lead score" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
  await expect(page.getByLabel("Budget from (row 1)")).toHaveValue("1000000");
  // Scores follow at once: 5 + 20 + 30, and 10 for a budget of 25 lakh.
  await page.goto(`/t/blacker/leads?q=${encodeURIComponent(NAME)}`);
  await expect(scoreOf(NAME)).toHaveText(/^65\s*Hot$/);

  await page.getByRole("link", { name: "Sources" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Lead sources" })).toBeVisible();
  await page.getByLabel("Referral").fill("50,000");
  await page.getByRole("button", { name: "Save costs" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Costs saved." })).toBeVisible();
  const referral = page.getByRole("table", { name: "Lead sources" }).getByRole("row", { name: /Referral/ });
  await expect(referral.getByRole("cell").nth(6)).toHaveText("₹50,000");
  await expect(referral.getByRole("cell").nth(8)).toHaveText(/^₹/); // at least one referral was won
  await expectNoA11yViolations(page, "lead sources (en)");

  // Put the weights back for the other tests.
  await page.goto("/t/blacker/settings/lead-score");
  await page.getByLabel("Referral").fill("30");
  await page.getByLabel("Budget from (row 1)").fill("");
  await page.getByLabel("Points (row 1)").fill("");
  await page.getByRole("button", { name: "Save lead score" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
  await expect(page.getByLabel("Budget from (row 1)")).toHaveValue("");
});

test("a visitor sends an enquiry through the public form and it arrives as a lead", async ({
  page,
  browser,
}) => {
  await signIn(page, USERS.sales);
  await page.goto("/t/blacker/settings");
  await page.getByRole("link", { name: "Enquiry form" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Enquiry form" })).toBeVisible();
  await expect(page.getByText("The form is switched off.")).toBeVisible();
  await page.getByLabel("Accept enquiries through the public form").check();
  await page.getByLabel("Website addresses").fill("https://www.blacker.example/contact");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Line 1 is not a website address" })).toBeVisible();
  await page.getByLabel("Accept enquiries through the public form").check();
  await page.getByLabel("Website addresses").fill("https://www.blacker.example");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
  await expect(page.getByText('title="Enquiry form"')).toBeVisible(); // the code to paste
  await expectNoA11yViolations(page, "enquiry form settings (en)");

  // The visitor has no account and no cookies.
  const visitorContext = await browser.newContext();
  const visitor = await visitorContext.newPage();
  const enquirer = `Web Enquiry ${NAME.slice(-6)}`;
  const response = await visitor.goto("/enquiry/blacker?embed=1");
  expect(response?.headers()["content-security-policy"]).toContain(
    "frame-ancestors 'self' https://www.blacker.example",
  );
  expect(response?.headers()["x-frame-options"]).toBeUndefined();
  await expect(
    visitor.getByRole("heading", { level: 1, name: "Tell Blacker Interiors about your project" }),
  ).toBeVisible();
  await expectNoA11yViolations(visitor, "public enquiry form (en)");
  await visitor.getByRole("button", { name: "Send enquiry" }).click();
  await expect(visitor.getByText("Enter your name.")).toBeVisible();
  await expect(visitor.getByText("Give a phone number or an e-mail address.", { exact: true })).toBeVisible();
  await visitor.getByLabel("Your name").fill(enquirer);
  await visitor.getByLabel("Phone").fill("98410 77001");
  await visitor.getByLabel("Type of property").selectOption({ label: "Villa" });
  await visitor.getByLabel("City").fill("Chennai");
  await visitor.getByLabel("What would you like done?").fill("Full interiors for a new villa.");
  await visitor.getByLabel(/You may also send me news and offers/).check();
  await visitor.getByRole("button", { name: "Send enquiry" }).click();
  await expect(visitor.getByRole("heading", { name: "Thank you" })).toBeVisible();
  // Any other page of the app still refuses to be framed.
  const home = await visitor.goto("/");
  expect(home?.headers()["x-frame-options"]).toBe("DENY");
  await visitorContext.close();

  await page.goto(`/t/blacker/leads?q=${encodeURIComponent(enquirer)}`);
  await page.getByRole("link", { name: enquirer }).click();
  await expect(page.getByRole("heading", { level: 1, name: enquirer })).toBeVisible();
  await expect(page.getByText("+919841077001")).toBeVisible();
  // It came through the embedded form.
  await expect(page.getByRole("definition").filter({ hasText: /^Website form$/ })).toBeVisible();
  await expect(page.getByText("Full interiors for a new villa.")).toBeVisible();
  await expect(page.getByText(/^Answer by /)).toBeVisible();

  // Switch the form off again: the page is gone for visitors.
  await page.goto("/t/blacker/settings/enquiry-form");
  await page.getByLabel("Accept enquiries through the public form").uncheck();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("The form is switched off.")).toBeVisible();
});

test("the manager imports leads from a CSV file", async ({ page }) => {
  await signIn(page, USERS.sales);
  await page.goto("/t/blacker/leads");
  await page.getByRole("link", { name: "Import", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Import leads" })).toBeVisible();
  await expectNoA11yViolations(page, "lead import (en)");

  const tag = NAME.slice(-6);
  const csv =
    "Name,Phone,Source,City,Budget,Old ref\n" +
    `CSV ${tag} One,98410 66001,Referral,Chennai,1200000,R-1\n` +
    `CSV ${tag} Two,,walk-in,Madurai,,R-2\n` +
    `CSV ${tag} Three,12345,,,,R-3\n`;
  await page
    .getByLabel("CSV file")
    .setInputFiles({ name: "old-leads.csv", mimeType: "text/csv", buffer: Buffer.from(csv, "utf8") });
  await page.getByRole("button", { name: "Check the file" }).click();

  // The preview: what will be imported, what will be skipped and why. Nothing is created yet.
  await expect(page.getByRole("heading", { level: 1, name: "old-leads.csv" })).toBeVisible();
  await expect(page.getByText("Ready to import: 2 of 3 rows.")).toBeVisible();
  await expect(page.getByText(/^Rows with problems: 1\./)).toBeVisible();
  await expect(page.getByText("Columns that are not used: Old ref")).toBeVisible();
  const problems = page.getByRole("table", { name: "Rows with problems" });
  await expect(problems.getByRole("row").nth(1)).toContainText("Phone number is not valid");
  await expect(problems.getByRole("row").nth(1)).toContainText("4"); // its row in the spreadsheet
  await expect(page.getByRole("table", { name: "First rows" }).getByText("+919841066001")).toBeVisible();
  await expectNoA11yViolations(page, "lead import preview (en)");
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download the rows with problems" }).click();
  expect((await download).suggestedFilename()).toBe("rows-with-problems.csv");

  // Start it: the worker creates the leads and the page follows along by itself.
  await page.getByRole("button", { name: "Import leads (2)" }).click();
  await expect(page.getByText("Leads created: 2.")).toBeVisible({ timeout: 45_000 });
  await page.getByRole("link", { name: "Go to leads" }).click();
  await page.getByLabel("Search").fill(`CSV ${tag}`);
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.getByRole("link", { name: `CSV ${tag} One` })).toBeVisible();
  await expect(page.getByRole("link", { name: `CSV ${tag} Two` })).toBeVisible();
  await expect(page.getByRole("link", { name: `CSV ${tag} Three` })).toHaveCount(0);
  await expect(page.getByRole("row", { name: new RegExp(`CSV ${tag} One`) })).toContainText("₹12,00,000");
});

test("the manager adds a client with a contact and a property and finds it in the list", async ({ page }) => {
  await signIn(page, USERS.sales);
  await page.waitForURL(/\/t\/blacker$/);
  await page
    .getByRole("navigation", { name: "Blacker Interiors" })
    .getByRole("link", { name: "Clients" })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Clients" })).toBeVisible();
  await expectNoA11yViolations(page, "clients list (en)");
  await page.getByRole("link", { name: "Add client" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Add a client" })).toBeVisible();
  await expectNoA11yViolations(page, "client form (en)");

  // What needs fixing is said per field, and the choices made so far are kept.
  const company = `Kumar Hospitality ${NAME.slice(-6)}`;
  await page.getByRole("button", { name: "Save client" }).click();
  await expect(page.getByText("Enter the name.")).toBeVisible();
  await page.getByLabel("Company").check();
  await page.getByLabel("Name", { exact: true }).fill(company);
  await page.getByLabel("Phone").fill("12345");
  await page.getByRole("button", { name: "Save client" }).click();
  await expect(page.getByText("Enter a valid phone number")).toBeVisible();
  await expect(page.getByLabel("Company")).toBeChecked();
  await page.getByLabel("Phone").fill("98111 00002");
  await page.getByRole("button", { name: "Save client" }).click();
  await expect(page.getByRole("heading", { level: 1, name: company })).toBeVisible();
  await expect(page.getByText("+919811100002")).toBeVisible();

  const contacts = page.getByRole("region", { name: "Contacts" });
  await contacts.getByText("Add a contact").click();
  await contacts.getByLabel("Contact's name").fill("Latha R");
  await contacts.getByLabel("Role").fill("Facilities manager");
  await contacts.getByLabel("Contact's phone").fill("12");
  await contacts.getByRole("button", { name: "Save contact" }).click();
  await expect(contacts.getByRole("alert").filter({ hasText: "Enter a valid phone number" })).toBeVisible();
  await expect(contacts.getByLabel("Contact's name")).toHaveValue("Latha R");
  await contacts.getByLabel("Contact's phone").fill("98111 00003");
  await contacts.getByLabel("Main contact").check();
  await contacts.getByRole("button", { name: "Save contact" }).click();
  const latha = contacts.getByRole("listitem").filter({ hasText: "Latha R" });
  await expect(latha).toContainText("Facilities manager");
  await expect(latha).toContainText("Main contact");
  await expect(latha).toContainText("+919811100003");

  const properties = page.getByRole("region", { name: "Properties" });
  await properties.getByText("Add a property").click();
  await properties.getByRole("button", { name: "Save property" }).click();
  await expect(properties.getByRole("alert").filter({ hasText: "Give the property a name" })).toBeVisible();
  await properties.getByLabel("Name for this property").fill("Hotel, OMR");
  await properties.getByLabel("Type of property").selectOption({ label: "Hotel or restaurant" });
  await properties.getByLabel("City").fill("Chennai");
  await properties.getByRole("button", { name: "Save property" }).click();
  const hotel = properties.getByRole("listitem").filter({ hasText: "Hotel, OMR" });
  await expect(hotel).toContainText("Hotel or restaurant");
  await expect(hotel).toContainText("Chennai");
  await expectNoA11yViolations(page, "client page (en)");

  await page.getByRole("link", { name: "Back to clients" }).click();
  await page.getByLabel("Search").fill("kumar hosp");
  await page.getByRole("button", { name: "Apply filters" }).click();
  const row = page.getByRole("row", { name: new RegExp(company) });
  await expect(row).toContainText("Company");
  await expect(row).toContainText("+919811100002");

  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("heading", { level: 1, name: "العملاء" })).toBeVisible();
  await expectNoA11yViolations(page, "clients list (ar)");
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
});

test("working hours are shown to a manager, who cannot change them", async ({ page }) => {
  await signIn(page, USERS.sales);
  await page.goto("/t/blacker/settings");
  await page.getByRole("link", { name: "Working hours" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Working hours" })).toBeVisible();
  await expect(page.getByLabel("Monday")).toBeChecked();
  await expect(page.getByLabel("Sunday")).not.toBeChecked();
  await expect(page.getByLabel("Day starts")).toHaveValue("09:30");
  await expect(page.getByLabel("Answer a new lead within (working minutes)")).toHaveValue("120");
  await expect(page.getByLabel("Holidays")).toHaveValue(/^01-01\n01-26\n/);
  await expect(page.getByLabel("Monday")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Save working hours" })).toHaveCount(0);
  await expectNoA11yViolations(page, "working hours (en)");
});

test("the manager edits the lead and renames a pipeline stage", async ({ page }) => {
  await signIn(page, USERS.sales);
  await page.goto(`/t/blacker/leads?q=${encodeURIComponent(NAME)}`);
  await page.getByRole("link", { name: NAME }).click();
  await page.getByRole("link", { name: "Edit" }).click();
  await expect(page.getByLabel("Budget from (INR)")).toHaveValue("1500000");
  await page.getByLabel("City").fill("");
  await page.getByRole("button", { name: "Save lead" }).click();
  await expect(page.getByRole("heading", { level: 1, name: NAME })).toBeVisible();
  await expect(page.getByText("3BHK · Anna Nagar", { exact: true })).toBeVisible();

  await page.goto("/t/blacker/settings");
  await page.getByRole("link", { name: "Pipeline settings" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Pipeline" })).toBeVisible();
  await expectNoA11yViolations(page, "pipeline settings (en)");
  await page.getByLabel("New stage name").fill("Measurement");
  await page.getByRole("button", { name: "Add stage" }).click();
  const stages = page.getByRole("table", { name: "Stages" });
  await expect(stages.getByRole("row").nth(8)).toContainText("Measurement"); // after Negotiation, before Won
  await page.getByRole("button", { name: "Move Measurement up" }).click();
  await expect(stages.getByRole("row").nth(7)).toContainText("Measurement");
  // Won holds this test's lead, so it cannot be removed; the empty stage can.
  await page.getByRole("button", { name: "Remove Won" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "at least one open, one won and one lost" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Remove Measurement" }).click();
  await expect(stages.getByText("Measurement")).toHaveCount(0);
});

test("the manager deletes the lead", async ({ page }) => {
  await signIn(page, USERS.sales);
  await page.goto(`/t/blacker/leads?q=${encodeURIComponent(NAME)}`);
  await page.getByRole("link", { name: NAME }).click();
  await page.getByText("Delete lead").click();
  await page.getByRole("button", { name: "Yes, delete it" }).click();
  await page.waitForURL(/\/t\/blacker\/leads$/);
  await page.goto(`/t/blacker/leads?q=${encodeURIComponent(NAME)}`);
  await expect(page.getByText("No leads match these filters.")).toBeVisible();
});

test("a designer has no Leads entry and is refused the page", async ({ page, context }) => {
  await context.clearCookies();
  await signIn(page, USERS.designer);
  await page.waitForURL(/\/t\/blacker$/);
  const nav = page.getByRole("navigation", { name: "Blacker Interiors" });
  await expect(nav.getByRole("link", { name: "Leads" })).toHaveCount(0);
  await page.goto("/t/blacker/leads");
  await expect(page.getByRole("heading", { name: "You do not have access" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Dashboard" })).toBeVisible(); // still inside the workspace shell
});
