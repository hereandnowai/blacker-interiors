import {
  convertArea,
  dec,
  type LineInput,
  type QuoteInput,
  type SectionInput,
  type WarningOptions,
} from "../../src/index.js";

/**
 * The reference estimate (PRD 12.1; `reference/`, "Revised Estimate as per design", 216/4, dated 1.10.2026), typed in
 * exactly as it is printed: measurements in feet, areas in square feet, rupees. Where the printed area differs from
 * what the measurements give, the printed one is kept as the stated quantity, because that is what the printed
 * amount was worked out from; the warnings are there to catch it.
 */
let next = 0;
const id = (): string => `line-${String(++next).padStart(2, "0")}`;

/** A measured line: width, height and (for the record) depth in feet, priced per square foot. */
const m = (
  description: string,
  width: string,
  height: string,
  depth: string | null,
  rate: string,
): LineInput => ({
  id: id(),
  description,
  kind: "measured",
  width,
  height,
  ...(depth === null ? {} : { depth }),
  unit: "sqft",
  rate,
});
/** An area stated without measurements, priced per square foot. */
const a = (description: string, quantity: string, rate: string): LineInput => ({
  id: id(),
  description,
  kind: "measured",
  quantity,
  unit: "sqft",
  rate,
});
/** A lump sum, with the count printed next to it when there is one. */
const l = (description: string, amount: string, quantity?: string): LineInput => ({
  id: id(),
  description,
  kind: "lump_sum",
  amount,
  ...(quantity === undefined ? {} : { quantity, unit: "no" }),
});
const numbered = (serial: number, line: LineInput): LineInput => ({ ...line, serial });

