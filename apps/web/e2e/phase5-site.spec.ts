import { expect, test } from "@playwright/test";
import { expectNoA11yViolations, signIn, USERS } from "./helpers";

const RUN = String(Date.now()).slice(-6);
/** A real picture, one pixel across: enough for the browser to read it and for the server to know it. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

/**
 * Work on site (Phase 5 S8). Whoever is on site writes the day's log, adds photos to it and marks who worked.
 * Writing the log again changes it; the next visit to the page shows what was saved.
 */
test("the owner writes a day's site log with a photo, and marks who worked", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const NAME = `On site ${RUN}-${String(testInfo.retry)}`;
  await signIn(page, USERS.admin);
  await page.waitForURL(/\/t\/blacker$/);
  await page.goto("/t/blacker/clients/new");
  await page.getByLabel("Name", { exact: true }).fill(`${NAME} client`);
  await page.getByLabel("Phone").fill(`93${RUN}6${String(testInfo.retry)}`);
  await page.getByRole("button", { name: "Save client" }).click();
  await page.getByRole("region", { name: "Projects" }).getByRole("link", { name: "Add a project" }).click();
  await page.getByLabel("Project name").fill(`${NAME} project`);
  await page.getByRole("button", { name: "Save project" }).click();
  await expect(page.getByRole("heading", { level: 1, name: `${NAME} project` })).toBeVisible();
  await page
    .getByRole("region", { name: "Site", exact: true })
    .getByRole("link", { name: "Open the site days" })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Site" })).toBeVisible();

  // Today's log. Photos wait until there is a log to add them to.
  const log = page.getByRole("region", { name: /^Site log of / });
  const photos = page.getByRole("region", { name: "Photos" });
  await expect(photos).toContainText("Write the day's log first");
  await log.getByLabel("What was done").fill("Wardrobe carcass fixed in bedroom 1");
  await log.getByLabel("Plan for the next day").fill("Shutters and handles");
  await log.getByRole("button", { name: "Save the log" }).click();
  await expect(log.getByText("The log is saved.")).toBeVisible();
  await expect(log.getByLabel("What was done")).toHaveValue("Wardrobe carcass fixed in bedroom 1");
  await expect(log).toContainText(/Last written by .+\./);

  await photos.getByLabel("Photos to add").setInputFiles({
    name: "Carcass.png",
    mimeType: "image/png",
    buffer: PNG,
  });
  await photos.getByRole("button", { name: "Add the photos" }).click();
  await expect(photos.getByText("The photos were added.")).toBeVisible();
  await expect(photos.getByRole("img", { name: "Photo: Carcass.png" })).toBeVisible();
  // The picture really comes back from the store.
  const shown = await photos.getByRole("img", { name: "Photo: Carcass.png" }).getAttribute("src");
  const fetched = await page.request.get(shown ?? "");
  expect(fetched.status()).toBe(200);
  expect(fetched.headers()["content-type"]).toBe("image/png");

  // Who worked: two present, one half a day; a row left unmarked is left out.
  const sheet = page.getByRole("region", { name: "Attendance" });
  await sheet.getByLabel("Row 1: name").fill("Murugan");
  await sheet.getByLabel("Row 1: trade").fill("Carpenter");
  await sheet.getByLabel("Row 1: attendance").selectOption({ label: "Present" });
  await sheet.getByLabel("Row 1: daily rate (INR)").fill("850");
  await sheet.getByLabel("Row 2: name").fill("Selvi");
  await sheet.getByLabel("Row 2: attendance").selectOption({ label: "Half a day" });
  await sheet.getByLabel("Row 3: name").fill("murugan");
  await sheet.getByLabel("Row 3: attendance").selectOption({ label: "Present" });
  await sheet.getByRole("button", { name: "Save the attendance" }).click();
  await expect(sheet.getByRole("alert")).toContainText("A worker is on the sheet twice.");
  await sheet.getByLabel("Row 3: name").fill("Ravi");
  await sheet.getByLabel("Row 4: name").fill("Kumar");
  await sheet.getByRole("button", { name: "Save the attendance" }).click();
  await expect(sheet.getByText("The attendance is saved.")).toBeVisible();
  await expect(sheet.getByText("2 present", { exact: true })).toBeVisible();
  await expect(sheet.getByText("1 half a day", { exact: true })).toBeVisible();
  await expect(sheet.getByLabel("Row 1: daily rate (INR)")).toHaveValue("850.00");
  await expect(sheet.getByLabel("Row 4: name")).toHaveValue("");
  await expectNoA11yViolations(page, "site day (en)");
  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("heading", { level: 1, name: "الموقع" })).toBeVisible();
  await expectNoA11yViolations(page, "site day (ar)");
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");

  // The photo is removed again; the log stays.
  await photos.getByRole("button", { name: "Remove the photo Carcass.png" }).click();
  await expect(photos.getByRole("img")).toHaveCount(0);
  await expect(log.getByLabel("What was done")).toHaveValue("Wardrobe carcass fixed in bedroom 1");
});

