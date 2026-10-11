import { expect, test } from "@playwright/test";
import { expectNoA11yViolations, signIn, USERS } from "./helpers";

const RUN = String(Date.now()).slice(-6);

/**
 * Phase 3 S9, the client's own page: staff make a sign-in link for a client; the client opens it on their own
 * device, signs in without a password, sees their project and nobody else's, and signs out; the link works once.
 */
test("staff send a client a link; the client signs in with it once and sees their project", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(150_000);
  const NAME = `Portal ${RUN}-${String(testInfo.retry)}`;
  await signIn(page, USERS.admin);
  await page.waitForURL(/\/t\/blacker$/);
  await page.goto("/t/blacker/clients/new");
  await page.getByLabel("Name", { exact: true }).fill(`${NAME} client`);
  await page.getByLabel("Phone").fill(`87${RUN}3${String(testInfo.retry)}`);
  await page.getByRole("button", { name: "Save client" }).click();
  await page.getByRole("region", { name: "Projects" }).getByRole("link", { name: "Add a project" }).click();
  await page.getByLabel("Project name").fill(`${NAME} project`);
  await page.getByRole("button", { name: "Save project" }).click();
  await expect(page.getByRole("heading", { level: 1, name: `${NAME} project` })).toBeVisible();
  await page.goto("/t/blacker/clients");
  await page.getByRole("link", { name: `${NAME} client` }).click();
  await expect(page.getByRole("heading", { level: 1, name: `${NAME} client` })).toBeVisible();

  const card = page.getByRole("region", { name: "Their own page" });
  await expect(card.getByText("Not signed in anywhere.")).toBeVisible();
  await card.getByRole("button", { name: "Make a sign-in link" }).click();
  const link = await card.getByLabel("The link, shown only now").inputValue();
  expect(link).toMatch(/\/portal\/blacker\/sign-in#[A-Za-z0-9_-]{43}$/);

  // The client, on a device of their own: no staff session, nothing but the link.
  const theirs = await browser.newContext();
  const client = await theirs.newPage();
  await client.goto(new URL(link).pathname + new URL(link).hash);
  await expect(client.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
  // The secret is out of the address bar before anything is pressed.
  await expect.poll(() => client.url()).not.toContain("#");
  await client.getByRole("button", { name: "Sign in" }).click();
  await expect(client.getByRole("heading", { level: 1, name: `Hello, ${NAME} client` })).toBeVisible();
  const projects = client.getByRole("region", { name: "Your projects" });
  await expect(projects.getByRole("listitem")).toHaveCount(1);
  await expect(projects).toContainText(`${NAME} project`);
  await expectNoA11yViolations(client, "the client's own page (en)");
  // Their project: nothing has gone out to them yet, and the page says so rather than showing the firm's drafts.
  await projects.getByRole("link", { name: `Open ${NAME} project` }).click();
  await expect(client.getByRole("heading", { level: 1, name: `${NAME} project` })).toBeVisible();
  await expect(client.getByRole("region", { name: "Quotes" })).toContainText(
    "No quote has been sent to you yet.",
  );
  await expect(client.getByRole("region", { name: "Invoices" })).toContainText("No invoice yet.");
  await client.getByRole("link", { name: "All your projects" }).click();
  await expect(client.getByRole("heading", { level: 1, name: `Hello, ${NAME} client` })).toBeVisible();

  // The link is spent: opened again elsewhere, it signs nobody in.
  const again = await browser.newContext();
  const second = await again.newPage();
  await second.goto(new URL(link).pathname + new URL(link).hash);
  await second.getByRole("button", { name: "Sign in" }).click();
  await expect(second.getByRole("alert")).toContainText("This link cannot be used");
  await again.close();

  // Staff see that the client is in, and can end it; the client is then signed out.
  await page.reload();
  await expect(card.getByText("Signed in on this many devices: 1.")).toBeVisible();
  await card.getByRole("button", { name: "End their access" }).click();
  await expect(card.getByText("Their access is ended.")).toBeVisible();
  await client.reload();
  await expect(client.getByRole("heading", { level: 1, name: "You are signed out" })).toBeVisible();
  await theirs.close();
});
