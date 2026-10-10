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
