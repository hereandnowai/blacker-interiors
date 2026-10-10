import type { LineInput, QuoteInput, SectionInput } from "../../src/index.js";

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
