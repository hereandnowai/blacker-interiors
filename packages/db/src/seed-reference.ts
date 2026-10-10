import {
  LETTERHEAD_KEY,
  letterheadSchema,
  type LetterheadSettings,
  type QuoteContent,
  type QuoteLineContent,
  type QuoteTemplateContent,
} from "@designos/config";
import type { TenantTx } from "./client.js";
import { createQuoteTemplate } from "./quote-templates.js";

/**
 * Blacker's reference estimate (PRD 12.1; `reference/`, "Revised Estimate as per design", 216/4, 1.10.2026) as a
 * quote's content, typed in exactly as it is printed: measurements in feet, areas in square feet, rupees. Where the
 * printed area differs from what the measurements give, the printed one is kept as the stated quantity, which is
 * what the printed amount was worked out from; the warnings are there to catch it. The engine's own fixture
 * (`packages/calc/test/fixtures/blacker-216-4.ts`) holds the same lines; an API test checks that this content gives
 * the printed totals and raises every warning the PRD lists.
 *
 * The seed makes Blacker's first quote template from it (the rooms and their items without the measurements of that
 * one home, the 60 / 30 / 10 schedule, the terms under their headings and the materials table).
 */
type Line = Omit<QuoteLineContent, "lineage" | "discount">;

/** A measured line: width, height and (for the record) depth in feet, priced per square foot. */
const m = (description: string, width: string, height: string, depth: string | null, rate: string): Line => ({
  description,
  kind: "measured",
  width,
  height,
  ...(depth === null ? {} : { depth }),
  unit: "sqft",
  rate,
});
/** An area stated without measurements, priced per square foot. */
const a = (description: string, quantity: string, rate: string): Line => ({
  description,
  kind: "measured",
  quantity,
  unit: "sqft",
  rate,
});
/** A lump sum, with the count printed next to it when there is one. */
const l = (description: string, amount: string, quantity?: string): Line => ({
  description,
  kind: "lump_sum",
  amount,
  ...(quantity === undefined ? {} : { quantity, unit: "no" }),
});
const numbered = (serial: number, line: Line): Line => ({ ...line, serial });

export const BLACKER_REFERENCE_SECTIONS: { title: string; serial?: number; lines: Line[] }[] = [
  {
    title: "Kitchen",
    serial: 1,
    lines: [
      m("Loft", "26", "2.75", "2", "950"),
      m("Wall unit", "10", "2.5", "1", "1350"),
      m("Base unit", "20", "2.75", "2", "1650"),
      m("Tall unit", "4", "7", "2", "1650"),
      l("Accessories(3Drawers & 1 Oilpullout)Dustbin & Detergent holder,Tandem drawers", "42500"),
      l("Civil works-Demolishing,Plumbing,Electrical,Depris disposing", "150000"),
      m("Granite-Mid varient", "35", "4.5", null, "750"),
      l("Gas pipe line heavy", "12500"),
      m("Upvc window-3 Track/Door", "4", "10", null, "450"),
    ],
  },
  {
    title: "Living",
    serial: 2,
    lines: [
      // Printed area 15, but 4 x 2 is 8.
      { ...m("Balcony-Seating area", "4", "2", "1.5", "1450"), quantity: "15" },
      m("Washing machine/basin", "4", "5", "1.5", "1450"),
      a("Falseceiling", "840", "165"),
      m("Tv unit", "10", "9.5", "1.5", "1350"),
      m("Pooja", "2.5", "7", "1.5", "1500"),
      a("Shoe rack", "12", "1350"),
      m("Passage unit", "6", "9.5", "1.5", "1500"),
      m("Foyer", "4.5", "9.5", "1.5", "1350"),
      l("Swing hooks", "8500"),
    ],
  },
  {
    title: "Master Bedroom (10*15)",
    serial: 3,
    lines: [
      m("Wardrobe", "7", "7", "2", "1500"),
      m("Loft", "10", "2.75", "0", "950"),
      m("Used cloth hanger", "2", "7", "0.75", "1250"),
      // Printed with measurements, one number, no rate and an amount of zero.
      {
        description: "Hydraulic COT",
        kind: "count",
        width: "6",
        height: "6.5",
        quantity: "1",
        unit: "no",
        rate: "0",
      },
      m("Side table & cupboard", "2", "5", "1.5", "1500"),
      m("Dressing mirror storage", "2", "7", null, "1500"),
      m("Tv unit/Ironing table", "3", "1", null, "1250"),
      m("Falseceiling", "15", "10", null, "165"),
    ],
  },
  {
    title: "Bedroom-2 (10*14)",
    serial: 4,
    lines: [
      m("Wardrobe", "7", "7", "2", "1500"),
      m("Loft", "10", "2.75", "0", "950"),
      m("Used cloth hanger", "2", "7", "0.75", "1250"),
      m("Side table", "2", "2", "2", "1500"),
      m("Seater side storage", "2", "5.5", "1.5", "1350"),
      m("Seater cum storage", "5", "2", "2", "1500"),
      m("Study unit", "5", "6", "2", "1500"),
      m("Falseceiling", "14", "10", null, "165"),
    ],
  },
  {
    title: "Bedroom-3 (10*12)",
    serial: 5,
    lines: [
      m("Wardrobe", "5", "7", "2", "1500"),
      m("Loft", "10", "2.75", "0", "950"),
      m("Side table", "2", "2", "2", "1500"),
      m("Study unit", "5", "6", null, "1500"),
      m("Seater side storage", "2", "5.5", "1.5", "1350"),
      m("Seater cum storage", "5", "2", null, "1500"),
      m("Falseceiling", "12", "10", null, "165"),
      // Printed area 8, but 4 x 4 is 16.
      { ...m("Bathroom-Vanity units-2nos", "4", "4", "1", "1650"), quantity: "8" },
    ],
  },
  {
    // The estimate prints these four as numbered items of their own, with one total for the group.
    title: "Miscellaneous",
    lines: [
      numbered(7, a("Invisible grill", "180", "255")),
      numbered(8, l("Curtain Rods-SS Rods", "7950", "7")),
      numbered(9, l('Cloth drier 7" -5tier', "9000", "2")),
      numbered(12, a("Birds net", "85", "45")),
    ],
  },
  {
    title: "Design and Logistics",
    lines: [
      numbered(10, l("Design(3D&2D)", "25000", "1")),
      numbered(11, l("Transport,Loading & Unloading,Packing & Cleaning", "25000", "1")),
    ],
  },
];

