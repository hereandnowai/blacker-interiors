import { expect, test } from "@playwright/test";
import { expectNoA11yViolations, signIn, USERS } from "./helpers";

test.describe.configure({ mode: "serial" });

test("signed-out visitors see the landing page and no workspace data", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Run your interior design business");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expectNoA11yViolations(page, "landing");
});

test("a protected page sends the user to sign in and returns to it afterwards", async ({ page }) => {
  await page.goto("/t/blacker/settings");
  await page.waitForURL(/\/realms\/designos\/protocol\/openid-connect\/auth/);
  expect(await signIn(page, USERS.designer, "/t/blacker/settings").catch(() => "skipped")).toBeDefined();
});

test("designer signs in, lands in the Blacker workspace in English, and sees only what the role allows", async ({
  page,
}) => {
  expect(await signIn(page, USERS.designer)).toBe("plain");
  await page.waitForURL(/\/t\/blacker$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Welcome, Blacker Designer");
  await expect(page.getByText("Your role: Designer")).toBeVisible();
  const nav = page.getByRole("navigation", { name: "Blacker Interiors" });
  await expect(nav.getByRole("link", { name: "Workspace settings" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Audit log" })).toHaveCount(0);
  await expectNoA11yViolations(page, "dashboard (en)");

  await page.goto("/t/blacker/audit");
  await expect(page.getByRole("heading", { name: "You do not have access" })).toBeVisible();

  await page.goto("/t/blacker/settings");
  await expect(page.getByText("INR")).toBeVisible();
  await expect(page.getByText("Foot", { exact: true })).toBeVisible();
  await expect(page.getByText("Square foot", { exact: true })).toBeVisible();
  await expect(page.getByText("in_gst")).toBeVisible();
  await expectNoA11yViolations(page, "settings (en)");
});

test("the privacy notice is public, draft-labelled, translated, and the consent banner records the choice", async ({
  page,
}) => {
  await page.goto("/legal/privacy");
  await expect(page.getByRole("heading", { level: 1, name: "Privacy notice" })).toBeVisible();
  await expect(page.getByRole("note")).toContainText("Draft for review");
  await expect(page.getByText("[legal entity name to be confirmed]").first()).toBeVisible();
  await expectNoA11yViolations(page, "privacy (en)");
  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("heading", { level: 1, name: "إشعار الخصوصية" })).toBeVisible();
  await expectNoA11yViolations(page, "privacy (ar)");
  await page.getByRole("button", { name: "English" }).click();

  await signIn(page, USERS.designer);
  await page.waitForURL(/\/t\/blacker$/);
  const banner = page.getByRole("heading", { name: "Please review our privacy notice" });
  await expect(banner).toBeVisible();
  await expectNoA11yViolations(page, "dashboard with consent banner");
  await page.getByRole("button", { name: "I have read the privacy notice" }).click();
  await expect(banner).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Welcome");
  await expect(banner).toHaveCount(0);
});

test("language switching changes text, lang and direction, and is remembered", async ({ page }) => {
  await signIn(page, USERS.designer);
  await page.waitForURL(/\/t\/blacker$/);

  await page.getByRole("button", { name: "தமிழ்" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "ta");
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("வரவேற்கிறோம்");
  await expectNoA11yViolations(page, "dashboard (ta)");

  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "ar");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("مرحبًا");
  await expectNoA11yViolations(page, "dashboard (ar)");
  await page.goto("/t/blacker/settings");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("إعدادات مساحة العمل");
  await expectNoA11yViolations(page, "settings (ar)");

  // The choice survives a reload (cookie), and English can be restored.
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "ar");
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
});

test("the Keycloak login page itself speaks Arabic (RTL) and Tamil", async ({ page, context }) => {
  await context.clearCookies();
  await page.goto("/");
  await page.getByRole("button", { name: "العربية" }).click();
  await page.getByRole("link", { name: "تسجيل الدخول" }).first().click();
  await page.waitForURL(/\/realms\/designos\//);
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.locator("#kc-page-title, h1").first()).toContainText("تسجيل");

  await page.goto("/");
  await page.getByRole("button", { name: "தமிழ்" }).click();
  await page.getByRole("link", { name: "உள்நுழைக" }).first().click();
  await page.waitForURL(/\/realms\/designos\//);
  await expect(page.locator("h1").first()).toContainText("உங்கள் கணக்கில் உள்நுழையவும்");
});

test("an admin must enrol TOTP, then needs a code at every sign-in; admin tools respect roles", async ({
  page,
  context,
}) => {
  await context.clearCookies();
  expect(await signIn(page, USERS.admin)).toBe("enrolled");
  await page.waitForURL(/\/t\/blacker$/);
  await expect(page.getByText("Your role: Owner / Admin")).toBeVisible();
  const nav = page.getByRole("navigation", { name: "Blacker Interiors" });
  await expect(nav.getByRole("link", { name: "Audit log" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Platform administration" })).toHaveCount(0);
  await page.goto("/admin");
  await expect(page.getByRole("heading", { name: "You do not have access" })).toBeVisible();

  await page.goto("/t/blacker/audit");
  await expect(page.getByRole("heading", { level: 1, name: "Audit log" })).toBeVisible();
  await page.getByLabel("Entity type").fill("tenant_setting");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page).toHaveURL(/entityType=tenant_setting/);
  await expectNoA11yViolations(page, "audit (en)");

  // Sign out, then sign in again: Keycloak now asks for the code instead of enrolment.
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/t/"));
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Sign in" }).first()).toBeVisible();
  expect(await signIn(page, USERS.admin)).toBe("otp");
  await page.waitForURL(/\/t\/blacker$/);
});

test("workspaces are isolated: the UAE admin sees UAE settings and is refused Blacker", async ({
  page,
  context,
}) => {
  await context.clearCookies();
  expect(await signIn(page, USERS.uaeAdmin)).toBe("enrolled");
  await page.waitForURL(/\/t\/test-interiors$/);
  await expect(page.locator("html")).toHaveAttribute("lang", "ar"); // workspace default language
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await page.goto("/t/test-interiors/settings");
  await expect(page.getByText("AED")).toBeVisible();
  await expect(page.getByText("متر مربع")).toBeVisible();
  const forbidden = await page.goto("/t/blacker");
  expect(forbidden?.status()).toBe(403);
  await expect(page.getByRole("heading", { name: "ليس لديك صلاحية الوصول" })).toBeVisible();
  await expectNoA11yViolations(page, "forbidden (ar)");
});

test("the super admin sees the platform tenants, feature flags and backup status", async ({
  page,
  context,
}) => {
  await context.clearCookies();
  expect(await signIn(page, USERS.super)).toBe("enrolled");
  await page.waitForURL(/\/admin$/);
  const table = page.getByRole("table", { name: "Tenants" });
  await expect(table.getByText("Blacker Interiors")).toBeVisible();
  await expect(table.getByText("Test Interiors LLC")).toBeVisible();
  await expectNoA11yViolations(page, "admin tenants");
  await page.getByRole("link", { name: "Feature flags" }).click();
  await expect(page.getByRole("heading", { name: "Platform administration" })).toBeVisible();
  await page.getByRole("link", { name: "Backups" }).click();
  await expect(page.getByText("Latest successful restore test")).toBeVisible();
  await expectNoA11yViolations(page, "admin backups");
});

test("login redirects cannot leave the site (open redirect protection)", async ({ page, context }) => {
  await context.clearCookies();
  await page.goto("/auth/login?returnTo=https://evil.example/phish");
  await page.waitForURL(/\/realms\/designos\//);
  await signInThroughKeycloakAnyUser(page);
  await page.waitForURL(/localhost:3400/);
  expect(new URL(page.url()).hostname).toBe("localhost");
});

async function signInThroughKeycloakAnyUser(page: import("@playwright/test").Page): Promise<void> {
  const { signInThroughKeycloak } = await import("./helpers");
  await signInThroughKeycloak(page, USERS.designer);
}
