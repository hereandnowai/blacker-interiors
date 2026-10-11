import { expect, test } from "@playwright/test";
import { expectNoA11yViolations, signIn, USERS } from "./helpers";

const RUN = String(Date.now()).slice(-6);
/** A real picture, one pixel across: enough for the browser to read it and for the server to know it. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

/**
 * Floor plans (Phase 3 S3). A plan is typed as a list of rooms with the sizes the drawing states; what cannot be
 * read is named line by line; the areas are worked out and the plan is drawn to scale. Someone checks it; a
 * change makes it a draft again. A plan without rooms starts blank.
 */
test("the owner types a floor plan as a room list, has it checked, changes it and removes it", async ({
  page,
}, testInfo) => {
  test.setTimeout(150_000);
  const NAME = `Planned flat ${RUN}-${String(testInfo.retry)}`;
  await signIn(page, USERS.admin);
  await page.waitForURL(/\/t\/blacker$/);
  await page.goto("/t/blacker/clients/new");
  await page.getByLabel("Name", { exact: true }).fill(`${NAME} client`);
  await page.getByLabel("Phone").fill(`88${RUN}2${String(testInfo.retry)}`);
  await page.getByRole("button", { name: "Save client" }).click();
  await page.getByRole("region", { name: "Projects" }).getByRole("link", { name: "Add a project" }).click();
  await page.getByLabel("Project name").fill(`${NAME} project`);
  await page.getByRole("button", { name: "Save project" }).click();
  await expect(page.getByRole("heading", { level: 1, name: `${NAME} project` })).toBeVisible();
  const projectPage = page.url();
  const card = page.getByRole("region", { name: "Floor plans" });
  await expect(card).toContainText("No floor plan yet.");
  await card.getByRole("link", { name: "Add a floor plan" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "New floor plan" })).toBeVisible();

  // Three rooms of the reference plan. The third is typed wrongly: its width is a word.
  await page.getByLabel("Name of the plan").fill("Flat 213/4");
  await page.getByLabel("Room 1: name", { exact: true }).fill("Bed room");
  await page.getByLabel("Room 1: width", { exact: true }).fill(`10'0"`);
  await page.getByLabel("Room 1: length", { exact: true }).fill(`12'0"`);
  await page.getByLabel("Room 2: name", { exact: true }).fill("Living");
  await page.getByLabel("Room 2: kind of room", { exact: true }).selectOption({ label: "Living room" });
  await page.getByLabel("Room 2: width", { exact: true }).fill(`11'6"`);
  await page.getByLabel("Room 2: length", { exact: true }).fill(`14'4.5"`);
  await page.getByLabel("Room 3: name", { exact: true }).fill("Kitchen");
  await page.getByLabel("Room 3: kind of room", { exact: true }).selectOption({ label: "Kitchen" });
  await page.getByLabel("Room 3: width", { exact: true }).fill("ten");
  // A bare number is read in the workspace's own unit: nine and a half feet.
  await page.getByLabel("Room 3: length", { exact: true }).fill("9.5");
  await expectNoA11yViolations(page, "new floor plan (en)");
  await page.getByRole("button", { name: "Save the plan" }).click();
  const refused = page.getByRole("alert").filter({ hasText: "Some lines cannot be read:" });
  await expect(refused).toContainText("Room 3, width: is not a length");
  // What was typed is still there, and the field at fault is marked.
  await expect(page.getByLabel("Room 2: kind of room", { exact: true })).toHaveValue("living");
  await expect(page.getByLabel("Room 3: width", { exact: true })).toHaveAttribute("aria-invalid", "true");
  await page.getByLabel("Room 3: width", { exact: true }).fill(`9'0"`);
  await page.getByRole("button", { name: "Save the plan" }).click();
  await page.waitForURL(/\/plans\/[0-9a-f-]{36}\?saved=1$/);
  await expect(page.getByRole("heading", { level: 1, name: "Flat 213/4" })).toBeVisible();
  await expect(page.getByText("The plan is saved.")).toBeVisible();
  await expect(page.getByText("Draft", { exact: true })).toBeVisible();
  // A typed list does not say where the rooms lie: the drawing says so before anyone reads it as the flat.
  await expect(page.getByRole("region", { name: "Drawing" }).getByRole("note")).toContainText(
    "These rooms are not in their real places yet.",
  );
  await expect(page.getByText("Typed as a room list")).toBeVisible();

  // Ten feet by twelve is 120 sq.ft; the areas come from the sizes, exactly.
  const rooms = page.getByRole("table", { name: "The rooms of the plan with their areas" });
  await expect(rooms.getByRole("row").filter({ hasText: "Bed room" })).toContainText("120.00");
  await expect(rooms.getByRole("row").filter({ hasText: "Living" })).toContainText("165.31");
  await expect(rooms.getByRole("row").filter({ hasText: "Kitchen" })).toContainText("85.50");
  await expect(rooms.getByRole("row").filter({ hasText: "All 3 rooms" })).toContainText("370.81");
  await expect(page.getByRole("img", { name: /^The plan drawn to scale: 3 rooms/ })).toBeVisible();
  await expectNoA11yViolations(page, "floor plan (en)");
  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("heading", { level: 2, name: "الغرف", exact: true })).toBeVisible();
  await expectNoA11yViolations(page, "floor plan (ar)");
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");

  // A person has checked it.
  const steps = page.getByRole("region", { name: "What next" });
  await steps.getByRole("button", { name: "A person has checked this plan" }).click();
  await expect(page.getByText("Checked", { exact: true })).toBeVisible();
  await expect(page.getByText(/^Checked by .+ on .+\.$/)).toBeVisible();
  await expect(steps.getByRole("button", { name: "Take the check back" })).toBeVisible();

  // The kitchen is a foot wider: the list is typed again, and the plan is a draft again.
  await steps.getByText("Change the room list", { exact: true }).click();
  await expect(steps.getByText("Changing a plan that was checked makes it a draft again.")).toBeVisible();
  await expect(steps.getByLabel("Room 3: length", { exact: true })).toHaveValue("9.5");
  await steps.getByLabel("Room 3: width", { exact: true }).fill(`10'0"`);
  await steps.getByRole("button", { name: "Save the room list" }).click();
  await expect(page.getByText("Draft", { exact: true })).toBeVisible();
  await expect(rooms.getByRole("row").filter({ hasText: "Kitchen" })).toContainText("95.00");
  await expect(rooms.getByRole("row").filter({ hasText: "All 3 rooms" })).toContainText("380.31");

  // The project's page lists it.
  await page.getByRole("link", { name: "Back to the project" }).click();
  await expect(page.getByRole("heading", { level: 1, name: `${NAME} project` })).toBeVisible();
  await expect(card).toContainText("3 rooms, 380.31 sq.ft");
  await expect(card.getByText("Draft", { exact: true })).toBeVisible();
  await card.getByRole("link", { name: "Flat 213/4" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Flat 213/4" })).toBeVisible();

  // Removed: the project has no plan again.
  await steps.getByText("Remove the plan", { exact: true }).click();
  await steps.getByRole("button", { name: "Yes, remove the plan" }).click();
  await page.waitForURL(/\/projects\/[0-9a-f-]{36}\?plan=removed$/);
  await expect(card).toContainText("No floor plan yet.");

  // A plan without rooms starts blank, and has nothing to check yet.
  await page.goto(projectPage);
  await card.getByRole("link", { name: "Add a floor plan" }).click();
  await page.getByLabel("Name of the plan").fill("To trace");
  await page.getByRole("button", { name: "Save the plan" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "To trace" })).toBeVisible();
  await expect(page.getByText("This plan has no rooms yet.")).toBeVisible();
  await expect(page.getByText("Drawn", { exact: true })).toBeVisible();
  await steps.getByRole("button", { name: "A person has checked this plan" }).click();
  await expect(steps.getByRole("alert")).toContainText("A plan without rooms has nothing to check.");
});

