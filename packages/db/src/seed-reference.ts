import {
  contractDocumentSchema,
  LETTERHEAD_KEY,
  letterheadSchema,
  type ContractDocumentContent,
  type LetterheadSettings,
  type QuoteContent,
  type QuoteLineContent,
  type QuoteTemplateContent,
} from "@designos/config";
import type { TenantTx } from "./client.js";
import { createContractTemplate } from "./contract-templates.js";
import { createQuoteTemplate } from "./quote-templates.js";
import { createQuote, nextQuoteSequence, saveQuoteVersion, type StoredLine } from "./quotes.js";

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
 * A short, plain wording for a contract of interior works, as a place to start from. It is sample text, not legal
 * advice and not Blacker's own terms (plan question P4-Q14): the workspace replaces it with what its lawyer agrees.
 * It names only merge fields that every contract can fill in.
 */
export const STARTER_CONTRACT_TEMPLATE_NAME = "Interior works agreement (sample wording)";
export const STARTER_CONTRACT_TEMPLATE: ContractDocumentContent = contractDocumentSchema.parse({
  sections: [
    {
      heading: "Parties",
      clauses: [
        'This agreement, number {{contract.number}}, is made on {{contract.date}} between {{workspace.name}} ("the Company") and {{client.name}} ("the Client") for the project {{project.name}}.',
      ],
    },
    {
      heading: "Scope of work",
      clauses: [
        "The Company will carry out the works described in quote {{quote.number}}, which forms part of this agreement.",
        "Work that is not described in the quote is not part of this agreement.",
      ],
    },
    {
      heading: "Price",
      clauses: [
        "The price for the works is {{contract.total}} ({{contract.total_words}}), made up as shown under the value of this agreement.",
      ],
    },
    {
      heading: "Payment",
      clauses: ["The Client pays the price in the parts and at the times set out in the payment schedule."],
    },
    {
      heading: "Changes",
      clauses: [
        "A change to the works or to the price is agreed in writing, as a change order, before the changed work is done.",
      ],
    },
  ],
});

/** Gives a workspace that has no contract template at all the sample wording. One that has its own is never touched. */
export async function seedStarterContractTemplate(tx: TenantTx, tenantId: string): Promise<boolean> {
  if ((await tx.contract_templates.count({ where: { tenant_id: tenantId } })) > 0) return false;
  await createContractTemplate(tx, {
    tenantId,
    userId: null,
    name: STARTER_CONTRACT_TEMPLATE_NAME,
    content: STARTER_CONTRACT_TEMPLATE,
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

/** Feet as typed on the estimate ("2.75") to millimetres as the database keeps them ("838.200"); exact. */
export function feetToMillimetres(feet: string): string {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(feet);
  if (!match) throw new Error(`Not a measurement in feet: "${feet}"`);
  // Hundredths of a foot times 3.048 mm, counted in micrometres so that nothing is rounded.
  const micrometres = BigInt(`${match[1] ?? "0"}${(match[2] ?? "").padEnd(2, "0")}`) * 3048n;
  const text = micrometres.toString().padStart(4, "0");
  return `${text.slice(0, -3)}.${text.slice(-3)}`;
}

/** Rupees as typed ("1450", "57712.5") to paise. */
const paise = (rupees: string): number => {
  const [whole = "0", fraction = ""] = rupees.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0").slice(0, 2));
};

export const BLACKER_REFERENCE_PROJECT = "Sample apartment (reference estimate 216/4)";

/**
 * What the engine makes of the reference estimate with Blacker's tax profile (GST 18% on top, rounding to the
 * rupee), kept on the seeded version for lists. An API test reads the seeded quote back through the engine and
 * fails if these three ever stop being what it works out.
 */
export const BLACKER_REFERENCE_TOTALS = {
  /** 18,03,362.50: the total before tax, as printed. */
  totalMinor: 180336250,
  /** 21,27,968: with CGST and SGST at 9% each, rounded to the rupee. */
  payableMinor: 212796800,
  /** Every warning PRD 12.1 lists. */
  warningCount: 9,
} as const;

/**
 * Gives a workspace that has no quote at all the reference estimate as a draft quote on a sample project, so that
 * its figures and its warnings can be seen on screen (PRD 12.1). The client is a made-up one: the estimate's real
 * recipient is not copied into seed data. A workspace that has quotes of its own is never touched.
 */
export async function seedBlackerReferenceQuote(tx: TenantTx, tenantId: string): Promise<boolean> {
  if ((await tx.quotes.count({ where: { tenant_id: tenantId } })) > 0) return false;
  const client = await tx.clients.create({
    data: { tenant_id: tenantId, name: "Sample client", kind: "individual" },
    select: { id: true },
  });
  const project = await tx.projects.create({
    data: { tenant_id: tenantId, client_id: client.id, name: BLACKER_REFERENCE_PROJECT },
    select: { id: true },
  });
  const sequence = await nextQuoteSequence(tx, tenantId, 2026);
  const made = await createQuote(tx, {
    tenantId,
    userId: null,
    projectId: project.id,
    number: `Q-2026-${String(sequence).padStart(4, "0")}`,
    title: BLACKER_REFERENCE_QUOTE.title,
    currency: "INR",
    lengthUnit: "ft",
    areaUnit: "sqft",
    header: {
      issueDate: "2026-10-01",
      validUntil: "2026-10-16",
      rounding: "unit",
      tax: {
        regime: "in-gst",
        pricesIncludeTax: false,
        defaultRate: "18",
        supplierState: "TN",
        placeOfSupply: "TN",
      },
      discount: null,
      schedule: BLACKER_REFERENCE_SCHEDULE,
      terms: BLACKER_REFERENCE_TERMS,
      materials: BLACKER_REFERENCE_MATERIALS,
      reference: BLACKER_REFERENCE_QUOTE.reference,
      planReference: BLACKER_REFERENCE_QUOTE.planReference,
      notes: null,
    },
  });
  const mm = (feet: string | null | undefined): string | null =>
    feet == null ? null : feetToMillimetres(feet);
  await saveQuoteVersion(tx, {
    tenantId,
    userId: null,
    versionId: made.versionId,
    header: {
      issueDate: "2026-10-01",
      validUntil: "2026-10-16",
      rounding: "unit",
      tax: {
        regime: "in-gst",
        pricesIncludeTax: false,
        defaultRate: "18",
        supplierState: "TN",
        placeOfSupply: "TN",
      },
      discount: null,
      schedule: BLACKER_REFERENCE_SCHEDULE,
      terms: BLACKER_REFERENCE_TERMS,
      materials: BLACKER_REFERENCE_MATERIALS,
      reference: BLACKER_REFERENCE_QUOTE.reference,
      planReference: BLACKER_REFERENCE_QUOTE.planReference,
      notes: null,
    },
    sections: BLACKER_REFERENCE_SECTIONS.map((section) => ({
      serial: section.serial ?? null,
      title: section.title,
      discount: null,
      lines: section.lines.map((line): StoredLine => ({
        serial: line.serial ?? null,
        description: line.description,
        kind: line.kind,
        widthMm: mm(line.width),
        heightMm: mm(line.height),
        depthMm: mm(line.depth),
        measure: null,
        quantity: line.quantity ?? null,
        unit: line.unit ?? null,
        rateMinor: line.rate == null ? null : paise(line.rate),
        amountMinor: line.amount == null ? null : paise(line.amount),
        formula: null,
        discount: null,
        taxCode: null,
        catalogItemId: null,
        costMinor: null,
      })),
    })),
    totals: BLACKER_REFERENCE_TOTALS,
  });
  return true;
}
