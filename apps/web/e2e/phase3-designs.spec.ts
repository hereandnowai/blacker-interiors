import { expect, test } from "@playwright/test";
import { expectNoA11yViolations, signIn, USERS } from "./helpers";

const RUN = String(Date.now()).slice(-6);

/**
 * The design studio (Phase 3 S6). A design starts on a floor plan and takes over its rooms; it gets a style with
 * its colours, and room by room what was chosen and what goes in. What cannot be read is named line by line. It
 * goes to review, is sent back with the reason, approved, and opened again as its next version. The plan it
 * stands on cannot be removed.
 */
test("the owner designs on a floor plan, has the design reviewed, and opens it again as version 2", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  const NAME = `Designed flat ${RUN}-${String(testInfo.retry)}`;
  await signIn(page, USERS.admin);
  await page.waitForURL(/\/t\/blacker$/);
  await page.goto("/t/blacker/clients/new");
  await page.getByLabel("Name", { exact: true }).fill(`${NAME} client`);
  await page.getByLabel("Phone").fill(`86${RUN}4${String(testInfo.retry)}`);
  await page.getByRole("button", { name: "Save client" }).click();
  await page.getByRole("region", { name: "Projects" }).getByRole("link", { name: "Add a project" }).click();
  await page.getByLabel("Project name").fill(`${NAME} project`);
  await page.getByRole("button", { name: "Save project" }).click();
  await expect(page.getByRole("heading", { level: 1, name: `${NAME} project` })).toBeVisible();
  const projectPage = page.url();

  // The floor plan the design will stand on: two rooms of the reference plan.
  await page
    .getByRole("region", { name: "Floor plans" })
    .getByRole("link", { name: "Add a floor plan" })
    .click();
  await page.getByLabel("Name of the plan").fill("Flat");
  await page.getByLabel("Room 1: name", { exact: true }).fill("Bed room");
  await page.getByLabel("Room 1: width", { exact: true }).fill(`10'0"`);
  await page.getByLabel("Room 1: length", { exact: true }).fill(`12'0"`);
  await page.getByLabel("Room 2: name", { exact: true }).fill("Living");
  await page.getByLabel("Room 2: kind of room", { exact: true }).selectOption({ label: "Living room" });
  await page.getByLabel("Room 2: width", { exact: true }).fill(`11'6"`);
  await page.getByLabel("Room 2: length", { exact: true }).fill(`14'4.5"`);
  await page.getByRole("button", { name: "Save the plan" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Flat" })).toBeVisible();
  const planPage = page.url().split("?")[0] ?? "";

  await page.goto(projectPage);
  const card = page.getByRole("region", { name: "Designs" });
  await expect(card).toContainText("No design yet.");
  await card.getByLabel("Name of the design").fill("First look");
  await card.getByLabel("On the floor plan").selectOption({ label: "Flat (2 rooms)" });
  await card.getByRole("button", { name: "Start a design" }).click();
  await page.waitForURL(/\/designs\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1, name: "First look" })).toBeVisible();
  await expect(page.getByText("Draft", { exact: true })).toBeVisible();
  await expect(page.getByText("Version 1", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "On the floor plan Flat" })).toBeVisible();
  await expect(page.getByText("(not checked by a person yet)")).toBeVisible();

  // The look: a style, its colours, the budget and what the client asked for.
  await page.getByLabel("Style").selectOption({ label: "Indian contemporary" });
  await page.getByLabel("Budget").selectOption({ label: "Premium" });
  await page.getByRole("button", { name: "Take this style's colours" }).click();
  await expect(page.getByLabel("Colour 5", { exact: true })).toHaveValue("#1f5c4d");
  await page.getByLabel("What the client asked for").fill("Warm wood, brass handles.");

  // The bedroom took its area from the plan. A wardrobe goes in; its width is typed wrongly at first.
  const bed = page.getByRole("group", { name: "Bed room (120.00 sq.ft)" });
  await bed.getByLabel("Finishes", { exact: true }).fill("Walnut veneer");
  await bed.getByRole("button", { name: "Add a line in Bed room" }).click();
  await bed.getByLabel("Bed room, line 1: what it is").fill("Sliding wardrobe");
  await bed.getByLabel("Bed room, line 1: width").fill("wide");
  await bed.getByLabel("Bed room, line 1: height").fill("2.1 m");
  await page.getByRole("button", { name: "Save the design" }).click();
  const refused = page.getByRole("alert").filter({ hasText: "Some lines cannot be read:" });
  await expect(refused).toContainText("Bed room, line 1, width: is not a length");
  await expect(bed.getByLabel("Bed room, line 1: width")).toHaveAttribute("aria-invalid", "true");
  // What was chosen is still there.
  await expect(page.getByLabel("Style")).toHaveValue("indian_contemporary");
  await bed.getByLabel("Bed room, line 1: width").fill("7");
  await page.getByRole("button", { name: "Save the design" }).click();
  await expect(page.getByText("The design is saved.")).toBeVisible();
  // The server read the sizes: seven feet, and 2.1 m as feet and inches.
  await expect(bed.getByLabel("Bed room, line 1: width")).toHaveValue(`7'0"`);
  await expect(bed.getByLabel("Bed room, line 1: height")).toHaveValue(`6'10.7"`);

  // Where it stands: against the top wall, which is ten feet long. Four feet from the corner it runs past the end.
  await bed.getByLabel("Bed room, line 1: depth").fill("2'");
  await bed.getByLabel("Bed room, line 1: against which wall").selectOption({ label: "Top wall" });
  await bed.getByLabel("Bed room, line 1: how far from the corner").fill("4'");
  await page.getByRole("button", { name: "Save the design" }).click();
  await expect(bed.getByRole("note")).toContainText(
    "Line 1, Sliding wardrobe: it is wider than the wall or runs past its end",
  );
  await bed.getByLabel("Bed room, line 1: how far from the corner").fill("1'6");
  await page.getByRole("button", { name: "Save the design" }).click();
  await expect(bed.getByLabel("Bed room, line 1: how far from the corner")).toHaveValue(`1'6"`);
  await expect(bed.getByRole("note")).toHaveCount(0);
  // In 3D it is a box in the bedroom, on the plan's walls.
  const inThreeD = page.getByRole("region", { name: "The design in 3D" });
  await expect(inThreeD).toContainText("1 line has a place in the rooms.");
  await inThreeD.getByRole("link", { name: "See the design in 3D" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "The design in 3D" })).toBeVisible();
  await expect(page.getByTestId("plan-3d")).toHaveAttribute("data-modules", "1");
  await expect(page.getByTestId("plan-3d")).toHaveAttribute("data-rooms", "2");
  await expectNoA11yViolations(page, "design in 3D (en)");
  await page.getByRole("link", { name: "Back to the design" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "First look" })).toBeVisible();
  await expectNoA11yViolations(page, "design being made (en)");
  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("heading", { level: 2, name: "غرفة بغرفة" })).toBeVisible();
  await expectNoA11yViolations(page, "design being made (ar)");
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");

  // To review: it is shown as it stands, and does not change.
  const steps = page.getByRole("region", { name: "What next" });
  await steps.getByRole("button", { name: "Send for review" }).click();
  await expect(page.getByText("In review", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save the design" })).toHaveCount(0);
  const bedShown = page.getByRole("region", { name: "Bed room" });
  await expect(bedShown).toContainText("Walnut veneer");
  await expect(bedShown).toContainText("1 x Sliding wardrobe");
  await expect(bedShown).toContainText(`Stands against: Top wall, 1'6" from the corner`);
  await expect(steps).toContainText(/Sent for review by .+ on .+\./);
  await expectNoA11yViolations(page, "design in review (en)");

  // Sent back with the reason, sent again, approved.
  await steps.getByLabel("What should change").fill("The living room has no lighting yet.");
  await steps.getByRole("button", { name: "Send it back" }).click();
  await expect(page.getByText("Draft", { exact: true })).toBeVisible();
  await expect(page.getByRole("note")).toHaveText(/^Sent back by .+: The living room has no lighting yet\.$/);
  await steps.getByRole("button", { name: "Send for review" }).click();
  await expect(page.getByText("In review", { exact: true })).toBeVisible();
  await steps.getByRole("button", { name: "Approve the design" }).click();
  await expect(page.getByText("Approved", { exact: true })).toBeVisible();
  await expect(steps).toContainText(/Approved by .+ on .+\./);

  // The deck: the approved design as a PDF for the client, printed by the worker.
  test.setTimeout(300_000); // printing may start the worker's browser
  const deck = page.getByRole("region", { name: "The design deck" });
  const waiting = page.waitForEvent("download", { timeout: 120_000 });
  await deck.getByRole("button", { name: "Download the design deck (PDF)" }).click();
  expect((await waiting).suggestedFilename()).toBe("design-deck-en.pdf");

  // Opened again: version 2, a draft to change.
  await steps.getByRole("button", { name: "Open it again as the next version" }).click();
  await expect(page.getByText("Version 2", { exact: true })).toBeVisible();
  await expect(page.getByText("Draft", { exact: true })).toBeVisible();
  await expect(bed.getByLabel("Bed room, line 1: what it is")).toHaveValue("Sliding wardrobe");

  // The first estimate: not from a plan nobody has checked; once it is checked, a draft quote opens.
  const designPage = page.url().split("?")[0] ?? "";
  await steps.getByRole("button", { name: "Make the first estimate" }).click();
  await expect(steps.getByRole("alert")).toContainText("has not been checked by a person yet");
  await page.goto(planPage);
  await page
    .getByRole("region", { name: "What next" })
    .getByRole("button", { name: "A person has checked this plan" })
    .click();
  await expect(page.getByText("Checked", { exact: true })).toBeVisible();
  await page.goto(designPage);
  await expect(page.getByText("(not checked by a person yet)")).toHaveCount(0);
  await steps.getByRole("button", { name: "Make the first estimate" }).click();
  await page.waitForURL(/\/t\/blacker\/quotes\/[0-9a-f-]{36}$/);
  // A section for the room that has something in it, with the wardrobe as a line still to be priced.
  const section = page.getByRole("region", { name: "Bed room", exact: true });
  await expect(section.locator("ol > li").nth(0).getByLabel("Description")).toHaveValue("Sliding wardrobe");
  await expect(page.getByRole("region", { name: "Living", exact: true })).toHaveCount(0);

  // The project lists it; and the plan it stands on cannot be removed.
  await page.goto(designPage);
  await page.getByRole("link", { name: "Back to the project" }).click();
  await expect(card).toContainText("2 rooms, 1 item, version 2");
  await page.goto(planPage);
  const planSteps = page.getByRole("region", { name: "What next" });
  await planSteps.getByText("Remove the plan", { exact: true }).click();
  await planSteps.getByRole("button", { name: "Yes, remove the plan" }).click();
  await expect(planSteps.getByRole("alert")).toContainText(
    "A design stands on this plan, so it cannot be removed.",
  );
});
