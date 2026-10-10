import { expect, test } from "@playwright/test";
import { expectNoA11yViolations, signIn, USERS } from "./helpers";

test.describe.configure({ mode: "serial" });

const RUN = String(Date.now()).slice(-6);
const LEAD = `Wa Lead ${RUN}`;
const TEMPLATE = `Festival greeting ${RUN}`;

/**
 * WhatsApp click-to-chat (Phase 1 S9): the team's message templates, and "Open WhatsApp" on a lead, which notes the
 * chat on the timeline before handing over. WhatsApp itself is replaced by a blank page: nothing leaves the test.
 */
test("the manager rewords a built-in template and adds one of the workspace's own", async ({ page }) => {
  await signIn(page, USERS.sales);
  await page.goto("/t/blacker/settings");
  await page.getByRole("link", { name: "Message templates" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Message templates" })).toBeVisible();
  await expect(page.getByText("you can write {name} for the person")).toBeVisible();
  for (const name of ["First hello", "Site visit", "Follow-up"])
    await expect(page.getByRole("heading", { level: 2, name, exact: true })).toBeVisible();
  await expect(page.getByText("Thank you for your enquiry.")).toBeVisible();
  await expectNoA11yViolations(page, "message templates (en)");

  // A word in braces that is not one of the three is refused: it would be sent as it is.
  const add = page.getByRole("region", { name: "A template of your own" });
  await add.getByLabel("Name").fill(TEMPLATE);
  await add.getByLabel("Message in English").fill("Your total is {price}");
  await add.getByRole("button", { name: "Add the template" }).click();
  await expect(page.getByText("Only the three words shown above can be used in braces.")).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: TEMPLATE })).toHaveCount(0);

  await add.getByLabel("Name").fill(TEMPLATE);
  await add.getByLabel("Message in English").fill("Happy Pongal, {name}! Warm wishes from {workspace}.");
  await add.getByLabel("Message in தமிழ்").fill("இனிய பொங்கல் வாழ்த்துக்கள், {name}!");
  await add.getByRole("button", { name: "Add the template" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  const own = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: TEMPLATE }) });
  await expect(own).toContainText("Happy Pongal, {name}! Warm wishes from {workspace}.");
  await expect(own.getByText("Built in")).toHaveCount(0);

  // The built-in follow-up gets the workspace's own English wording; its Tamil stays built in.
  const followUp = page
    .getByRole("listitem")
    .filter({ has: page.getByRole("heading", { level: 2, name: "Follow-up", exact: true }) });
  await followUp.getByLabel("Change the template Follow-up").click();
  await followUp.getByLabel("Message in English").fill("Hi {name}, {me} here. Any questions so far?");
  await followUp.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await expect(followUp).toContainText("Hi {name}, {me} here. Any questions so far?");
  await expect(followUp.getByText("Built in")).toBeVisible();

  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("heading", { level: 1, name: "قوالب الرسائل" })).toBeVisible();
  await expectNoA11yViolations(page, "message templates (ar)");
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
});

test("the manager opens WhatsApp from a lead with a template, and the chat is on the timeline", async ({
  page,
  context,
}) => {
  await context.route("https://wa.me/**", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "<title>WhatsApp stand-in</title>" }),
  );
  await signIn(page, USERS.sales);
  await page.goto("/t/blacker/leads/new");
  await page.getByLabel("Name", { exact: true }).fill(LEAD);
  await page.getByLabel("Phone").fill(`98430 ${RUN.slice(0, 5)}`);
  await page.getByLabel("Source").selectOption({ label: "Referral" });
  await page.getByRole("button", { name: "Save lead" }).click();
  await expect(page.getByRole("heading", { level: 1, name: LEAD })).toBeVisible();

  const card = page.getByRole("region", { name: "WhatsApp" });
  const message = card.getByLabel("Message");
  // The first template, in the workspace's language, with the names filled in.
  await expect(message).toHaveValue(
    new RegExp(`^Hello ${LEAD}, this is .+ from Blacker Interiors\\. Thank you for your enquiry\\.`),
  );
  await card.getByLabel("Language").selectOption({ label: "தமிழ்" });
  await expect(message).toHaveValue(new RegExp(`^வணக்கம் ${LEAD}, நான் Blacker Interiors`));
  await card.getByLabel("Template").selectOption({ label: "Follow-up" });
  await expect(message).toHaveValue(/பின்தொடர்|தொடர்பு கொள்கிறேன்/); // still Tamil: the built-in wording
  await card.getByLabel("Language").selectOption({ label: "English" });
  await expect(message).toHaveValue(new RegExp(`^Hi ${LEAD}, .+ here\\. Any questions so far\\?$`));
  await card.getByLabel("Template").selectOption({ label: TEMPLATE });
  await expect(message).toHaveValue(`Happy Pongal, ${LEAD}! Warm wishes from Blacker Interiors.`);
  await expectNoA11yViolations(page, "lead page with the WhatsApp card (en)");

  // The words can be changed before sending. A new tab logs the chat, then moves on to WhatsApp.
  await message.fill(`Happy Pongal, ${LEAD}! See you on Saturday at 11.`);
  const popupPromise = page.waitForEvent("popup");
  await card.getByRole("button", { name: "Open WhatsApp" }).click();
  const popup = await popupPromise;
  await popup.waitForURL(/^https:\/\/wa\.me\/9198430\d{5}\?text=/);
  expect(new URL(popup.url()).searchParams.get("text")).toBe(
    `Happy Pongal, ${LEAD}! See you on Saturday at 11.`,
  );
  await popup.close();

  await page.reload();
  const timeline = page.getByRole("region", { name: "Timeline" });
  await expect(timeline.getByText(`Happy Pongal, ${LEAD}! See you on Saturday at 11.`)).toBeVisible();
  await expect(timeline).toContainText("WhatsApp");
  // Writing to the lead was the first answer they got.
  await expect(page.getByText(/^Answered /)).toBeVisible();
});

test("a lead without a phone number cannot be messaged, and the manager tidies up the template", async ({
  page,
}) => {
  await signIn(page, USERS.sales);
  await page.goto("/t/blacker/leads/new");
  await page.getByLabel("Name", { exact: true }).fill(`${LEAD} no phone`);
  await page.getByLabel("E-mail").fill(`wa-${RUN}@example.com`);
  await page.getByLabel("Source").selectOption({ label: "Referral" });
  await page.getByRole("button", { name: "Save lead" }).click();
  await expect(page.getByRole("heading", { level: 1, name: `${LEAD} no phone` })).toBeVisible();
  const card = page.getByRole("region", { name: "WhatsApp" });
  await expect(card.getByText("Add a phone number to this lead to message them on WhatsApp.")).toBeVisible();
  await expect(card.getByRole("button", { name: "Open WhatsApp" })).toHaveCount(0);

  await card.getByRole("link", { name: "Change the templates" }).click();
  const own = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: TEMPLATE }) });
  await own.getByLabel(`Delete the template ${TEMPLATE}`).click();
  await own.getByRole("button", { name: "Yes, delete" }).click();
  await expect(page.getByRole("heading", { level: 2, name: TEMPLATE })).toHaveCount(0);
  // The built-in follow-up goes back to its built-in wording, so that later runs start from the same place.
  const followUp = page
    .getByRole("listitem")
    .filter({ has: page.getByRole("heading", { level: 2, name: "Follow-up", exact: true }) });
  await followUp.getByLabel("Change the template Follow-up").click();
  await followUp.getByLabel("Message in English").fill("");
  await followUp.getByRole("button", { name: "Save" }).click();
  await expect(followUp).toContainText("I am following up on your interiors enquiry.");
});