/** "60% main advance, 30% after dispatch of materials from the factory and balance 10% within 2 days ..." */
export const BLACKER_REFERENCE_SCHEDULE = [
  { label: "Main advance", percent: "60" },
  { label: "After dispatch of materials from the factory", percent: "30" },
  { label: "Within 2 days from the date of completion", percent: "10" },
];

/** The terms printed on the estimate, under the headings they are printed under. */
export const BLACKER_REFERENCE_TERMS = [
  { heading: "Taxes", items: ["GST 18% EXTRA as applicable."] },
  {
    heading: "Payment",
    items: [
      "60% main advance, 30% After dispatch of materials from the factory and balance 10% within 2 days from the date of completion.",
    ],
  },
  {
    heading: "Validity",
    items: ["15 days from the date of quotation (There may be increase in rate based on market price)."],
  },
  {
    heading: "Work Commencement",
    items: [
      "Work will commence only after finalising 100% design and specifications of all the item of works.",
      "Work will commence only after getting your written confirmation / purchase order / work order along with the advance.",
    ],
  },
  {
    heading: "Work Completion",
    items: [
      "Work will be completed within 20 working days (if we get permission to work from 9.00am and till 9.00pm) from the date of written confirmation order.",
      "Our count down will start only if the order started as per the points mentioned under “Work Commencement”",
      "Date of Handover is always calculated from the date of 1st payment or finalisation of drawings and specifications, whichever is later.",
    ],
  },
  {
    heading: "Scope",
    items: [
      "Prices includes the cost of materials and the installation",
      "Cost of Kitchen, Wardrobe and other Accessories will be charged EXTRA.",
      "Charges will be EXTRA for colour backer (internal laminate).",
      "Handle cost difference will be charged extra for the premium handles (Rate more than Rs.15 per inch).",
      "Granite , Electrical, civil and plumbing works if any, EXTRA",
      "Above quoted rates are only for screw connections, Charges will be EXTRA for Minifix and dowels connections.",
    ],
  },
  {
    heading: "Design",
    items: [
      "The design shall not be released for further process with any pending revisions or confirmations of specifications from the client's side.",
      "Panel thick more than 18mm will have a joint line in edge band visible on all the edges.",
      "Laminate joint line will be visible for faces/portions of furniture that exceed 8ft in length; the maximum length of plywood and laminate available, is only 8ft.",
      "Edge band of 2mm thickness comes only along external edges. All internal edges only come with a 0.5mm thick edge band.",
      "For modular furniture, cabinet back panel/draw bottom panel are always in 6mm thick, and other panels are 16mm thick. For the specifications of customised furniture, kindly refer the submitted drawings.",
    ],
  },
  {
    heading: "Transportation & Unloading",
    items: [
      "Transportation and unloading will always be customer's scope.",
      "Cost of travelling, accommodation and food will be charged EXTRA for outstation orders.",
    ],
  },
  {
    heading: "Basic Facility",
    items: [
      "Electrical Power Supply, Lifting Facilities (if required) at client scope.",
      "Permission for working hours (9 am - 9 pm) to be granted for the labourers to ensure timely completion of the project.",
      "Storage Room to be provided for storing the material & tools at site.",
      "Restroom facilities must be provided for the labourers at the site.",
    ],
  },
];