/** The same in the second workspace: bare numbers are metres there, and areas are square metres. */
test("the UAE workspace types a plan in metres and reads it in square metres", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const NAME = `Planned villa ${RUN}-${String(testInfo.retry)}`;
  await signIn(page, USERS.uaeAdmin);
  await page.waitForURL(/\/t\/test-interiors$/);
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await page.goto("/t/test-interiors/clients/new");
  await page.getByLabel("Name", { exact: true }).fill(`${NAME} client`);
  await page.getByLabel("Phone").fill(`050${RUN}7`);
  await page.getByRole("button", { name: "Save client" }).click();
  await page.getByRole("region", { name: "Projects" }).getByRole("link", { name: "Add a project" }).click();
  await page.getByLabel("Project name").fill(`${NAME} project`);
  await page.getByRole("button", { name: "Save project" }).click();
  await expect(page.getByRole("heading", { level: 1, name: `${NAME} project` })).toBeVisible();
  await page
    .getByRole("region", { name: "Floor plans" })
    .getByRole("link", { name: "Add a floor plan" })
    .click();
  await expect(page.getByText(/which is read in metres/)).toBeVisible();
  await page.getByLabel("Name of the plan").fill("Villa");
  await page.getByLabel("Room 1: name", { exact: true }).fill("Majlis");
  await page.getByLabel("Room 1: kind of room", { exact: true }).selectOption({ label: "Living room" });
  await page.getByLabel("Room 1: width", { exact: true }).fill("6");
  await page.getByLabel("Room 1: length", { exact: true }).fill("4.5");
  await page.getByRole("button", { name: "Save the plan" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Villa" })).toBeVisible();
  const rooms = page.getByRole("table", { name: "The rooms of the plan with their areas" });
  await expect(rooms.getByRole("columnheader", { name: "Area (sq.m)" })).toBeVisible();
  await expect(rooms.getByRole("row").filter({ hasText: "Majlis" })).toContainText("27.00");
  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("img", { name: /^المخطط مرسومًا بمقياس/ })).toBeVisible();
  await expectNoA11yViolations(page, "UAE floor plan (ar)");
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
});

