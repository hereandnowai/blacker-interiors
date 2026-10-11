import { z } from "zod";

/**
 * The design studio (PRD M4; Phase 3 S6). Pure data and validation shared by the database module, the API and
 * the web app. The lists must match the CHECK constraints of the design tables.
 */

/** The nine styles of the PRD, by name. A workspace's own pictures and boards come later (P3-Q5). */
export const DESIGN_STYLES = [
  "modern",
  "contemporary",
  "minimal",
  "scandinavian",
  "industrial",
  "indian_contemporary",
  "traditional",
  "luxury",
  "arabic_majlis",
] as const;
export type DesignStyle = (typeof DESIGN_STYLES)[number];

/**
 * A palette to start from for each style: five colours, from the lightest ground to the accent. They are a
 * starting point that the designer changes for the project, not a rule (P3-Q5).
 */
export const STYLE_PALETTES: Record<DesignStyle, readonly string[]> = {
  modern: ["#f5f5f2", "#d9d9d6", "#8c8c88", "#2f3437", "#c8553d"],
  contemporary: ["#f7f3ee", "#e2d8cc", "#a89f91", "#4a4e53", "#2f6f73"],
  minimal: ["#ffffff", "#f0efeb", "#d6d3cd", "#8a8780", "#1f1f1f"],
  scandinavian: ["#fbfaf7", "#e9e4dc", "#c9b79c", "#7d8a7a", "#3b4a54"],
  industrial: ["#e6e3de", "#a7a39c", "#6b6661", "#33302d", "#b5651d"],
  indian_contemporary: ["#fbf3e4", "#e8c9a0", "#b8693d", "#7a2e2e", "#1f5c4d"],
  traditional: ["#f6ecdc", "#d9b88f", "#8b5a2b", "#5a3620", "#7b1e1e"],
  luxury: ["#f8f5f0", "#d8cfc0", "#b08d57", "#3a3532", "#12303a"],
  arabic_majlis: ["#f9f1e3", "#e3c58f", "#b07d3c", "#6e1f2b", "#1c4b5a"],
};

/** How far the budget goes: it steers what the designer picks, and later the range of the first estimate. */
export const BUDGET_TIERS = ["essential", "standard", "premium"] as const;
export type BudgetTier = (typeof BUDGET_TIERS)[number];

/** A draft is worked on; in review it waits for someone who may approve it; approved, it can go to the client. */
/** Where a picture of a design came from: uploaded, taken from the 3D view, or rendered by the app. */
export const DESIGN_PICTURE_SOURCES = ["upload", "view", "render"] as const;
export type DesignPictureSource = (typeof DESIGN_PICTURE_SOURCES)[number];
/** How many pictures a design carries (the reference deck has 23; PV-Q7). */
export const DESIGN_PICTURES_MAX = 40;
export const DESIGN_PICTURE_TITLE_MAX = 120;

export const DESIGN_STATUSES = ["draft", "in_review", "approved"] as const;
export type DesignStatus = (typeof DESIGN_STATUSES)[number];

/** What is chosen room by room, besides the modules (PRD M4). Each is a few words of the designer's. */
export const ROOM_ASPECTS = ["finishes", "lighting", "ceiling", "flooring", "walls"] as const;
export type RoomAspect = (typeof ROOM_ASPECTS)[number];

export const DESIGN_ROOMS_MAX = 60;
export const DESIGN_ITEMS_MAX = 60;
export const PALETTE_MAX = 8;

const text = (max: number) => z.string().trim().min(1).max(max);
const clearable = (max: number) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), text(max).nullable()).optional();
/** A colour as the web writes it: a hash and six hexadecimal digits, kept in lower case. */
const colour = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/)
  .transform((v) => v.toLowerCase());
/** A length as it is typed: read by the API in the workspace's own unit (10'6", 3.2 m, or a bare number). */
const typedLength = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? null : v),
  z.string().trim().max(40).nullable(),
);
const quantity = z
  .string()
  .trim()
  .regex(/^\d{1,6}(\.\d{1,3})?$/)
  .refine((v) => Number(v) > 0, { message: "A quantity is above nothing" });

/** How far a piece on the floor is turned: a quarter turn at a time, the way a clock turns on the plan. */
export const QUARTER_TURNS = [0, 90, 180, 270] as const;
const quarterTurn = z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]);