/**
 * Snags and issues (Phase 5 S8). A snag is raised with a photo, marked as fixed by whoever is on site, opened
 * again when the fix does not hold, and closed by whoever inspects. An issue is raised and closed.
 */
test("the owner raises a snag with a photo, fixes it, opens it again and closes it", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const NAME = `Snags ${RUN}-${String(testInfo.retry)}`;
  await signIn(page, USERS.admin);
  await page.waitForURL(/\/t\/blacker$/);
  await page.goto("/t/blacker/clients/new");
  await page.getByLabel("Name", { exact: true }).fill(`${NAME} client`);
  await page.getByLabel("Phone").fill(`92${RUN}7${String(testInfo.retry)}`);
  await page.getByRole("button", { name: "Save client" }).click();
  await page.getByRole("region", { name: "Projects" }).getByRole("link", { name: "Add a project" }).click();
  await page.getByLabel("Project name").fill(`${NAME} project`);
  await page.getByRole("button", { name: "Save project" }).click();
  await expect(page.getByRole("heading", { level: 1, name: `${NAME} project` })).toBeVisible();
  await page
    .getByRole("region", { name: "Site", exact: true })
    .getByRole("link", { name: "Open the site days" })
    .click();
  await page.getByRole("link", { name: "Snags and issues" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Snags and issues" })).toBeVisible();
  await expect(page.getByText("No snag has been raised.")).toBeVisible();

  const raising = page.getByRole("region", { name: "Raise a snag" });
  await raising.getByLabel("What is not right").fill("Wardrobe door scratched");
  await raising.getByLabel("Where").fill("Bedroom 1");
  await raising.getByLabel("How pressing").selectOption({ label: "High" });
  await raising.getByRole("button", { name: "Raise a snag" }).click();
  await page.waitForURL(/\/site\/items\/[0-9a-f-]{36}$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Snag 1: Wardrobe door scratched" }),
  ).toBeVisible();
  await expect(page.getByText("Open", { exact: true })).toBeVisible();

  const photos = page.getByRole("region", { name: "Photos" });
  await photos
    .getByLabel("Photos to add")
    .setInputFiles({ name: "Scratch.png", mimeType: "image/png", buffer: PNG });
  await photos.getByRole("button", { name: "Add the photos" }).click();
  await expect(photos.getByText("The photos were added.")).toBeVisible();
  await expect(photos.getByRole("img", { name: "Photo: Scratch.png" })).toBeVisible();

  // Fixed by whoever is on site; the inspection finds it is not right yet; fixed again; closed.
  const next = page.getByRole("region", { name: "What next" });
  const history = page.getByRole("region", { name: "History" });
  await next.getByLabel("What was done (optional)").fill("Door replaced");
  await next.getByRole("button", { name: "Mark as fixed" }).click();
  await expect(page.getByText("Fixed, to be checked", { exact: true })).toBeVisible();
  await expect(history).toContainText(/Marked as fixed by .+ Door replaced/);
  await next.getByText("Open it again", { exact: true }).click();
  await next.getByRole("button", { name: "Yes, open it again" }).click();
  // The reason is asked for.
  await expect(page.getByText("Fixed, to be checked", { exact: true })).toBeVisible();
  await next.getByLabel("Why it is opened again").fill("The new door is a shade off");
  await next.getByRole("button", { name: "Yes, open it again" }).click();
  await expect(page.getByText("Open", { exact: true })).toBeVisible();
  await expect(history).toContainText("Opened again: The new door is a shade off");
  await next.getByRole("button", { name: "Mark as fixed" }).click();
  await expect(page.getByText("Fixed, to be checked", { exact: true })).toBeVisible();
  await next.getByLabel("What was found (optional)").fill("Checked with the client");
  await next.getByRole("button", { name: "Close the snag" }).click();
  await expect(page.getByText("Closed", { exact: true })).toBeVisible();
  await expect(history).toContainText(/Closed by .+ Checked with the client/);
  await expect(next.getByRole("button", { name: "Mark as fixed" })).toHaveCount(0);
  await expect(photos.getByLabel("Photos to add")).toHaveCount(0);
  await expectNoA11yViolations(page, "snag that was closed (en)");
  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("heading", { level: 2, name: "الصور" })).toBeVisible();
  await expectNoA11yViolations(page, "snag that was closed (ar)");
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");

  // The list: one snag, closed, with its photo; and an issue, raised and closed.
  await page.getByRole("link", { name: "Back to snags and issues" }).click();
  const listed = page.getByRole("table", { name: "Snags" }).getByRole("row").filter({ hasText: "Snag 1" });
  await expect(listed).toContainText("Wardrobe door scratched");
  await expect(listed).toContainText("Closed");
  await expect(listed).toContainText("1 photo");
  await expect(page.getByText("1 closed", { exact: true })).toBeVisible();
  await expectNoA11yViolations(page, "snags (en)");
  await page.getByRole("link", { name: "Issues (0 open)" }).click();
  await expect(page.getByText("No issue has been raised.")).toBeVisible();
  const issue = page.getByRole("region", { name: "Raise an issue" });
  await issue.getByLabel("What stands in the way").fill("Client has not chosen the tile");
  await issue.getByRole("button", { name: "Raise an issue" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Issue 1: Client has not chosen the tile" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Mark as fixed" })).toHaveCount(0);
  await page.getByRole("button", { name: "Close the issue" }).click();
  await expect(page.getByText("Closed", { exact: true })).toBeVisible();
});