const sections: SectionInput[] = [
  {
    id: "kitchen",
    serial: 1,
    title: "Kitchen",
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
    id: "living",
    serial: 2,
    title: "Living",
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
    id: "master-bedroom",
    serial: 3,
    title: "Master Bedroom (10*15)",
    lines: [
      m("Wardrobe", "7", "7", "2", "1500"),
      m("Loft", "10", "2.75", "0", "950"),
      m("Used cloth hanger", "2", "7", "0.75", "1250"),
      // Printed with measurements, one number, no rate and an amount of zero.
      {
        id: id(),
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
    id: "bedroom-2",
    serial: 4,
    title: "Bedroom-2 (10*14)",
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
    id: "bedroom-3",
    serial: 5,
    title: "Bedroom-3 (10*12)",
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
    id: "misc",
    title: "Miscellaneous",
    lines: [
      numbered(7, a("Invisible grill", "180", "255")),
      numbered(8, l("Curtain Rods-SS Rods", "7950", "7")),
      numbered(9, l('Cloth drier 7" -5tier', "9000", "2")),
      numbered(12, a("Birds net", "85", "45")),
    ],
  },
  {
    id: "design-and-logistics",
    title: "Design and Logistics",
    lines: [
      numbered(10, l("Design(3D&2D)", "25000", "1")),
      numbered(11, l("Transport,Loading & Unloading,Packing & Cleaning", "25000", "1")),
    ],
  },
];

export const BLACKER_216_4: QuoteInput = {
  currency: "INR",
  lengthUnit: "ft",
  areaUnit: "sqft",
  quantityPrecision: 2,
  sections,
  rounding: { to: "unit" },
  // "60% main advance, 30% after dispatch of materials from the factory and balance 10% within 2 days from the
  // date of completion."
  schedule: [
    { id: "advance", percent: "60" },
    { id: "dispatch", percent: "30" },
    { id: "completion", percent: "10" },
  ],
};

/** PRD 12.1, in rupees with two decimals. */
export const BLACKER_216_4_EXPECTED = {
  sectionTotals: {
    kitchen: "579750.00",
    living: "511762.50",
    "master-bedroom": "181625.00",
    "bedroom-2": "221075.00",
    "bedroom-3": "192475.00",
    misc: "66675.00",
    "design-and-logistics": "50000.00",
  },
  grandTotal: "1803362.50",
  rounded: "1803363.00",
  roundingDifference: "0.50",
  /** 60 / 30 / 10 of the rounded total. */
  schedule: { advance: "1082017.80", dispatch: "541008.90", completion: "180336.30" },
} as const;

/** The terms printed on the estimate, bullet by bullet. */
export const BLACKER_216_4_TERMS: readonly string[] = [
  "GST 18% EXTRA as applicable.",
  "60% main advance, 30% After dispatch of materials from the factory and balance 10% within 2 days from the date of completion.",
  "15 days from the date of quotation (There may be increase in rate based on market price).",
  "Work will commence only after finalising 100% design and specifications of all the item of works.",
  "Work will commence only after getting your written confirmation / purchase order / work order along with the advance.",
  "Work will be completed within 20 working days (if we get permission to work from 9.00am and till 9.00pm) from the date of written confirmation order.",
  "Our count down will start only if the order started as per the points mentioned under \u201cWork Commencement\u201d",
  "Date of Handover is always calculated from the date of 1st payment or finalisation of drawings and specifications, whichever is later.",
  "Prices includes the cost of materials and the installation",
  "Cost of Kitchen, Wardrobe and other Accessories will be charged EXTRA.",
  "Charges will be EXTRA for colour backer (internal laminate).",
  "Handle cost difference will be charged extra for the premium handles (Rate more than Rs.15 per inch).",
  "Granite , Electrical, civil and plumbing works if any, EXTRA",
  "Above quoted rates are only for screw connections, Charges will be EXTRA for Minifix and dowels connections.",
  "The design shall not be released for further process with any pending revisions or confirmations of specifications from the client's side.",
  "Panel thick more than 18mm will have a joint line in edge band visible on all the edges.",
  "Laminate joint line will be visible for faces/portions of furniture that exceed 8ft in length; the maximum length of plywood and laminate available, is only 8ft.",
  "Edge band of 2mm thickness comes only along external edges. All internal edges only come with a 0.5mm thick edge band.",
  "For modular furniture, cabinet back panel/draw bottom panel are always in 6mm thick, and other panels are 16mm thick. For the specifications of customised furniture, kindly refer the submitted drawings.",
  "Transportation and unloading will always be customer's scope.",
  "Cost of travelling, accommodation and food will be charged EXTRA for outstation orders.",
  "Electrical Power Supply, Lifting Facilities (if required) at client scope.",
  "Permission for working hours (9 am - 9 pm) to be granted for the labourers to ensure timely completion of the project.",
  "Storage Room to be provided for storing the material & tools at site.",
  "Restroom facilities must be provided for the labourers at the site.",
];

/** The estimate is headed 216/4; the floor plan it was drawn from says 213/4 (PRD 12.1). */
export const BLACKER_216_4_WARNING_OPTIONS: WarningOptions = {
  terms: BLACKER_216_4_TERMS,
  quoteReference: "216/4",
  planReference: "213/4",
};

const lineId = (section: string, description: string): string =>
  sections.find((s) => s.id === section)?.lines.find((l) => l.description === description)?.id ?? "";

/** Every warning PRD 12.1 lists, and no other. */
export const BLACKER_216_4_EXPECTED_WARNINGS = [
  { code: "area_mismatch", lineId: lineId("living", "Balcony-Seating area"), measured: "8", stated: "15" },
  {
    code: "area_mismatch",
    lineId: lineId("bedroom-3", "Bathroom-Vanity units-2nos"),
    measured: "16",
    stated: "8",
  },
  { code: "zero_amount", lineId: lineId("master-bedroom", "Hydraulic COT") },
  { code: "serial_gap", missing: [6] },
  { code: "serial_order", serial: 12, before: 10 },
  {
    code: "term_conflict",
    lineId: lineId("kitchen", "Civil works-Demolishing,Plumbing,Electrical,Depris disposing"),
    keywords: ["civil", "electrical", "plumbing"],
    term: "Granite , Electrical, civil and plumbing works if any, EXTRA",
  },
  {
    code: "term_conflict",
    lineId: lineId("kitchen", "Granite-Mid varient"),
    keywords: ["granite"],
    term: "Granite , Electrical, civil and plumbing works if any, EXTRA",
  },
  {
    code: "term_conflict",
    lineId: lineId("design-and-logistics", "Transport,Loading & Unloading,Packing & Cleaning"),
    keywords: ["transport", "unloading"],
    term: "Transportation and unloading will always be customer's scope.",
  },
  { code: "reference_mismatch", quote: "216/4", plan: "213/4" },
] as const;

/**
 * The same estimate for the UAE workspace (PRD 12.1, plan question P2-Q1): the same rooms and measurements, areas
 * in square metres, dirhams, 5% VAT on top, no rounding of the total. Each rate is converted from rupees per square
 * foot to dirhams per square metre at a rate fixed here, and each lump sum from rupees to dirhams, rounded to the
 * fils; a stated area is converted to square metres. This conversion is the fixture's, not the engine's: a real
 * UAE quote takes its rates from the UAE workspace's own price list.
 */
export const UAE_FX = "0.044"; // dirhams for one rupee, fixed for the test
const SQM_PER_SQFT = dec("0.09290304");
const toAed = (rupees: string): string => dec(rupees).mul(dec(UAE_FX)).round(2).toString();
const toAedPerSqm = (rupeesPerSqft: string): string =>
  dec(rupeesPerSqft).mul(dec(UAE_FX)).div(SQM_PER_SQFT, 2).toString();

export const UAE_216_4: QuoteInput = {
  currency: "AED",
  lengthUnit: "ft",
  areaUnit: "sqm",
  quantityPrecision: 2,
  sections: sections.map((section) => ({
    ...section,
    lines: section.lines.map((line): LineInput => {
      const perArea = line.unit === "sqft";
      return {
        ...line,
        ...(perArea ? { unit: "sqm" } : {}),
        ...(perArea && line.quantity !== undefined
          ? { quantity: convertArea(line.quantity, "sqft", "sqm").toString() }
          : {}),
        ...(line.rate !== undefined ? { rate: perArea ? toAedPerSqm(line.rate) : toAed(line.rate) } : {}),
        ...(line.amount !== undefined ? { amount: toAed(line.amount) } : {}),
      };
    }),
  })),
  rounding: { to: "none" },
  tax: { regime: "ae-vat", pricesIncludeTax: false, defaultRate: "5" },
  schedule: BLACKER_216_4.schedule ?? [],
};

/**
 * Worked out by hand-written exact decimal arithmetic outside the engine (a Python `Decimal` script following the
 * definition above line by line), so that the engine is checked against something other than itself.
 */
export const UAE_216_4_EXPECTED = {
  sectionTotals: {
    kitchen: "25505.52",
    living: "22521.73",
    "master-bedroom": "7988.78",
    "bedroom-2": "9723.88",
    "bedroom-3": "8463.63",
    misc: "2933.42",
    "design-and-logistics": "2200.00",
  },
  total: "79336.96",
  vat: "3966.85",
  payable: "83303.81",
  schedule: { advance: "49982.29", dispatch: "24991.14", completion: "8330.38" },
  /** A few lines spelled out: the area in square metres, the rate in dirhams per square metre, the amount. */
  samples: {
    Loft: ["6.64", "449.93", "2987.54"],
    "Wall unit": ["2.32", "639.38", "1483.36"],
    "Base unit": ["5.11", "781.46", "3993.26"],
    "Tall unit": ["2.6", "781.46", "2031.80"],
  },
} as const;