/**
 * What a line of a design is built like in the 3D view and in a render (the same list as `SHAPE_KINDS` of
 * `@designos/floorplan`, which builds each from its parts; the API checks that the two agree).
 */
export const DESIGN_ITEM_KINDS = [
  "box",
  "wardrobe",
  "loft",
  "base_unit",
  "wall_unit",
  "tall_unit",
  "tv_unit",
  "shoe_rack",
  "crockery_unit",
  "study_table",
  "cot",
  "panel",
  "sofa",
  "table",
  "chair",
  "rug",
] as const;
export type DesignItemKind = (typeof DESIGN_ITEM_KINDS)[number];

/** A module or another catalogue item in a room: what it is, how large, and how many. */
export const designItemSchema = z
  .object({
    catalogItemId: z.uuid().nullable().optional(),
    description: text(300),
    width: typedLength.optional(),
    height: typedLength.optional(),
    depth: typedLength.optional(),
    quantity: quantity.default("1"),
    /** Where it stands: the wall of its room (by the wall's id in the floor plan) and how far from the corner. */
    wallKey: z.preprocess(
      (v) => (typeof v === "string" && v.trim() === "" ? null : v),
      z.string().trim().min(1).max(64).nullable().optional(),
    ),
    fromCorner: typedLength.optional(),
    /**
     * Or free on the floor of its room: where its middle is, across and down from the top left corner of the
     * room's own box on the plan, and how far it is turned. A line that says both stands on the floor.
     */
    floor: z
      .object({ x: z.string().trim().max(40), y: z.string().trim().max(40), turn: quarterTurn })
      .strict()
      .nullable()
      .optional(),
    /** How it is built, how far its foot is from the floor (nothing typed: what is usual for its kind), its colour. */
    kind: z.enum(DESIGN_ITEM_KINDS).default("box"),
    fromFloor: typedLength.optional(),
    finish: z.preprocess(
      (v) => (typeof v === "string" && v.trim() === "" ? null : v),
      colour.nullable().optional(),
    ),
  })
  .strict();
export type DesignItemInput = z.infer<typeof designItemSchema>;

export const designRoomSchema = z
  .object({
    /** The room's id in the floor plan the design stands on, when it came from there. */
    roomKey: z.string().trim().min(1).max(64).nullable().optional(),
    name: text(120),
    type: z.string().trim().min(1).max(40).default("other"),
    finishes: clearable(500),
    lighting: clearable(500),
    ceiling: clearable(500),
    flooring: clearable(500),
    walls: clearable(500),
    notes: clearable(1000),
    items: z.array(designItemSchema).max(DESIGN_ITEMS_MAX).default([]),
  })
  .strict();
export type DesignRoomInput = z.infer<typeof designRoomSchema>;

/** A new design: its name and, if there is one, the floor plan it stands on (its rooms are taken over). */
export const createDesignSchema = z
  .object({
    name: text(120),
    floorPlanId: z.uuid().nullable().optional(),
    /**
     * Start with a first furnishing: every room of the plan gets what a room of its kind usually gets, placed
     * by rule where it fits (PRD 8, step 5). Needs a floor plan. The look and the budget may be said at once.
     */
    furnish: z.boolean().default(false),
    style: z.enum(DESIGN_STYLES).nullable().optional(),
    budgetTier: z.enum(BUDGET_TIERS).optional(),
  })
  .strict()
  .refine((v) => !v.furnish || Boolean(v.floorPlanId), {
    message: "A furnishing needs a floor plan",
    path: ["floorPlanId"],
  });

/** A design written again as a whole: what the studio's page saves. */
export const saveDesignSchema = z
  .object({
    name: text(120),
    style: z.enum(DESIGN_STYLES).nullable().optional(),
    budgetTier: z.enum(BUDGET_TIERS).default("standard"),
    palette: z.array(colour).max(PALETTE_MAX).default([]),
    brief: clearable(2000),
    rooms: z.array(designRoomSchema).max(DESIGN_ROOMS_MAX).default([]),
  })
  .strict();
export type SaveDesignInput = z.infer<typeof saveDesignSchema>;

/**
 * The pictures of a design as a list: their order, what each is called on its page of the deck (the room's name,
 * in the firm's words) and whether it goes into the deck. The list names every picture of the design once.
 */
export const arrangeDesignPicturesSchema = z
  .object({
    pictures: z
      .array(
        z
          .object({
            id: z.uuid(),
            title: z.string().trim().min(1).max(DESIGN_PICTURE_TITLE_MAX),
            inDeck: z.boolean(),
          })
          .strict(),
      )
      .max(DESIGN_PICTURES_MAX),
  })
  .strict();
