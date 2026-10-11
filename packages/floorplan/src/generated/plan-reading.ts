// GENERATED from schema/plan-reading.schema.json by scripts/generate.mjs. Do not edit: change the schema and run
// `pnpm --filter @designos/floorplan run generate`.
import { z } from "zod";

/** The JSON Schema itself, for prompts and for other languages. */
export const planReadingJsonSchema = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://designos.invalid/schema/plan-reading.schema.json",
  "title": "PlanReading",
  "description": "What was read from a floor plan's picture: its rooms, as the drawing names and sizes them. A person checks it before it becomes a plan.",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "rooms"
  ],
  "properties": {
    "rooms": {
      "type": "array",
      "minItems": 1,
      "maxItems": 60,
      "items": {
        "$ref": "#/$defs/ReadRoom"
      }
    },
    "unit": {
      "description": "The unit the drawing's sizes are written in, when the drawing says or shows it.",
      "enum": [
        "ft",
        "m",
        "cm",
        "mm",
        "unknown"
      ]
    }
  },
  "$defs": {
    "ReadRoom": {
      "description": "One room as it is lettered on the drawing.",
      "type": "object",
      "additionalProperties": false,
      "required": [
        "name",
        "type",
        "sure"
      ],
      "properties": {
        "name": {
          "description": "The room's name as written.",
          "type": "string",
          "minLength": 1,
          "maxLength": 60
        },
        "type": {
          "description": "The kind of room.",
          "enum": [
            "living",
            "dining",
            "kitchen",
            "bedroom",
            "master_bedroom",
            "toilet",
            "balcony",
            "utility",
            "pooja",
            "study",
            "foyer",
            "passage",
            "ots",
            "other"
          ]
        },
        "width": {
          "description": "The first of the room's two sizes, exactly as written on the drawing, with its unit marks.",
          "type": "string",
          "minLength": 1,
          "maxLength": 30
        },
        "length": {
          "description": "The second of the room's two sizes, exactly as written on the drawing.",
          "type": "string",
          "minLength": 1,
          "maxLength": 30
        },
        "sure": {
          "description": "False when the name or a size was hard to read, or was worked out rather than read.",
          "type": "boolean"
        }
      }
    }
  }
} as const;

/** One room as it is lettered on the drawing. */
export const readRoomSchema = z
  .object({
    /** The room's name as written. */
    "name": z.string().min(1).max(60),
    /** The kind of room. */
    "type": z.enum(["living","dining","kitchen","bedroom","master_bedroom","toilet","balcony","utility","pooja","study","foyer","passage","ots","other"]),
    /** The first of the room's two sizes, exactly as written on the drawing, with its unit marks. */
    "width": z.string().min(1).max(30).optional(),
    /** The second of the room's two sizes, exactly as written on the drawing. */
    "length": z.string().min(1).max(30).optional(),
    /** False when the name or a size was hard to read, or was worked out rather than read. */
    "sure": z.boolean(),
  })
  .strict();
export type ReadRoom = z.infer<typeof readRoomSchema>;

/** What was read from a floor plan's picture: its rooms, as the drawing names and sizes them. A person checks it before it becomes a plan. */
export const planReadingSchema = z
  .object({
    "rooms": z.array(readRoomSchema).min(1).max(60),
    /** The unit the drawing's sizes are written in, when the drawing says or shows it. */
    "unit": z.enum(["ft","m","cm","mm","unknown"]).optional(),
  })
  .strict();
export type PlanReading = z.infer<typeof planReadingSchema>;
