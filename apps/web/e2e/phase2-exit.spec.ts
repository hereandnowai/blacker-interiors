import { expect, test } from "@playwright/test";
import { expectNoA11yViolations, signIn, USERS } from "./helpers";

const RUN = String(Date.now()).slice(-6);

/**
 * The Phase 2 exit criteria on screen (PRD 11 and 12.1). Blacker's reference estimate is there as a quote: it gives
 * the printed totals and raises every warning the PRD lists. The same product quotes for the UAE workspace in
 * dirhams and square metres with VAT, right to left in Arabic, and prints it.
 */
test("Blacker's reference estimate gives its printed totals and every warning of PRD 12.1", async ({
  page,
}) => {
  await signIn(page, USERS.sales);
  await page.waitForURL(/\/t\/blacker$/);
  await page.goto(`/t/blacker/projects?q=${encodeURIComponent("Sample apartment (reference")}`);
  await page.getByRole("link", { name: "Sample apartment (reference estimate 216/4)" }).click();
  const listed = page.getByRole("region", { name: "Quotes" }).getByRole("listitem");
  await expect(listed).toHaveCount(1);
  await expect(listed).toContainText("Q-2026-0001");
  await expect(listed).toContainText("9 to check");
  await expect(listed).toContainText("₹21,27,968");
  await listed.getByRole("link", { name: "Q-2026-0001" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Q-2026-0001: Revised Estimate as per design" }),
  ).toBeVisible();

  // Every warning the PRD lists, each with the place it is about, and no other.
  const check = page.getByRole("region", { name: "To check" });
  await expect(check.getByRole("listitem")).toHaveCount(9);
  for (const warning of [
    "Living, line 1: The stated quantity (15) is not what the measurements give (8).",
    "Bedroom-3 (10*12), line 8: The stated quantity (8) is not what the measurements give (16).",
    "Master Bedroom (10*15), line 4: This line charges nothing.",
    "Serial numbers are missing: 6.",
    "Serial number 12 comes before 10.",
    "Kitchen, line 6: This line is charged, but the terms say: Granite , Electrical, civil and plumbing works if any, EXTRA",
    "Kitchen, line 7: This line is charged, but the terms say: Granite , Electrical, civil and plumbing works if any, EXTRA",
    "Design and Logistics, line 2: This line is charged, but the terms say: Transportation and unloading will always be customer's scope.",
    "The quote says 216/4, the floor plan says 213/4.",
  ])
    await expect(check).toContainText(warning);

  // The printed figures: the seven section totals, 18,03,362.50, and with GST on top 21,27,968.
  for (const [room, subtotal] of [
    ["Kitchen", "₹5,79,750"],
    ["Living", "₹5,11,762.50"],
    ["Master Bedroom (10*15)", "₹1,81,625"],
    ["Bedroom-2 (10*14)", "₹2,21,075"],
    ["Bedroom-3 (10*12)", "₹1,92,475"],
    ["Miscellaneous", "₹66,675"],
    ["Design and Logistics", "₹50,000"],
  ] as const)
    await expect(page.getByRole("region", { name: room, exact: true })).toContainText(subtotal);
  const totals = page.getByRole("region", { name: "Totals" });
  await expect(totals).toContainText("₹18,03,362.50");
  await expect(totals).toContainText("₹1,62,302.63"); // CGST 9%
  await expect(totals).toContainText("₹1,62,302.62"); // SGST 9%: the odd paisa goes to the first
  await expect(totals).toContainText("₹21,27,968");
  const schedule = page.getByRole("region", { name: "Payment schedule" });
  for (const part of ["₹12,76,780.80", "₹6,38,390.40", "₹2,12,796.80"])
    await expect(schedule).toContainText(part);

  // As a document: the same figures from the server, and the amount in words the Indian way.
  await page.getByRole("link", { name: "View as a document" }).click();
  await expect(page.getByRole("region", { name: "Totals" })).toContainText(
    "Twenty-one lakh twenty-seven thousand nine hundred and sixty-eight rupees only",
  );
  await expect(page.getByRole("table", { name: "Kitchen" })).toContainText("₹5,79,750");
  await expect(page.getByRole("region", { name: "To check" }).getByRole("listitem")).toHaveCount(9);
  await expectNoA11yViolations(page, "reference quote as a document (en)");
});

test("the UAE workspace quotes in dirhams and square metres with VAT, reads right to left, and prints in Arabic", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await signIn(page, USERS.uaeSales);
  await page.waitForURL(/\/t\/test-interiors$/);
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl"); // the workspace's language is Arabic
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");

  await page.goto("/t/test-interiors/clients/new");
  await page.getByLabel("Name", { exact: true }).fill(`Exit client ${RUN}`);
  await page.getByLabel("Phone").fill(`050${RUN}2`);
  await page.getByRole("button", { name: "Save client" }).click();
  await page.getByRole("region", { name: "Projects" }).getByRole("link", { name: "Add a project" }).click();
  await page.getByLabel("Project name").fill(`Exit villa ${RUN}`);
  await page.getByRole("button", { name: "Save project" }).click();
  await expect(page.getByRole("heading", { level: 1, name: `Exit villa ${RUN}` })).toBeVisible();
  // No template here: Blacker's starter belongs to Blacker.
  const onProject = page.getByRole("region", { name: "Quotes" });
  await expect(onProject.getByLabel("Start from")).toHaveCount(0);
  await onProject.getByRole("button", { name: "Start a quote" }).click();
  await page.waitForURL(/\/t\/test-interiors\/quotes\/[0-9a-f-]{36}$/);

  await page.getByRole("button", { name: "Add a room or section" }).click();
  await page.getByLabel("Room or section").fill("Majlis");
  const majlis = page.getByRole("region", { name: "Majlis", exact: true });
  await majlis.getByRole("button", { name: "Add a line" }).click();
  const line = majlis.locator("ol > li").nth(0);
  await line.getByLabel("Description").fill("Wall cladding");
  await line.getByLabel("Width").fill("3");
  await line.getByLabel("Height").fill("2.5");
  await line.getByLabel("Unit").selectOption("sqm");
  await line.getByLabel("Rate", { exact: true }).fill("400");
  // Metres in, square metres out; dirhams; 5% VAT on top; no rounding of a total that is already whole.
  await expect(line).toContainText("Measured: 7.5 sq.m");
  await expect(line).toContainText(/AED\s3,000/);
  const totals = page.getByRole("region", { name: "Totals" });
  await expect(totals).toContainText("Total before tax");
  await expect(totals).toContainText("VAT 5%");
  await expect(totals).toContainText(/AED\s150/);
  await expect(totals).toContainText(/AED\s3,150/);
  await expect(totals).not.toContainText("CGST");
  await page.getByRole("button", { name: "Save the quote" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("button", { name: "حفظ عرض السعر" })).toBeVisible();
  await expectNoA11yViolations(page, "UAE quote builder (ar)");

  // The PDF in Arabic.
  const pdf = page.getByRole("region", { name: "ملف PDF" });
  await pdf.getByRole("combobox").selectOption("ar");
  const waiting = page.waitForEvent("download", { timeout: 120_000 });
  await pdf.getByRole("button", { name: "تنزيل PDF" }).click();
  const download = await waiting;
  expect(download.suggestedFilename()).toMatch(/^Q-\d{4}-\d{4}-v1-ar\.pdf$/);
  const chunks: Buffer[] = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk as Buffer);
  const bytes = Buffer.concat(chunks);
  expect(bytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");
  expect(bytes.length).toBeGreaterThan(20_000);
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
});
