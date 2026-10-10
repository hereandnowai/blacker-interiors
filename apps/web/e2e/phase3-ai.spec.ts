import { expect, test } from "@playwright/test";
import { expectNoA11yViolations, signIn, USERS } from "./helpers";

/**
 * AI in a workspace (Phase 3 S11). The owner sees whether AI is on and why not, chooses what the workspace
 * allows, and answers the notice about what the free services do with content. A designer answers the notice
 * too, but does not see what the workspace allows or what was used. No model is called here: the page is about
 * whether a question may be asked at all.
 */
test("the owner looks after AI in the workspace, and each person answers the notice", async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page, USERS.admin);
  await page.waitForURL(/\/t\/blacker$/);
  await page.goto("/t/blacker/settings");
  await page.getByRole("link", { name: "AI", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "AI", exact: true })).toBeVisible();

  // Whether it is on, in words, and what it never does.
  const state = page.getByRole("region", { name: "Is AI on?" });
  await expect(state.locator("[data-ai-state]")).toBeVisible();
  await expect(
    state.getByText(/AI never works out prices, quantities, tax or payment schedules/),
  ).toBeVisible();

  // What the workspace allows.
  const policy = page.getByRole("region", { name: "What this workspace allows" });
  await policy.getByRole("radio", { name: /^Groq only/ }).check();
  await policy.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
  await expect(policy.getByRole("radio", { name: /^Groq only/ })).toBeChecked();

  // The notice: accepted, then not accepted; the last answer counts.
  const notice = page.getByRole("region", { name: "Before you use AI" });
  await expect(notice.getByText(/Groq does not use what is sent to train its models/)).toBeVisible();
  await notice.getByRole("button", { name: "I accept" }).click();
  await expect(notice.getByText("You have accepted this notice.")).toBeVisible();
  await notice.getByRole("button", { name: "I do not accept" }).click();
  await expect(notice.getByText(/You have not accepted this notice/)).toBeVisible();
  await expectNoA11yViolations(page, "AI settings (en)");

  // Back to what it was, so that other tests find the workspace as the seed made it.
  await policy.getByRole("radio", { name: /^Groq and Google AI Studio/ }).check();
  await policy.getByRole("button", { name: "Save", exact: true }).click();
  await expect(policy.getByRole("radio", { name: /^Groq and Google AI Studio/ })).toBeChecked();
  await expect(
    page.getByRole("heading", { level: 2, name: /^What was used in the last 30 days/ }),
  ).toBeVisible();
});

test("a designer answers the notice but does not see the workspace's choice or what was used", async ({
  page,
}) => {
  await signIn(page, USERS.designer);
  await page.waitForURL(/\/t\/blacker$/);
  await page.goto("/t/blacker/settings/ai");
  await expect(page.getByRole("heading", { level: 1, name: "AI", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Before you use AI" })).toBeVisible();
  await expect(page.getByRole("region", { name: "What this workspace allows" })).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 2, name: /^What was used/ })).toHaveCount(0);
});
