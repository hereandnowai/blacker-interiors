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
