import { expect, test } from "@playwright/test";
import { expectNoA11yViolations, signIn, USERS } from "./helpers";

const RUN = String(Date.now()).slice(-6);
const LEAD = `Ntf Lead ${RUN}`;

/**
 * Reminders reach people (Phase 1 S9): the worker's sweep, which runs every minute, turns a follow-up that is due into
 * a notification for the person who has to do it. The bell counts what is not read; opening one marks it as read.
 */
test("a due follow-up arrives as a notification, which opens the lead and can be marked as read", async ({
  page,
}) => {
  test.setTimeout(240_000); // waits for the worker's next sweep
  await signIn(page, USERS.sales);
  await page.goto("/t/blacker/leads/new");
  await page.getByLabel("Name", { exact: true }).fill(LEAD);
  await page.getByLabel("Phone").fill(`9842${RUN}`);
  await page.getByLabel("Source").selectOption({ label: "Referral" });
  await page.getByRole("button", { name: "Save lead" }).click();
  await expect(page.getByRole("heading", { level: 1, name: LEAD })).toBeVisible();

  // Two follow-ups, both an hour ago on the workspace's clock (India, UTC+5:30), so both are due at once.
  const activity = page.getByRole("region", { name: "Activity", exact: true });
  const todo = activity.getByRole("region", { name: "To do" });
  const anHourAgo = new Date(Date.now() + 4.5 * 3_600_000).toISOString().slice(0, 16);
  for (const [type, summary] of [
    ["Site visit", "Check the wiring"],
    ["Call", "Confirm the budget"],
  ] as const) {
    await activity.getByLabel("Type").selectOption({ label: type });
    await activity.getByLabel("Follow-up to do").check();
    await activity.getByLabel("Date and time").fill(anHourAgo);
    await activity.getByLabel("Summary").fill(summary);
    await activity.getByRole("button", { name: "Save", exact: true }).click();
    await expect(todo.getByText(summary)).toBeVisible();
  }

  const visit = page.getByRole("listitem").filter({ hasText: `Site visit: ${LEAD}` });
  const call = page.getByRole("listitem").filter({ hasText: `Call: ${LEAD}` });
  await expect(async () => {
    await page.goto("/t/blacker/notifications?show=unread");
    await expect(visit).toBeVisible({ timeout: 3_000 });
    await expect(call).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 150_000, intervals: [5_000] });
  await expect(visit).toContainText("Follow-up due");
  await expect(visit).toContainText("New");
  await expect(visit).toContainText(/Due .+ · Received /);
  const bell = page.getByRole("banner").getByRole("link", { name: /^Notifications/ });
  await expect(bell).toHaveAccessibleName(/^Notifications, \d+ not read$/);
  await expectNoA11yViolations(page, "notifications (en)");
  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("heading", { level: 1, name: "الإشعارات" })).toBeVisible();
  await expectNoA11yViolations(page, "notifications (ar)");
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");

  // Opening one goes to the lead and marks it as read; the other is still new.
  await visit.getByRole("button", { name: `Open: Site visit: ${LEAD}` }).click();
  await expect(page.getByRole("heading", { level: 1, name: LEAD })).toBeVisible();
  await page
    .getByRole("banner")
    .getByRole("link", { name: /^Notifications/ })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Notifications" })).toBeVisible();
  await expect(visit).toBeVisible();
  await expect(visit).not.toContainText("New");
  await expect(call).toContainText("New");
  await page.getByRole("navigation", { name: "Show" }).getByRole("link", { name: "Not read" }).click();
  await expect(call).toBeVisible();
  await expect(visit).toHaveCount(0);

  await page.getByRole("button", { name: "Mark all as read" }).click();
  await expect(page.getByText("Nothing new. You have read everything.")).toBeVisible();
  await expect(bell).toHaveAccessibleName("Notifications");
  await expect(page.getByRole("button", { name: "Mark all as read" })).toHaveCount(0);

  // How you are told: what also comes by e-mail or as a push is each person's own choice, kind by kind.
  const how = page.getByRole("region", { name: "How you are told" });
  const byEmail = how.getByRole("group", { name: "E-mail" });
  const byPush = how.getByRole("group", { name: "Push" });
  // A sales manager is told about follow-ups, leads, quotes (waiting for approval, and decided), invoices that
  // are due, payments that are to be invoiced when goods are dispatched or a milestone is reached, and a
  // client's answer to a design; not about allowances.
  await expect(byEmail.getByRole("checkbox")).toHaveCount(9);
  await expect(byPush.getByRole("checkbox")).toHaveCount(9);
  await expect(byEmail.getByLabel("A lead was given to you")).toBeChecked();
  await byEmail.getByLabel("A lead was given to you").uncheck();
  await byPush.getByLabel("Follow-up due").uncheck();
  await how.getByRole("button", { name: "Save" }).click();
  await expect(how.getByText("Saved.")).toBeVisible();
  await expect(byEmail.getByLabel("A lead was given to you")).not.toBeChecked();
  await expect(byEmail.getByLabel("Follow-up due")).toBeChecked();
  await expect(byPush.getByLabel("Follow-up due")).not.toBeChecked();
  await expect(byPush.getByLabel("A lead was given to you")).toBeChecked();
  await expect(how.getByRole("heading", { name: "On this device" })).toBeVisible();
  await expect(how.getByText("Browsers switched on: 0")).toBeVisible();
  await expectNoA11yViolations(page, "notification preferences (en)");
  await byEmail.getByLabel("A lead was given to you").check();
  await byPush.getByLabel("Follow-up due").check();
  await how.getByRole("button", { name: "Save" }).click();
  await expect(byEmail.getByLabel("A lead was given to you")).toBeChecked();
  await expect(byPush.getByLabel("Follow-up due")).toBeChecked();

  // The script that shows push notifications is served from the site's root, as a script.
  const worker = await page.request.get("/sw.js");
  expect(worker.status()).toBe(200);
  expect(worker.headers()["content-type"]).toContain("text/javascript");
  expect(await worker.text()).toContain("showNotification");
});

test("a designer has an inbox too, and it holds nothing of the manager's", async ({ page }) => {
  await signIn(page, USERS.designer);
  await page.goto("/t/blacker/notifications");
  await expect(page.getByRole("heading", { level: 1, name: "Notifications" })).toBeVisible();
  await expect(page.getByText(LEAD)).toHaveCount(0);
  // A designer is only asked about the news a designer can get.
  const how = page.getByRole("region", { name: "How you are told" });
  await expect(how.getByRole("group", { name: "E-mail" }).getByRole("checkbox")).toHaveCount(1);
  await expect(how.getByRole("group", { name: "E-mail" }).getByLabel("Follow-up due")).toBeChecked();
  await expect(how.getByRole("group", { name: "Push" }).getByRole("checkbox")).toHaveCount(1);
});
