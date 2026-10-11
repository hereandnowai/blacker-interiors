import { expect, test } from "@playwright/test";
import { expectNoA11yViolations, signIn, USERS } from "./helpers";

const RUN = String(Date.now()).slice(-6);

/**
 * "Send your plan, get a first proposal" (Phase 3 S14). The owner types the firm's rates and switches the public
 * page on; a visitor, without signing in, gives their rooms, picks a look and a budget, says who they are, sees a
 * price range and downloads the "Indicative" deck; the firm finds them as a lead. In this stack no AI worker
 * runs, so the visitor types the rooms: the page must work exactly so with AI off. (Reading a plan with AI is
 * covered by the API and worker tests and by the rehearsals in the plan's progress log.)
 */
test("the owner switches the plan page on, a visitor gets an indicative proposal, and the firm gets a lead", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(240_000);
  const NAME = `Plan visitor ${RUN}-${String(testInfo.retry)}`;
  await signIn(page, USERS.admin);
  await page.waitForURL(/\/t\/blacker$/);
  await page.goto("/t/blacker/settings");
  await page.getByRole("link", { name: "Plan page", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Public plan page" })).toBeVisible();

  // It cannot be switched on without rates: the firm's own figures come first.
  await page.getByRole("checkbox", { name: "The public plan page is switched on" }).check();
  for (const tier of ["Essential", "Standard", "Premium"])
    await page.getByRole("textbox", { name: `Bedroom, ${tier}`, exact: true }).fill("");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByText("Every budget needs at least one rate before the page can be switched on."),
  ).toBeVisible();
  for (const [tier, rate] of [
    ["Essential", "1200"],
    ["Standard", "1500"],
    ["Premium", "2100"],
  ] as const)
    await page.getByRole("textbox", { name: `Bedroom, ${tier}`, exact: true }).fill(rate);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
  await expect(page.getByText("Its address, to put on your website or send to people:")).toBeVisible();
  await expectNoA11yViolations(page, "plan page settings (en)");

  // A visitor, in a browser that has never signed in.
  const visitorContext = await browser.newContext();
  const visitor = await visitorContext.newPage();
  const response = await visitor.goto("/start/blacker");
  expect(response?.status()).toBe(200);
  await expect(
    visitor.getByRole("heading", { level: 1, name: /^Send Blacker Interiors your plan/ }),
  ).toBeVisible();
  await expectNoA11yViolations(visitor, "public plan page: the notice (en)");
  await visitor.getByRole("button", { name: /^(Start|I will type my rooms)$/ }).click();
  await expect(visitor.getByRole("heading", { level: 2, name: "Your rooms" })).toBeVisible({
    timeout: 60_000,
  });

  // What cannot be read is named by room; then the rooms are taken.
  const one = visitor.getByRole("group", { name: "Room 1", exact: true });
  await one.getByLabel("Name").fill("Bed room");
  await one.getByLabel("Width").fill("ten");
  await one.getByLabel("Length").fill(`12'0"`);
  await visitor.getByRole("button", { name: "These are my rooms" }).click();
  await expect(
    visitor.getByRole("alert").filter({ hasText: "Room 1, width: is not a length" }),
  ).toBeVisible();
  await one.getByLabel("Width").fill(`10'0"`);
  await visitor.getByRole("button", { name: "Add a room" }).click();
  const two = visitor.getByRole("group", { name: "Room 2", exact: true });
  await two.getByLabel("Name").fill("Balcony");
  await two.getByLabel("Kind of room").selectOption({ label: "Balcony" });
  await two.getByLabel("Width").fill("10");
  await two.getByLabel("Length").fill("4");
  await expectNoA11yViolations(visitor, "public plan page: the rooms (en)");
  await visitor.getByRole("button", { name: "These are my rooms" }).click();
  await expect(visitor.getByRole("heading", { level: 2, name: "Your choices" })).toBeVisible();

  await visitor.getByRole("radio", { name: "Indian contemporary" }).check();
  await visitor.getByRole("radio", { name: "Standard" }).check();
  await visitor.getByLabel("Your name").fill(NAME);
  await visitor.getByLabel("Phone", { exact: true }).fill(`98${RUN}0${String(testInfo.retry)}1`);
  await visitor.getByRole("button", { name: "Get my proposal" }).click();
  await expect(visitor.getByRole("heading", { level: 2, name: "Your indicative proposal" })).toBeVisible();
  // The bedroom: 120 sq.ft at 1,500 is 1,80,000, shown from 10% below to 15% above. The balcony has no rate.
  await expect(
    visitor.getByText("For the rooms you gave us, it may come to ₹1,62,000 to ₹2,07,000."),
  ).toBeVisible();
  await expect(visitor.getByText(/This is a range, not a quote/)).toBeVisible();
  const link = visitor.getByRole("link", { name: "Download your proposal (PDF)" });
  await expect(link).toBeVisible({ timeout: 90_000 });
  const [download] = await Promise.all([visitor.waitForEvent("download"), link.click()]);
  expect(download.suggestedFilename()).toBe("indicative-proposal.pdf");
  await visitorContext.close();

  // The firm finds the visitor as a lead; then the page is switched off again, and is gone for visitors.
  await page.goto("/t/blacker/leads");
  await page.getByRole("link", { name: NAME }).click();
  await expect(page.getByRole("heading", { level: 1, name: NAME })).toBeVisible();
  // Whoever calls back sees what the visitor gave and the range they were shown, exactly as it was kept.
  const sent = page.getByRole("region", { name: "From the plan page" });
  await expect(sent.getByText("Typed by them")).toBeVisible();
  await expect(sent.getByRole("row", { name: /Bed room/ })).toContainText("₹1,62,000 to ₹2,07,000");
  await expect(sent.getByText("In all they were shown ₹1,62,000 to ₹2,07,000.")).toBeVisible();
  await expect(sent.getByRole("link", { name: "Download their proposal (PDF)" })).toBeVisible();
  await page.goto("/t/blacker/settings/plan-page");
  await page.getByRole("checkbox", { name: "The public plan page is switched on" }).uncheck();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("The page is switched off: nobody outside can open it.")).toBeVisible();
  const gone = await browser.newContext();
  expect((await (await gone.newPage()).goto("/start/blacker"))?.status()).toBe(404);
  await gone.close();
});
