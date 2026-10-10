import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";
import { totp } from "./totp";

export const PASSWORD = "Dev-only-Passw0rd!";
export const USERS = {
  designer: "designer@blacker.example",
  estimator: "estimator@blacker.example",
  sales: "sales@blacker.example",
  admin: "admin@blacker.example",
  uaeAdmin: "admin@test-interiors.example",
  uaeSales: "sales@test-interiors.example",
  super: "super@designos.example",
} as const;

const secrets = new Map<string, string>();
const lastStep = new Map<string, number>();

/** A code can be used once per 30 second window; wait for the next window if this user already used the current one. */
async function freshCode(email: string): Promise<string> {
  const secret = secrets.get(email);
  if (!secret) throw new Error(`No OTP secret recorded for ${email}`);
  let t = totp(secret);
  if (lastStep.get(email) === t.step) {
    await new Promise((r) => setTimeout(r, 30_000 - (Date.now() % 30_000) + 500));
    t = totp(secret);
  }
  lastStep.set(email, t.step);
  return t.code;
}

/** Drives Keycloak's login pages. Enrols TOTP when asked (admins), otherwise submits the code from the recorded secret. */
export async function signInThroughKeycloak(
  page: Page,
  email: string,
): Promise<"plain" | "enrolled" | "otp"> {
  await page.locator("#username").fill(email);
  await page.locator("#password").fill(PASSWORD);
  await page.locator("#kc-login").click();
  // Wait for whichever outcome arrives: OTP enrolment, OTP prompt, or the app (no MFA for this user).
  const appHost = new URL(process.env.E2E_BASE_URL ?? "http://localhost:3400").host;
  await Promise.race([
    page.locator("#totp").waitFor({ state: "visible" }),
    page.locator("#otp").waitFor({ state: "visible" }),
    page.waitForURL((u) => u.host === appHost),
  ]);

  if (await page.locator("#totp").count()) {
    // Mobile Authenticator Setup: reveal the manual key, record it, submit a valid code.
    await page.locator("#mode-manual").click();
    const secret = (await page.locator("#kc-totp-secret-key").innerText()).replace(/\s/g, "");
    secrets.set(email, secret);
    const code = await freshCode(email);
    await page.locator("#totp").fill(code);
    await page
      .locator("#userLabel")
      .fill("e2e")
      .catch(() => undefined);
    await page.locator("#saveTOTPBtn").click();
    return "enrolled";
  }
  if (await page.locator("#otp").count()) {
    await page.locator("#otp").fill(await freshCode(email));
    await page.locator("#kc-login").click();
    return "otp";
  }
  return "plain";
}

export async function signIn(
  page: Page,
  email: string,
  startPath = "/",
): Promise<"plain" | "enrolled" | "otp"> {
  await page.goto(startPath);
  if (!page.url().includes("/realms/designos/")) {
    await page
      .getByRole("link", { name: /sign in|உள்நுழைக|تسجيل الدخول/i })
      .first()
      .click();
  }
  await page.waitForURL(/\/realms\/designos\/protocol\/openid-connect\/auth/);
  return signInThroughKeycloak(page, email);
}

export async function expectNoA11yViolations(page: Page, label: string): Promise<void> {
  // The title of a page arrives a moment after its first paint; a scan in between would miss it.
  await expect.poll(() => page.title(), { message: `document title on ${label}` }).not.toBe("");
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  const summary = results.violations.map(
    (v) =>
      `${v.id} (${String(v.impact)}): ${String(v.nodes.length)} node(s), e.g. ${String(v.nodes[0]?.target.join(" "))}`,
  );
  expect(summary, `accessibility violations on ${label}`).toEqual([]);
}