/**
 * Inspections (Phase 5 S8; P5-Q18). The manager keeps a checklist; an inspection is started from it and its
 * points are ticked off; a point that fails becomes a snag; the inspection is done once every point was looked at.
 */
test("the owner keeps a checklist, inspects by it, and a failed point becomes a snag", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const NAME = `Inspected ${RUN}-${String(testInfo.retry)}`;
  const CHECKLIST = `Kitchen check ${RUN}-${String(testInfo.retry)}`;
  await signIn(page, USERS.admin);
  await page.waitForURL(/\/t\/blacker$/);
  await page.goto("/t/blacker/clients/new");
  await page.getByLabel("Name", { exact: true }).fill(`${NAME} client`);
  await page.getByLabel("Phone").fill(`91${RUN}8${String(testInfo.retry)}`);
  await page.getByRole("button", { name: "Save client" }).click();
  await page.getByRole("region", { name: "Projects" }).getByRole("link", { name: "Add a project" }).click();
  await page.getByLabel("Project name").fill(`${NAME} project`);
  await page.getByRole("button", { name: "Save project" }).click();
  await expect(page.getByRole("heading", { level: 1, name: `${NAME} project` })).toBeVisible();
  await page
    .getByRole("region", { name: "Site", exact: true })
    .getByRole("link", { name: "Open the site days" })
    .click();
  await page.getByRole("link", { name: "Inspections", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Inspections" })).toBeVisible();
  await expect(page.getByText("No inspection has been started.")).toBeVisible();

  // A checklist of the firm's own, two points.
  const checklists = page.getByRole("region", { name: "Checklists" });
  // The form for a new checklist: checklists made before each have a form of their own with the same labels.
  const adding = checklists
    .locator("details")
    .filter({ has: page.getByText("Add a checklist", { exact: true }) });
  await adding.getByText("Add a checklist", { exact: true }).click();
  await adding.getByLabel("Name of the checklist").fill(CHECKLIST);
  await adding.getByLabel("Points, one to a line").fill("Shutters line up\nHob is level");
  await adding.getByRole("button", { name: "Save the checklist" }).click();
  await expect(checklists.getByText("The checklist is saved.")).toBeVisible();

  const starting = page.getByRole("region", { name: "Start an inspection" });
  await starting.getByLabel("Checklist").selectOption({ label: `${CHECKLIST} (2 points)` });
  await starting.getByRole("button", { name: "Start the inspection" }).click();
  await page.waitForURL(/\/site\/inspections\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1, name: CHECKLIST })).toBeVisible();
  await expect(page.getByText("0 passed, 0 failed, 0 not applicable, 2 still to look at")).toBeVisible();

  // It cannot be done before every point was looked at.
  const next = page.getByRole("region", { name: "What next" });
  await next.getByRole("button", { name: "The inspection is done" }).click();
  await expect(next.getByRole("alert")).toContainText("Some points have not been looked at yet.");
  const points = page.getByRole("region", { name: "The points" });
  await points.getByRole("group", { name: "1. Shutters line up" }).getByLabel("Passes").check();
  const hob = points.getByRole("group", { name: "2. Hob is level" });
  await hob.getByLabel("Fails").check();
  await hob.getByLabel("Note on point 2").fill("Tilts to the left");
  await points.getByRole("button", { name: "Save what was found" }).click();
  await expect(points.getByText("What was found is saved.")).toBeVisible();
  await expect(page.getByText("1 passed, 1 failed, 0 not applicable, 0 still to look at")).toBeVisible();

  // The point that failed becomes a snag on the project's list.
  const failed = page.getByRole("region", { name: "Points that failed" });
  await failed.getByRole("button", { name: "Raise a snag for: Hob is level" }).click();
  await expect(failed.getByRole("link", { name: "Snag 1" })).toBeVisible();
  await expect(failed.getByRole("button", { name: /^Raise a snag/ })).toHaveCount(0);
  await expectNoA11yViolations(page, "inspection being filled in (en)");
  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("heading", { level: 2, name: "البنود", exact: true })).toBeVisible();
  await expectNoA11yViolations(page, "inspection being filled in (ar)");
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");

  await next.getByRole("button", { name: "The inspection is done" }).click();
  await expect(page.getByText("Done", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save what was found" })).toHaveCount(0);
  await failed.getByRole("link", { name: "Snag 1" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Snag 1: Hob is level" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Details" })).toContainText("Tilts to the left");
});

