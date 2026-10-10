import type { Room } from "../../src/index.js";

/**
 * The reference floor plan (`reference/WhatsApp Image 2026-10-03 at 22.20.58.jpeg`; PRD 11, Phase 3 exit),
 * digitised by hand as a room list: each room with the size the drawing states, as it is written there. Its
 * title block says "213/4", "3 Bed+3 Toi", "1715 sft." (the saleable area, which is more than the rooms add up
 * to). Two spaces carry a size but no name on the drawing; they are named here by what they are. The picture is
 * small (552 x 424), and the first toilet's width reads as 6'0" but may be 5'0": plan question P3-Q15.
 */
export const REFERENCE_TITLE_BLOCK = { planRef: "213/4", bhk: "3 Bed+3 Toi", statedAreaText: "1715 sft." };

export const REFERENCE_ROOMS: { name: string; type: Room["type"]; stated: string; sqft: string }[] = [
  { name: "Balcony", type: "balcony", stated: `10'9"x4'`, sqft: "43.00" },
  { name: "Wash", type: "utility", stated: `9'9"x3'6"`, sqft: "34.13" },
  { name: "Bed room", type: "bedroom", stated: `10'0"x12'0"`, sqft: "120.00" },
  { name: "Dining", type: "dining", stated: `10'x9'4.5"`, sqft: "93.75" },
  { name: "Kitchen", type: "kitchen", stated: `9'0"x9'6"`, sqft: "85.50" },
  { name: "Toilet", type: "toilet", stated: `6'0"x9'0"`, sqft: "54.00" },
  { name: "Bed room", type: "bedroom", stated: `10'0"x15'0"`, sqft: "150.00" },
  { name: "Bal", type: "balcony", stated: `9'9"x3'3"`, sqft: "31.69" },
  { name: "Passage", type: "passage", stated: `13'4.5"x4'0"`, sqft: "53.50" },
  { name: "OTS", type: "ots", stated: `5'0"x7'3"`, sqft: "36.25" },
  { name: "Toilet", type: "toilet", stated: `5'1.5"x8'`, sqft: "41.00" },
  { name: "Living", type: "living", stated: `11'6"x14'4.5"`, sqft: "165.31" },
  { name: "Entrance", type: "foyer", stated: `11'3"x4'7.5"`, sqft: "52.03" },
  { name: "Toilet", type: "toilet", stated: `9'0"x5'0"`, sqft: "45.00" },
  { name: "Bed room", type: "bedroom", stated: `14'0"x10'0"`, sqft: "140.00" },
];
/** The rooms added up: 1,145.15625 sq.ft. */
export const REFERENCE_TOTAL_SQFT = "1145.16";