/**
 * The 2D editor (Phase 3 S4). A blank plan is drawn: a room is added and sized from the keyboard, another is
 * drawn with the mouse, and the drawing is saved. The plan's page then shows the rooms with their areas.
 */
test("the owner draws a blank plan in the editor, from the keyboard and with the mouse", async ({
  page,
}, testInfo) => {
  test.setTimeout(150_000);
  const NAME = `Drawn flat ${RUN}-${String(testInfo.retry)}`;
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
  await page
    .getByRole("region", { name: "Floor plans" })
    .getByRole("link", { name: "Add a floor plan" })
    .click();
  await page.getByLabel("Name of the plan").fill("Traced flat");
  await page.getByRole("button", { name: "Save the plan" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Traced flat" })).toBeVisible();

  // The drawing as it was received goes under the plan, to trace over.
  const picture = page.getByRole("region", { name: "The drawing to trace over" });
  await picture.getByLabel("Picture of the drawing").setInputFiles({
    name: "Plan.png",
    mimeType: "image/png",
    buffer: PNG,
  });
  await picture.getByRole("button", { name: "Add the picture" }).click();
  await expect(page.getByText("The plan is saved.")).toBeVisible();
  await expect(page.getByText("From a picture", { exact: true })).toBeVisible();
  const shown = picture.getByRole("img", { name: "The drawing: Plan.png" });
  await expect(shown).toBeVisible();
  // The picture really comes back from the store.
  await expect.poll(() => shown.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
  // The rooms can be read from the drawing, but only after what is personal on it has been covered here.
  const reading = page.getByRole("region", { name: "Read the rooms from the drawing" });
  await expect(reading.getByText(/Only the covered copy is ever sent/)).toBeVisible();
  await expect(reading.getByRole("button", { name: "Cover personal details" })).toBeVisible();
  await page
    .getByRole("region", { name: "What next" })
    .getByRole("link", { name: "Open the editor" })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Draw the plan" })).toBeVisible();

  const canvas = page.getByTestId("plan-canvas");
  await expect(canvas.locator("canvas").first()).toBeVisible();
  await expect(canvas).toHaveAttribute("data-rooms", "0");
  await expect(canvas).toHaveAttribute("data-picture", "shown");
  const total = page.getByRole("region", { name: "Rooms" }).getByRole("status");
  await expect(total).toHaveText("No rooms: 0.00 sq.ft");

  // From the keyboard: a room is added, named, and given its size as the drawing states it.
  await page.getByRole("button", { name: "Add a room" }).click();
  await expect(canvas).toHaveAttribute("data-rooms", "1");
  await page.getByLabel("Room 1: name", { exact: true }).fill("Hall");
  await page.getByLabel("Room 1: kind of room", { exact: true }).selectOption({ label: "Living room" });
  const width = page.getByLabel("Room 1: width", { exact: true });
  await width.fill("twelve");
  await width.press("Enter");
  await expect(width).toHaveAttribute("aria-invalid", "true");
  await width.fill(`12'`);
  await width.press("Enter");
  await expect(width).toHaveValue(`12'0"`);
  await page.getByLabel("Room 1: length", { exact: true }).fill("10");
  await page.getByLabel("Room 1: length", { exact: true }).press("Enter");
  await expect(total).toHaveText("1 room: 120.00 sq.ft");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(total).not.toHaveText("1 room: 120.00 sq.ft");
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(total).toHaveText("1 room: 120.00 sq.ft");

  // A door in the hall's top wall, two feet from the corner and three feet wide. One that is too wide is refused.
  const openings = page.getByRole("region", { name: "Doors and windows" });
  await expect(openings.getByRole("status")).toHaveText("No doors or windows");
  await openings.getByRole("button", { name: "Add a door" }).click();
  await expect(openings.getByRole("status")).toHaveText("1 door or window");
  await expect(canvas).toHaveAttribute("data-openings", "1");
  await expect(
    openings.getByLabel("Opening 1: which wall", { exact: true }).locator("option:checked"),
  ).toHaveText("Hall: top wall");
  const doorWidth = openings.getByLabel("Opening 1: width", { exact: true });
  await openings.getByLabel("Opening 1: from the corner", { exact: true }).fill(`2'`);
  await openings.getByLabel("Opening 1: from the corner", { exact: true }).press("Enter");
  await doorWidth.fill(`20'`);
  await doorWidth.press("Enter");
  await expect(doorWidth).toHaveAttribute("aria-invalid", "true");
  await doorWidth.fill(`3'`);
  await doorWidth.press("Enter");
  await expect(doorWidth).toHaveValue(`3'0"`);

  // The scale from one known length: the hall's top side is said to be 24 feet, and everything doubles.
  const scale = page.getByRole("region", { name: "The scale" });
  await expect(scale.getByRole("status")).toHaveText(/^The scale is not set yet/);
  await scale.getByLabel("is really this long").fill(`24'`);
  await scale.getByRole("button", { name: "Set the scale" }).click();
  await expect(scale.getByRole("status")).toHaveText("The scale is set from a length that is known.");
  await expect(width).toHaveValue(`24'0"`);
  await expect(total).toHaveText("1 room: 480.00 sq.ft");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(total).toHaveText("1 room: 120.00 sq.ft");

  // With the mouse: a second room is drawn in the empty part of the canvas, to the right of the first.
  await page.getByRole("button", { name: "Show all of it" }).click();
  await page.getByRole("button", { name: "Smaller" }).click();
  await page.getByRole("button", { name: "Draw a room" }).click();
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  if (!box) throw new Error("the canvas is not on the page");
  await page.mouse.move(box.x + box.width * 0.86, box.y + box.height * 0.3);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.97, box.y + box.height * 0.6, { steps: 5 });
  await page.mouse.up();
  await expect(canvas).toHaveAttribute("data-rooms", "2");
  await expect(page.getByLabel("Room 2: name", { exact: true })).toHaveValue("Room 2");
  await expect(page.getByRole("button", { name: "Move and reshape" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expectNoA11yViolations(page, "plan editor (en)");

  await page.getByRole("button", { name: "Save the drawing" }).click();
  await page.waitForURL(/\/plans\/[0-9a-f-]{36}\?saved=1$/);
  await expect(page.getByText("The plan is saved.")).toBeVisible();
  await expect(page.getByText("From a picture", { exact: true })).toBeVisible();
  const rooms = page.getByRole("table", { name: "The rooms of the plan with their areas" });
  await expect(rooms.getByRole("row").filter({ hasText: "Hall" })).toContainText("120.00");
  await expect(rooms.getByRole("row").filter({ hasText: "Hall" })).toContainText("Not stated");
  await expect(rooms.getByRole("row").filter({ hasText: "Room 2" })).toBeVisible();
  await expect(page.getByRole("img", { name: /^The plan drawn to scale: 2 rooms/ })).toBeVisible();

  // The same plan in 3D: eight walls, and the door's wall in two pieces with one above the door.
  await page.getByRole("link", { name: "See it in 3D" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "The plan in 3D" })).toBeVisible();
  const view = page.getByTestId("plan-3d");
  await expect(view).toHaveAttribute("data-rooms", "2");
  await expect(view).toHaveAttribute("data-boxes", "10");
  await expect(view.locator("canvas")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "From the corner" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Turn left" }).click();
  await page.getByRole("button", { name: "From above", exact: true }).click();
  await expect(view).toHaveAttribute("data-view", "top");
  await expectNoA11yViolations(page, "plan in 3D (en)");
  await page.getByRole("link", { name: "Back to the plan" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Traced flat" })).toBeVisible();
});