/** "Material details", as printed. */
export const BLACKER_REFERENCE_MATERIALS = [
  { label: "Kitchen Floor modul and vanity", value: "BWP grade Ply" },
  { label: "Kitchen wall modul and loft", value: "BWR grade Ply" },
  { label: "Living and bedroom areas", value: "MR grade Ply" },
  { label: "Hinge and TC", value: "EBCO soft close" },
  { label: "Hardware and Accessories", value: "EBCO" },
  { label: "External Laminate", value: "Merino/Virgo/Manilam" },
  { label: "Internal Laminate", value: "0.7mm Half White SF/Liner" },
  { label: "Edge banding", value: "Matt/Glossy" },
];

/**
 * The whole estimate as the content of a quote. The estimate is headed 216/4; the floor plan it was drawn from says
 * 213/4 (PRD 12.1), which is one of the things the warnings find.
 */
export const BLACKER_REFERENCE_QUOTE = {
  title: "Revised Estimate as per design",
  reference: "216/4",
  planReference: "213/4",
  rounding: "unit",
  schedule: BLACKER_REFERENCE_SCHEDULE,
  terms: BLACKER_REFERENCE_TERMS,
  materials: BLACKER_REFERENCE_MATERIALS,
  sections: BLACKER_REFERENCE_SECTIONS,
} satisfies Partial<QuoteContent>;

export const BLACKER_TEMPLATE_NAME = "Apartment interiors (3 BHK)";

/**
 * The reference estimate as a template: its rooms and items with their rates, without the measurements and areas of
 * that one home. A count stays (one cot, seven curtain rods); a lump sum keeps its amount as a starting point.
 */
export const BLACKER_TEMPLATE: QuoteTemplateContent = {
  sections: BLACKER_REFERENCE_SECTIONS.map((section) => ({
    title: section.title.replace(/\s*\(\d+\*\d+\)$/, ""), // "Master Bedroom (10*15)" is that home's room
    ...(section.serial === undefined ? {} : { serial: section.serial }),
    lines: section.lines.map((line): Line => ({
      description: line.description,
      kind: line.kind,
      ...(line.serial == null ? {} : { serial: line.serial }),
      ...(line.unit == null ? {} : { unit: line.unit }),
      ...(line.rate == null ? {} : { rate: line.rate }),
      ...(line.amount == null ? {} : { amount: line.amount }),
      ...(line.kind !== "measured" && line.quantity != null ? { quantity: line.quantity } : {}),
    })),
  })),
  schedule: BLACKER_REFERENCE_SCHEDULE,
  terms: BLACKER_REFERENCE_TERMS,
  materials: BLACKER_REFERENCE_MATERIALS,
};

/** Gives a workspace that has no quote template at all its first one. One that has its own is never touched. */
export async function seedBlackerQuoteTemplate(tx: TenantTx, tenantId: string): Promise<boolean> {
  if ((await tx.quote_templates.count({ where: { tenant_id: tenantId } })) > 0) return false;
  await createQuoteTemplate(tx, {
    tenantId,
    userId: null,
    name: BLACKER_TEMPLATE_NAME,
    content: BLACKER_TEMPLATE,
  });
  return true;
}

/**
 * Blacker's letterhead as its reference estimate prints it: the address, the phone and who signs, with a beige band
 * at the top and a brown one at the bottom read off the page (the exact colours are open question Q15). The e-mail
 * address and the website are left for Blacker to type in (no hostname is written into the code), and the logo is
 * not in the repository: until Blacker uploads one, the name is set in type.
 */
export const BLACKER_LETTERHEAD: LetterheadSettings = letterheadSchema.parse({
  bandColour: "#efe3d5",
  footerColour: "#7a4a2e",
  address: "#685, 2nd floor, Mosque complex, P.H.Road, Aminjikarai, Ch-29.",
  phone: "9884225678",
  signatoryName: "K.Kulasekaran",
  signatoryTitle: "Proprietor",
});

/** Gives a workspace that has set no letterhead Blacker's. One that has its own is never touched. */
export async function seedBlackerLetterhead(tx: TenantTx, tenantId: string): Promise<boolean> {
  const existing = await tx.tenant_settings.findFirst({
    where: { tenant_id: tenantId, key: LETTERHEAD_KEY },
    select: { id: true },
  });
  if (existing) return false;
  await tx.tenant_settings.create({
    data: { tenant_id: tenantId, key: LETTERHEAD_KEY, value: BLACKER_LETTERHEAD },
    select: { id: true },
  });
  return true;
}