export type ArrangeDesignPicturesInput = z.infer<typeof arrangeDesignPicturesSchema>;

/**
 * Where lines of a design stand, as the 3D view saves them: each line by its room's and its own place in the
 * design's order, the wall it stands against (by the wall's id in the floor plan) and how far from the corner in
 * whole micrometres; no wall means that it stands nowhere.
 */
export const placeDesignItemsSchema = z
  .object({
    places: z
      .array(
        z
          .object({
            room: z.number().int().min(0).max(DESIGN_ROOMS_MAX),
            item: z.number().int().min(0).max(DESIGN_ITEMS_MAX),
            wallKey: z.string().trim().min(1).max(64).nullable(),
            fromCornerUm: z.number().int().min(0).max(100_000_000).nullable(),
            /** On the floor instead: its middle from the room's corner, and its turn. It wins over a wall. */
            floor: z
              .object({
                xUm: z.number().int().min(0).max(100_000_000),
                yUm: z.number().int().min(0).max(100_000_000),
                turnDeg: quarterTurn,
              })
              .strict()
              .nullable()
              .optional(),
          })
          .strict(),
      )
      .min(1)
      .max(500),
  })
  .strict();
export type PlaceDesignItemsInput = z.infer<typeof placeDesignItemsSchema>;

/** How carefully a render is made: a quick draft, or the final picture (PV-Q2). */
export const RENDER_QUALITIES = ["draft", "final"] as const;
export type RenderQuality = (typeof RENDER_QUALITIES)[number];
const metres = z.number().min(-1_000).max(1_000);
const scenePoint = z.object({ x: metres, y: metres, z: metres }).strict();
/**
 * A render that is asked for: where the eye is and what it looks at, in the scene's own metres, how wide it
 * sees, what the picture's sheet is called, and how carefully it is made.
 */
export const requestRenderSchema = z
  .object({
    title: z.string().trim().min(1).max(DESIGN_PICTURE_TITLE_MAX),
    quality: z.enum(RENDER_QUALITIES).default("draft"),
    camera: z.object({ from: scenePoint, to: scenePoint, fovDeg: z.number().min(10).max(120) }).strict(),
  })
  .strict();
export type RequestRenderInput = z.infer<typeof requestRenderSchema>;

/** Why a design is sent back from review. */
export const designSendBackSchema = z.object({ note: text(1000) }).strict();

/**
 * What may be done to a design in a state, by what a person may do: a draft is saved, submitted and deleted by
 * whoever writes designs; in review it is approved or sent back by whoever reviews; approved, it is opened
 * again (as the next version) by whoever reviews.
 */
export type DesignStep = "save" | "submit" | "delete" | "approve" | "send_back" | "reopen";
export function designSteps(status: DesignStatus, can: { write: boolean; review: boolean }): DesignStep[] {
  if (status === "draft") return can.write ? ["save", "submit", "delete"] : [];
  if (status === "in_review") return can.review ? ["approve", "send_back"] : [];
  return can.review ? ["reopen"] : [];
}

/**
 * What is sent when the designer asks AI to suggest the words for a room (Phase 3 S13): the room as it stands in
 * the form, saved or not. Nothing about money is ever part of it.
 */
export const suggestRoomWordsSchema = z
  .object({
    room: z.string().trim().min(1).max(120),
    roomType: z.string().trim().min(1).max(40),
    style: z.enum(DESIGN_STYLES).nullable().default(null),
    /** The few words chosen for the room: finishes, lighting, ceiling, flooring, walls. */
    chosen: z
      .object({
        finishes: z.string().trim().max(500).optional(),
        lighting: z.string().trim().max(500).optional(),
        ceiling: z.string().trim().max(500).optional(),
        flooring: z.string().trim().max(500).optional(),
        walls: z.string().trim().max(500).optional(),
      })
      .strict()
      .default({}),
    /** What goes into the room, by description. */
    items: z.array(z.string().trim().min(1).max(300)).max(40).default([]),
    notes: z.string().trim().max(1000).default(""),
    /** The language to write in. */
    locale: z.enum(["en", "ta", "hi", "ar"]),
  })
  .strict();
export type SuggestRoomWordsInput = z.infer<typeof suggestRoomWordsSchema>;
