import { expect, test, type Page } from "@playwright/test";
import { expectNoA11yViolations, signIn, USERS } from "./helpers";

/**
 * The Phase 1 exit criterion (PRD 11): "create lead, schedule site visit, convert to project", for both seeded
 * workspaces. Blacker works in rupees and square feet on India's clock; Test Interiors in dirhams and square metres
 * on the UAE's, with Arabic as its language.
 */
const RUN = String(Date.now()).slice(-6);

// The last test works on the project the first one makes, so a retry must run them again together.
test.describe.configure({ mode: "serial" });

interface Workspace {
  slug: string;
  user: string;
  userName: string;
  /** The workspace opens in Arabic for someone who has not chosen a language. */
  startsInArabic: boolean;
  /** Hours ahead of UTC, to type "an hour ago" on the workspace's clock. */
  utcOffsetHours: number;
  lead: { name: string; phone: string; locality: string; city: string; budget: string };
  expects: { phone: string; currency: string; budget: RegExp; areaUnit: string };
}

const BLACKER: Workspace = {
  slug: "blacker",
  user: USERS.sales,
  userName: "Blacker Sales",
  startsInArabic: false,
  utcOffsetHours: 5.5,
  lead: {
    name: `Kavya Raman ${RUN}`,
    phone: `9841${RUN}`,
    locality: "Besant Nagar",
    city: "Chennai",
    budget: "2500000",
  },
  expects: { phone: `+919841${RUN}`, currency: "INR", budget: /Up to ₹25,00,000/, areaUnit: "sq.ft" },
};

const TEST_INTERIORS: Workspace = {
  slug: "test-interiors",
  user: USERS.uaeSales,
  userName: "Test Sales",
  startsInArabic: true,
  utcOffsetHours: 4,
  lead: {
    name: `Noor Al Mansoori ${RUN}`,
    phone: `050${RUN}1`,
    locality: "Dubai Marina",
    city: "Dubai",
    budget: "300000",
  },
  expects: { phone: `+97150${RUN}1`, currency: "AED", budget: /Up to AED/, areaUnit: "sq.m" },
};