/** Visits (Phase 5 S8; P5-Q15). Staff enter a visit, and afterwards what came of it. */
test("the owner enters a client's visit and records what came of it", async ({ page }, testInfo) => {
  const NAME = `Visited ${RUN}-${String(testInfo.retry)}`;
  await signIn(page, USERS.admin);
  await page.waitForURL(/\/t\/blacker$/);
  await page.goto("/t/blacker/clients/new");
  await page.getByLabel("Name", { exact: true }).fill(`${NAME} client`);
  await page.getByLabel("Phone").fill(`90${RUN}9${String(testInfo.retry)}`);
  await page.getByRole("button", { name: "Save client" }).click();
  await page.getByRole("region", { name: "Projects" }).getByRole("link", { name: "Add a project" }).click();
  await page.getByLabel("Project name").fill(`${NAME} project`);
  await page.getByRole("button", { name: "Save project" }).click();
  await expect(page.getByRole("heading", { level: 1, name: `${NAME} project` })).toBeVisible();
  await page
    .getByRole("region", { name: "Site", exact: true })
    .getByRole("link", { name: "Open the site days" })
    .click();
  await page.getByRole("link", { name: "Visits", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Visits" })).toBeVisible();
  await expect(page.getByText("No visit has been entered.")).toBeVisible();

  const adding = page.getByRole("region", { name: "Enter a visit" });
  await adding.getByLabel("Day").fill("2026-11-05");
  await adding.getByLabel("Time (if known)").fill("16:30");
  await adding.getByLabel("Who comes").fill("Mrs. Sangeetha and her architect");
  await adding.getByLabel("What for").fill("To see the kitchen before the countertop");
  await adding.getByRole("button", { name: "Save the visit" }).click();
  const visit = page.getByRole("region", { name: /5 November 2026/ });
  await expect(visit.getByText("Planned", { exact: true })).toBeVisible();
  await expect(visit).toContainText("16:30");
  await expect(visit).toContainText("Mrs. Sangeetha and her architect");
  await visit.getByText("The visit took place", { exact: true }).click();
  await visit.getByLabel("What came of it").fill("Happy with the kitchen; asked for a taller loft");
  await visit.getByRole("button", { name: "Record it" }).click();
  await expect(visit.getByText("Took place", { exact: true })).toBeVisible();
  await expect(visit).toContainText("What came of it: Happy with the kitchen; asked for a taller loft");
  await expect(visit.getByText("Call the visit off", { exact: true })).toHaveCount(0);
  await expectNoA11yViolations(page, "visits (en)");
});

/**
 * The phone on site, without a signal (Phase 5 S9; exit criterion 4). What is entered while there is no signal
 * is kept on the phone, the page opens again without one, and when the signal is back everything arrives once.
 */
test("the owner works on site without a signal, and it all arrives when the signal is back", async ({
  page,
  context,
}, testInfo) => {
  test.setTimeout(180_000);
  const NAME = `No signal ${RUN}-${String(testInfo.retry)}`;
  const CHECKLIST = `Phone check ${RUN}-${String(testInfo.retry)}`;
  await signIn(page, USERS.admin);
  await page.waitForURL(/\/t\/blacker$/);
  await page.goto("/t/blacker/clients/new");
  await page.getByLabel("Name", { exact: true }).fill(`${NAME} client`);
  await page.getByLabel("Phone").fill(`89${RUN}1${String(testInfo.retry)}`);
  await page.getByRole("button", { name: "Save client" }).click();
  await page.getByRole("region", { name: "Projects" }).getByRole("link", { name: "Add a project" }).click();
  await page.getByLabel("Project name").fill(`${NAME} project`);
  await page.getByRole("button", { name: "Save project" }).click();
  await expect(page.getByRole("heading", { level: 1, name: `${NAME} project` })).toBeVisible();
  const projectPage = page.url();

  // A schedule that began weeks ago, so that its first task is due whatever day this runs on.
  await page
    .getByRole("region", { name: "Schedule" })
    .getByRole("link", { name: "Open the schedule" })
    .click();
  const template = page.getByRole("region", { name: "Start from a template" });
  await template.getByLabel("First day").fill("2026-09-07");
  await template.getByRole("button", { name: "Start the schedule" }).click();
  await expect(
    page.getByRole("table", { name: "The schedule: every task with its dates" }).getByRole("row"),
  ).toHaveCount(10);

  await page.goto(projectPage);
  await page
    .getByRole("region", { name: "Site", exact: true })
    .getByRole("link", { name: "Open the site days" })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Site" })).toBeVisible();
  const sitePage = page.url();

  // An inspection is started at the office, with a signal; its points are looked at on site.
  await page.getByRole("link", { name: "Inspections", exact: true }).click();
  const checklists = page.getByRole("region", { name: "Checklists" });
  // The form for a new checklist: checklists made before each have a form of their own with the same labels.
  const adding = checklists
    .locator("details")
    .filter({ has: page.getByText("Add a checklist", { exact: true }) });
  await adding.getByText("Add a checklist", { exact: true }).click();
  await adding.getByLabel("Name of the checklist").fill(CHECKLIST);
  await adding.getByLabel("Points, one to a line").fill("Shutters line up\nHob is level");
  await adding.getByRole("button", { name: "Save the checklist" }).click();
  await expect(checklists.getByText("The checklist is saved.")).toBeVisible();
  const starting = page.getByRole("region", { name: "Start an inspection" });
  await starting.getByLabel("Checklist").selectOption({ label: `${CHECKLIST} (2 points)` });
  await starting.getByRole("button", { name: "Start the inspection" }).click();
  await page.waitForURL(/\/site\/inspections\/[0-9a-f-]{36}$/);
  const inspectionPage = page.url();

  // The page for the phone, opened once with a signal: the phone keeps it.
  await page.goto(sitePage);
  await page.getByRole("link", { name: "Use on the phone" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "On site today" })).toBeVisible();
  await expect(page.getByText("Signal", { exact: true })).toBeVisible();
  await expect(page.getByText("Everything is sent.")).toBeVisible();
  // The project asked for is the one shown: its inspection is there to be filled in.
  await expect(page.getByRole("region", { name: new RegExp(`^Inspection: ${CHECKLIST}`) })).toBeVisible();
  await expect
    .poll(
      () =>
        page.evaluate(async () =>
          Boolean(await (await caches.open("designos-site-v1")).match(location.pathname)),
        ),
      { timeout: 30_000 },
    )
    .toBe(true);
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);

  await context.setOffline(true);
  await expect(page.getByText("No signal", { exact: true })).toBeVisible();

  const log = page.getByRole("region", { name: /^Today's log/ });
  const photos = page.getByRole("region", { name: /^Photos/ });
  await expect(photos).toContainText("Write the day's log first");
  await log.getByLabel("What was done").fill("Loft shutters hung");
  await log.getByLabel("Plan for the next day").fill("Handles");
  await log.getByRole("button", { name: "Save the log" }).click();
  await expect(page.getByText("1 entry waits to be sent")).toBeVisible();
  await expect(log.getByText("Waiting to be sent")).toBeVisible();
  // Written again before it was sent: the later one takes the place of the first.
  await log.getByLabel("What was done").fill("Loft shutters hung and aligned");
  await log.getByRole("button", { name: "Save the log" }).click();
  await expect(log.getByLabel("What was done")).toHaveValue("Loft shutters hung and aligned");
  await expect(page.getByText("1 entry waits to be sent")).toBeVisible();

  await photos
    .getByLabel("Photos to add")
    .setInputFiles({ name: "Loft.png", mimeType: "image/png", buffer: PNG });
  await expect(photos.getByText("1 photo today.")).toBeVisible();
  await expect(page.getByText("2 entries wait to be sent")).toBeVisible();

  const sheet = page.getByRole("region", { name: /^Attendance/ });
  await sheet.getByLabel("Row 1: name").fill("Murugan");
  await sheet.getByLabel("Row 1: trade").fill("Carpenter");
  await sheet.getByLabel("Row 1: attendance").selectOption({ label: "Present" });
  await sheet.getByRole("button", { name: "Save the attendance" }).click();
  await expect(page.getByText("3 entries wait to be sent")).toBeVisible();

  const snags = page.getByRole("region", { name: /^Snags/ });
  await snags.getByLabel("What is not right").fill("Skirting gap");
  await snags.getByLabel("Where").fill("Hall");
  await snags.getByRole("button", { name: "Raise a snag" }).click();
  await expect(snags.getByText("New snag: Skirting gap")).toBeVisible();
  await expect(page.getByText("4 entries wait to be sent")).toBeVisible();

  const inspection = page.getByRole("region", { name: new RegExp(`^Inspection: ${CHECKLIST}`) });
  await inspection.getByRole("group", { name: "1. Shutters line up" }).getByLabel("Passes").check();
  const hob = inspection.getByRole("group", { name: "2. Hob is level" });
  await hob.getByLabel("Fails").check();
  await hob.getByLabel("Note on point 2").fill("Tilts to the left");
  await inspection.getByRole("button", { name: "Save what was found" }).click();
  await expect(page.getByText("5 entries wait to be sent")).toBeVisible();

  const tasks = page.getByRole("region", { name: /^Tasks now and next/ });
  await tasks.getByRole("button", { name: "Site measurement: started today" }).click();
  await expect(tasks.getByRole("button", { name: "Site measurement: finished today" })).toBeVisible();
  await expect(page.getByText("6 entries wait to be sent")).toBeVisible();
  await expect(page.getByRole("button", { name: "Send now" })).toBeDisabled();

  // The phone is put away and taken out again, still without a signal: the page opens, with what it kept.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "On site today" })).toBeVisible();
  await expect(page.getByText("6 entries wait to be sent")).toBeVisible();
  await expect(log.getByLabel("What was done")).toHaveValue("Loft shutters hung and aligned");
  await expect(sheet.getByLabel("Row 1: name")).toHaveValue("Murugan");
  await expect(snags.getByText("New snag: Skirting gap")).toBeVisible();
  await expect(hob.getByLabel("Fails")).toBeChecked();

  // The signal is back: everything goes, in the order it was entered.
  await context.setOffline(false);
  await expect(page.getByText("Everything is sent.")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("Signal", { exact: true })).toBeVisible();
  await expect(snags.getByText("Snag 1: Skirting gap")).toBeVisible();
  await expect(snags.getByText("New snag: Skirting gap")).toHaveCount(0);
  await expect(photos.getByText("1 photo today.")).toBeVisible();
  await expect(page.getByText("Waiting to be sent")).toHaveCount(0);
  // What the server now says of the task: it has started, and can be finished.
  await expect(tasks.getByRole("button", { name: "Site measurement: finished today" })).toBeVisible();
  await expect(tasks.getByRole("button", { name: "Site measurement: started today" })).toHaveCount(0);
  await expectNoA11yViolations(page, "site on the phone (en)");
  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("heading", { level: 1, name: "اليوم في الموقع" })).toBeVisible();
  await expect(page.getByText("أُرسل كل شيء.")).toBeVisible();
  await expectNoA11yViolations(page, "site on the phone (ar)");
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");

  // And it is all on the project's own pages, once.
  await page.getByRole("link", { name: "Open the project's full site pages" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Site" })).toBeVisible();
  await expect(page.getByRole("region", { name: /^Site log of / }).getByLabel("What was done")).toHaveValue(
    "Loft shutters hung and aligned",
  );
  await expect(page.getByRole("region", { name: "Photos" }).getByRole("img")).toHaveCount(1);
  await expect(
    page.getByRole("region", { name: "Photos" }).getByRole("img", { name: "Photo: Loft.png" }),
  ).toBeVisible();
  const saved = page.getByRole("region", { name: "Attendance" });
  await expect(saved.getByLabel("Row 1: name")).toHaveValue("Murugan");
  await expect(saved.getByText("1 present", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Snags and issues" }).click();
  await expect(page.getByRole("link", { name: /Skirting gap/ })).toHaveCount(1);
  await page.goto(inspectionPage);
  await expect(page.getByText("1 passed, 1 failed, 0 not applicable, 0 still to look at")).toBeVisible();
});
