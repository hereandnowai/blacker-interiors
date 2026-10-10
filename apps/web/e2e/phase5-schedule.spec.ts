import { expect, test } from "@playwright/test";
import { expectNoA11yViolations, signIn, USERS } from "./helpers";

const RUN = String(Date.now()).slice(-6);

/**
 * The project schedule (Phase 5 S7). A schedule is started from the starter template and its plan is agreed.
 * When the first task then starts three days late, everything that waits for it moves, and the page shows the
 * plan as it stands against the plan as agreed. Tasks that would wait for each other in a circle are refused.
 * Blacker works Monday to Saturday and keeps the 2nd of October as a holiday.
 */
test("the owner starts a schedule from a template, agrees it, and sees it slip when work starts late", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  const NAME = `Planned ${RUN}-${String(testInfo.retry)}`;
  await signIn(page, USERS.admin);
  await page.waitForURL(/\/t\/blacker$/);
  await page.goto("/t/blacker/clients/new");
  await page.getByLabel("Name", { exact: true }).fill(`${NAME} client`);
  await page.getByLabel("Phone").fill(`94${RUN}5${String(testInfo.retry)}`);
  await page.getByRole("button", { name: "Save client" }).click();
  await page.getByRole("region", { name: "Projects" }).getByRole("link", { name: "Add a project" }).click();
  await page.getByLabel("Project name").fill(`${NAME} project`);
  await page.getByRole("button", { name: "Save project" }).click();
  await expect(page.getByRole("heading", { level: 1, name: `${NAME} project` })).toBeVisible();
  await page
    .getByRole("region", { name: "Schedule" })
    .getByRole("link", { name: "Open the schedule" })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Schedule" })).toBeVisible();
  const plan = page.getByRole("region", { name: "The plan" });
  await expect(plan).toContainText("This project has no schedule yet.");

  // From the starter, with Monday the 7th of September 2026 as the first day.
  const starting = page.getByRole("region", { name: "Start from a template" });
  await expect(starting.getByLabel("Template")).toContainText(
    "Interior fit-out, measuring to handover (9 tasks)",
  );
  await starting.getByLabel("First day").fill("2026-09-07");
  await starting.getByRole("button", { name: "Start the schedule" }).click();
  const chart = page.getByRole("table", { name: "The schedule: every task with its dates" });
  // A task's own row: its name also stands in the rows of the tasks that wait for it.
  const rowOf = (task: string) =>
    chart.getByRole("row").filter({ has: page.getByText(task, { exact: true }) });
  await expect(chart.getByRole("row")).toHaveCount(10);
  const handover = rowOf("Handover");
  await expect(handover).toContainText("Milestone");
  await expect(handover).toContainText("28 Oct 2026");
  await expect(rowOf("Installation")).toContainText(
    "Waits for: Site work: civil, electrical, false ceiling, Dispatch to the site",
  );
  await expect(plan).toContainText("28 Oct 2026");

  // Agreed: from here on the agreed dates stay beside the plan.
  await plan.getByRole("button", { name: "Agree the plan" }).click();
  await expect(plan).toContainText("The plan was agreed.");
  await expect(plan.getByText("On plan", { exact: true })).toBeVisible();
  await expect(plan.getByRole("button", { name: "Agree the plan" })).toHaveCount(0);

  // Measuring really started on Thursday the 10th: three days late, and all that follows moves with it.
  const tasks = page.getByRole("region", { name: "The tasks" });
  const measure = tasks.locator("details", {
    has: page.locator("summary", { hasText: /^Site measurement$/ }),
  });
  await measure.locator("summary").click();
  await measure.getByLabel("Really started on").fill("2026-09-10");
  await measure.getByRole("button", { name: "Record it" }).click();
  await expect(plan.getByText("3 days late", { exact: true })).toBeVisible();
  await expect(handover).toContainText("31 Oct 2026");
  await expect(handover).toContainText("28 Oct 2026");
  await expect(handover).toContainText("3 days late");
  await expect(rowOf("Site measurement")).toContainText("Under way");

  // One more task, after the handover.
  const adding = page.getByRole("region", { name: "Add a task" });
  await adding.getByLabel("Task", { exact: true }).fill("Snag clearing");
  await adding.getByLabel("Working days", { exact: true }).fill("2");
  await adding.getByLabel("Waits for, 1").selectOption({ label: "Handover" });
  await adding.getByRole("button", { name: "Add the task" }).click();
  await expect(chart.getByRole("row")).toHaveCount(11);
  await expect(rowOf("Snag clearing")).toContainText("Waits for: Handover");

  // Measuring cannot wait for what waits for it.
  if (!(await measure.getByLabel("Task", { exact: true }).isVisible()))
    await measure.locator("summary").click();
  await measure.getByLabel("Waits for, 1").selectOption({ label: "Snag clearing" });
  await measure.getByRole("button", { name: "Save the task" }).click();
  await expect(measure.getByRole("alert")).toContainText(
    "These tasks would wait for each other in a circle.",
  );
  await expectNoA11yViolations(page, "project schedule (en)");
  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("heading", { level: 1, name: "الجدول الزمني" })).toBeVisible();
  await expectNoA11yViolations(page, "project schedule (ar)");
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");

  // The schedule is kept as a template for the next project.
  const templates = page.getByRole("region", { name: "Templates" });
  const TEMPLATE = `Fit-out ${RUN}-${String(testInfo.retry)}`;
  await templates.getByLabel("Save this schedule as a template named").fill(TEMPLATE);
  await templates.getByRole("button", { name: "Save as a template" }).click();
  await expect(templates.getByRole("listitem").filter({ hasText: TEMPLATE })).toContainText("10 tasks");
});