async function leadToProject(page: Page, w: Workspace): Promise<void> {
  const base = `/t/${w.slug}`;
  const project = `${w.lead.locality} interiors ${RUN}`;
  await signIn(page, w.user);
  await page.waitForURL(new RegExp(`${base}$`));
  if (w.startsInArabic) {
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await page.getByRole("button", { name: "English" }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
  }

  // 1. Create the lead.
  await page.goto(`${base}/leads/new`);
  await page.getByLabel("Name", { exact: true }).fill(w.lead.name);
  await page.getByLabel("Phone").fill(w.lead.phone);
  await page.getByLabel("Source").selectOption({ label: "Referral" });
  await page.getByLabel("Property type").selectOption({ label: "Apartment" });
  await page.getByLabel("Configuration").fill("3BHK");
  await page.getByLabel("Locality").fill(w.lead.locality);
  await page.getByLabel("City").fill(w.lead.city);
  await page.getByLabel(`Budget up to (${w.expects.currency})`).fill(w.lead.budget);
  await page.getByLabel("Notes").fill("Kitchen and wardrobes first.");
  await page.getByRole("button", { name: "Save lead" }).click();
  await expect(page.getByRole("heading", { level: 1, name: w.lead.name })).toBeVisible();
  await expect(page.getByText(w.expects.phone)).toBeVisible();
  const leadUrl = page.url();

  // 2. Schedule a site visit (an hour ago on the workspace's clock, so that it is due at once).
  const activity = page.getByRole("region", { name: "Activity", exact: true });
  await activity.getByLabel("Type").selectOption({ label: "Site visit" });
  await activity.getByLabel("Follow-up to do").check();
  const anHourAgo = new Date(Date.now() + (w.utcOffsetHours - 1) * 3_600_000).toISOString().slice(0, 16);
  await activity.getByLabel("Date and time").fill(anHourAgo);
  await activity.getByLabel("Summary").fill("Measure the rooms");
  await activity.getByLabel("Place").fill(`${w.lead.locality}, ${w.lead.city}`);
  await activity.getByRole("button", { name: "Save", exact: true }).click();
  await expect(activity.getByRole("region", { name: "To do" })).toContainText("Measure the rooms");

  // 3. Win it and convert it to a project.
  await page.getByLabel("Move to stage").selectOption({ label: "Won" });
  await page.getByRole("button", { name: "Move", exact: true }).click();
  const convert = page.getByRole("region", { name: "Turn this lead into a project" });
  await expect(convert.getByLabel("Project name")).toHaveValue(`${w.lead.name}, ${w.lead.locality}`);
  await expectNoA11yViolations(page, `won lead with the convert step (${w.slug})`);
  await convert.getByLabel("Project name").fill(project);
  await convert.getByRole("button", { name: "Create the project" }).click();

  // The project: the client and the property came from the lead, and so did its history.
  await expect(page.getByRole("heading", { level: 1, name: project })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`${base}/projects/[0-9a-f-]{36}$`));
  const details = page.getByRole("region", { name: "Details" });
  await expect(details.getByRole("link", { name: w.lead.name })).toBeVisible();
  await expect(details.getByText(w.expects.phone)).toBeVisible();
  await expect(details.getByText("Apartment · 3BHK")).toBeVisible();
  await expect(details.getByText(`${w.lead.locality}, ${w.lead.city}`)).toBeVisible();
  await expect(details.getByText(w.expects.budget)).toBeVisible();
  await expect(page.getByText("Kitchen and wardrobes first.")).toBeVisible(); // the lead's notes are the scope
  const team = page.getByRole("region", { name: "Team" });
  await expect(team.getByRole("listitem").filter({ hasText: w.userName })).toContainText("Project lead");
  const work = page.getByRole("region", { name: "Activity", exact: true });
  await expect(work.getByRole("region", { name: "To do" })).toContainText("Measure the rooms");
  await expect(work.getByRole("region", { name: "Timeline" })).toContainText("Moved from New to Won");
  await expectNoA11yViolations(page, `project page (${w.slug}, en)`);

  // Areas are typed and shown in the workspace's own unit.
  await page.getByRole("link", { name: "Edit", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Edit project" })).toBeVisible();
  await page.getByLabel(`Carpet area (${w.expects.areaUnit})`).fill("abc");
  await page.getByRole("button", { name: "Save project" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Enter each area as a number" })).toBeVisible();
  await page.getByLabel(`Carpet area (${w.expects.areaUnit})`).fill("1250.5");
  await page.getByLabel("Modern").check();
  await page.getByLabel("Status").selectOption({ label: "Design" });
  await expectNoA11yViolations(page, `project form (${w.slug})`);
  await page.getByRole("button", { name: "Save project" }).click();
  await expect(page.getByRole("heading", { level: 1, name: project })).toBeVisible();
  const saved = page.getByRole("region", { name: "Details" });
  await expect(saved.getByText(`1250.5 ${w.expects.areaUnit}`)).toBeVisible();
  await expect(saved.getByText("Modern", { exact: true })).toBeVisible();

  // The team does the visit from the project; "My day" points at the project, and the work is done there.
  await page.goto(base);
  const myDay = page.getByRole("region", { name: "My day" });
  await expect(myDay.getByRole("link", { name: project })).toBeVisible();
  await myDay.getByRole("button", { name: `Mark done: ${project}, Site visit` }).click();
  await expect(myDay.getByRole("link", { name: project })).toHaveCount(0);

  // The project is in the list, the client has it, and the lead says what it became.
  await page
    .getByRole("navigation", { name: /Interiors/ })
    .getByRole("link", { name: "Projects" })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Projects" })).toBeVisible();
  const row = page.getByRole("row", { name: new RegExp(project) });
  await expect(row).toContainText(w.lead.name);
  await expect(row).toContainText("Design");
  await expectNoA11yViolations(page, `projects list (${w.slug})`);
  await row.getByRole("link", { name: project }).click();
  await page.getByRole("region", { name: "Details" }).getByRole("link", { name: w.lead.name }).click();
  await expect(page.getByRole("heading", { level: 1, name: w.lead.name })).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Projects" }).getByRole("link", { name: project }),
  ).toBeVisible();
  await expect(page.getByText("This client came from a lead.")).toBeVisible();
  await page.goto(leadUrl);
  await expect(page.getByRole("region", { name: "This lead became a project." })).toContainText(project);
  await expect(page.getByRole("region", { name: "Turn this lead into a project" })).toHaveCount(0);
}

test("Blacker: a lead becomes a project, in rupees and square feet", async ({ page }) => {
  await leadToProject(page, BLACKER);
});

test("Test Interiors: a lead becomes a project, in dirhams and square metres, and reads right to left in Arabic", async ({
  page,
  context,
}) => {
  await context.clearCookies();
  await leadToProject(page, TEST_INTERIORS);
  // The same project in the workspace's own language.
  await page.goto("/t/test-interiors/projects");
  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("heading", { level: 1, name: "المشاريع" })).toBeVisible();
  await expectNoA11yViolations(page, "projects list (test-interiors, ar)");
  await page.getByRole("link", { name: new RegExp(`Dubai Marina interiors ${RUN}`) }).click();
  await expect(page.getByText("متر مربع").first()).toBeVisible(); // square metres
  await expectNoA11yViolations(page, "project page (test-interiors, ar)");
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
});

test("a designer sees a project only once they are on its team, and can log work there", async ({
  page,
  context,
}) => {
  // The manager puts the designer on the Blacker project made above.
  await signIn(page, USERS.sales);
  await page.goto(`/t/blacker/projects?q=${encodeURIComponent(`Besant Nagar interiors ${RUN}`)}`);
  await page.getByRole("link", { name: `Besant Nagar interiors ${RUN}` }).click();
  await page.waitForURL(/\/projects\/[0-9a-f-]{36}$/); // the click returns before the project page has opened
  const projectUrl = page.url();
  const team = page.getByRole("region", { name: "Team" });
  await team.getByText("Add someone to the team").click();
  await team.getByLabel("Person").selectOption({ label: "Blacker Designer" });
  await team.getByRole("button", { name: "Add to the team" }).click();
  await expect(team.getByRole("listitem").filter({ hasText: "Blacker Designer" })).toContainText(
    "Team member",
  );

  await context.clearCookies();
  await signIn(page, USERS.designer);
  await page.waitForURL(/\/t\/blacker$/);
  await page
    .getByRole("navigation", { name: "Blacker Interiors" })
    .getByRole("link", { name: "Projects" })
    .click();
  await page.getByRole("link", { name: `Besant Nagar interiors ${RUN}` }).click();
  await expect(page.getByRole("link", { name: "Edit", exact: true })).toHaveCount(0); // reads, does not change the project
  const activity = page.getByRole("region", { name: "Activity", exact: true });
  await activity.getByLabel("Type").selectOption({ label: "Note" });
  await activity.getByLabel("Summary").fill("Client prefers matte laminates.");
  await activity.getByRole("button", { name: "Save", exact: true }).click();
  await expect(activity.getByRole("region", { name: "Timeline" })).toContainText(
    "Client prefers matte laminates.",
  );
  // The lead behind the project stays out of the designer's reach.
  await expect(page.getByText("This project came from a lead.")).toHaveCount(0);

  // Off the team again: the project is gone for them.
  await context.clearCookies();
  await signIn(page, USERS.sales);
  await page.goto(projectUrl);
  const again = page.getByRole("region", { name: "Team" });
  await again.getByLabel("Remove Blacker Designer from the team").click();
  await again.getByRole("button", { name: "Yes, remove" }).click();
  await expect(again.getByRole("listitem").filter({ hasText: "Blacker Designer" })).toHaveCount(0);
  await context.clearCookies();
  await signIn(page, USERS.designer);
  await page.goto(projectUrl);
  await expect(page.getByRole("heading", { level: 1, name: `Besant Nagar interiors ${RUN}` })).toHaveCount(0);
});
