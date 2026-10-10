// GENERATED from schema/floorplan.schema.json by scripts/generate.mjs. Do not edit: change the schema and run
// `pnpm --filter @designos/floorplan run generate`.
import { z } from "zod";

/** The JSON Schema itself, for prompts and for other languages. */
export const floorPlanJsonSchema = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "floorplan.schema.json",
  "title": "FloorPlan",
  "description": "A floor plan (ADR-0005). All lengths are whole micrometres; the origin is the top left corner and y grows downwards, as on a picture; angles are in degrees.",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "schemaVersion",
    "id",
    "units",
    "source",
    "scale",
    "levels",
    "verification"
  ],
  "properties": {
    "schemaVersion": {
      "const": 1
    },
    "id": {
      "type": "string",
      "format": "uuid"
    },
    "units": {
      "const": "um"
    },
    "source": {
      "$ref": "#/$defs/Source"
    },
    "titleBlock": {
      "$ref": "#/$defs/TitleBlock"
    },
    "scale": {
      "$ref": "#/$defs/Scale"
    },
    "levels": {
      "type": "array",
      "minItems": 1,
      "maxItems": 1,
      "items": {
        "$ref": "#/$defs/Level"
      }
    },
    "verification": {
      "$ref": "#/$defs/Verification"
    }
  },
  "$defs": {
    "Pt": {
      "description": "A point, in whole micrometres.",
      "type": "object",
      "additionalProperties": false,
      "required": [
        "x",
        "y"
      ],
      "properties": {
        "x": {
          "type": "integer",
          "minimum": -1000000000,
          "maximum": 1000000000
        },
        "y": {
          "type": "integer",
          "minimum": -1000000000,
          "maximum": 1000000000
        }
      }
    },
    "Provenance": {
      "description": "Where a thing on the plan came from. The model and the job are recorded for what AI read.",
      "type": "object",
      "additionalProperties": false,
      "required": [
        "by"
      ],
      "properties": {
        "by": {
          "enum": [
            "ai",
            "manual",
            "dxf",
            "form"
          ]
        },
        "model": {
          "type": "string",
          "minLength": 1,
          "maxLength": 200
        },
        "jobId": {
          "type": "string",
          "format": "uuid"
        },
        "editedAt": {
          "type": "string",
          "format": "date-time"
        }
      }
    },
    "Source": {
      "description": "What the plan was made from: a file that was uploaded, a drawing started blank, or a typed list of rooms.",
      "type": "object",
      "additionalProperties": false,
      "required": [
        "kind"
      ],
      "properties": {
        "kind": {
          "enum": [
            "image",
            "pdf",
            "dxf",
            "manual",
            "form"
          ]
        },
        "assetId": {
          "type": "string",
          "format": "uuid"
        },
        "sha256": {
          "type": "string",
          "pattern": "^[0-9a-f]{64}$"
        },
        "pageIndex": {
          "type": "integer",
          "minimum": 0,
          "maximum": 999
        }
      }
    },
    "TitleBlock": {
      "description": "What the drawing says about itself, as text: its reference, the kind of flat and the area it states.",
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "planRef": {
          "type": "string",
          "maxLength": 200
        },
        "bhk": {
          "type": "string",
          "maxLength": 200
        },
        "statedAreaText": {
          "type": "string",
          "maxLength": 200
        }
      }
    },
    "Scale": {
      "description": "How big a pixel of the picture is in the real flat, once one known length was pointed out.",
      "type": "object",
      "additionalProperties": false,
      "required": [
        "status"
      ],
      "properties": {
        "status": {
          "enum": [
            "uncalibrated",
            "calibrated"
          ]
        },
        "umPerPixel": {
          "type": "number",
          "exclusiveMinimum": 0,
          "maximum": 1000000000
        },
        "calibratedFrom": {
          "type": "object",
          "additionalProperties": false,
          "required": [
            "pixelLength",
            "realLengthUm"
          ],
          "properties": {
            "pixelLength": {
              "type": "number",
              "exclusiveMinimum": 0,
              "maximum": 1000000
            },
            "realLengthUm": {
              "type": "integer",
              "minimum": 1,
              "maximum": 1000000000
            }
          }
        }
      }
    },
    "Wall": {
      "description": "A wall, by its centre line and its thickness.",
      "type": "object",
      "additionalProperties": false,
      "required": [
        "id",
        "start",
        "end",
        "thicknessUm",
        "kind",
        "provenance"
      ],
      "properties": {
        "id": {
          "type": "string",
          "minLength": 1,
          "maxLength": 64
        },
        "start": {
          "$ref": "#/$defs/Pt"
        },
        "end": {
          "$ref": "#/$defs/Pt"
        },
        "thicknessUm": {
          "type": "integer",
          "minimum": 1000,
          "maximum": 2000000
        },
        "kind": {
          "enum": [
            "external",
            "internal",
            "partition"
          ]
        },
        "provenance": {
          "$ref": "#/$defs/Provenance"
        }
      }
    },
    "Room": {
      "description": "A room, by its outline. Its area is worked out from the outline and is not kept here.",
      "type": "object",
      "additionalProperties": false,
      "required": [
        "id",
        "name",
        "type",
        "polygon",
        "provenance"
      ],
      "properties": {
        "id": {
          "type": "string",
          "minLength": 1,
          "maxLength": 64
        },
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 120
        },
        "type": {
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
        "polygon": {
          "type": "array",
          "minItems": 3,
          "maxItems": 200,
          "items": {
            "$ref": "#/$defs/Pt"
          }
        },
        "statedDimensions": {
          "description": "The size as the drawing states it, as text, and what that text comes to.",
          "type": "object",
          "additionalProperties": false,
          "required": [
            "text"
          ],
          "properties": {
            "text": {
              "type": "string",
              "minLength": 1,
              "maxLength": 100
            },
            "widthUm": {
              "type": "integer",
              "minimum": 1,
              "maximum": 1000000000
            },
            "heightUm": {
              "type": "integer",
              "minimum": 1,
              "maximum": 1000000000
            }
          }
        },
        "adjacentRoomIds": {
          "type": "array",
          "maxItems": 50,
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 64
          }
        },
        "confidence": {
          "type": "number",
          "minimum": 0,
          "maximum": 1
        },
        "provenance": {
          "$ref": "#/$defs/Provenance"
        }
      }
    },
    "Opening": {
      "description": "A door, a window or an arch in a wall, by how far along the wall it starts and how wide it is.",
      "type": "object",
      "additionalProperties": false,
      "required": [
        "id",
        "wallId",
        "kind",
        "offsetUm",
        "widthUm",
        "provenance"
      ],
      "properties": {
        "id": {
          "type": "string",
          "minLength": 1,
          "maxLength": 64
        },
        "wallId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 64
        },
        "kind": {
          "enum": [
            "door",
            "window",
            "arch",
            "sliding"
          ]
        },
        "offsetUm": {
          "type": "integer",
          "minimum": 0,
          "maximum": 1000000000
        },
        "widthUm": {
          "type": "integer",
          "minimum": 1000,
          "maximum": 100000000
        },
        "heightUm": {
          "type": "integer",
          "minimum": 1000,
          "maximum": 100000000
        },
        "sillUm": {
          "type": "integer",
          "minimum": 0,
          "maximum": 100000000
        },
        "swing": {
          "enum": [
            "in",
            "out"
          ]
        },
        "hinge": {
          "enum": [
            "left",
            "right"
          ]
        },
        "confidence": {
          "type": "number",
          "minimum": 0,
          "maximum": 1
        },
        "provenance": {
          "$ref": "#/$defs/Provenance"
        }
      }
    },
    "Fixture": {
      "description": "Something fixed that is drawn on the plan, by its outline.",
      "type": "object",
      "additionalProperties": false,
      "required": [
        "id",
        "type",
        "polygon",
        "provenance"
      ],
      "properties": {
        "id": {
          "type": "string",
          "minLength": 1,
          "maxLength": 64
        },
        "type": {
          "enum": [
            "wc",
            "basin",
            "sink",
            "hob",
            "wardrobe"
          ]
        },
        "polygon": {
          "type": "array",
          "minItems": 3,
          "maxItems": 50,
          "items": {
            "$ref": "#/$defs/Pt"
          }
        },
        "provenance": {
          "$ref": "#/$defs/Provenance"
        }
      }
    },
    "Level": {
      "description": "One floor of the flat.",
      "type": "object",
      "additionalProperties": false,
      "required": [
        "walls",
        "rooms",
        "openings",
        "fixtures"
      ],
      "properties": {
        "walls": {
          "type": "array",
          "maxItems": 2000,
          "items": {
            "$ref": "#/$defs/Wall"
          }
        },
        "rooms": {
          "type": "array",
          "maxItems": 200,
          "items": {
            "$ref": "#/$defs/Room"
          }
        },
        "openings": {
          "type": "array",
          "maxItems": 2000,
          "items": {
            "$ref": "#/$defs/Opening"
          }
        },
        "fixtures": {
          "type": "array",
          "maxItems": 2000,
          "items": {
            "$ref": "#/$defs/Fixture"
          }
        }
      }
    },
    "Verification": {
      "description": "Whether a person has checked the plan. Only a verified plan feeds an estimate or a deck.",
      "type": "object",
      "additionalProperties": false,
      "required": [
        "status"
      ],
      "properties": {
        "status": {
          "enum": [
            "draft",
            "ai_unverified",
            "verified"
          ]
        },
        "verifiedBy": {
          "type": "string",
          "format": "uuid"
        },
        "verifiedAt": {
          "type": "string",
          "format": "date-time"
        }
      }
    }
  }
} as const;

/** A point, in whole micrometres. */
export const ptSchema = z
  .object({
    "x": z.number().int().min(-1000000000).max(1000000000),
    "y": z.number().int().min(-1000000000).max(1000000000),
  })
  .strict();
export type Pt = z.infer<typeof ptSchema>;

/** Where a thing on the plan came from. The model and the job are recorded for what AI read. */
export const provenanceSchema = z
  .object({
    "by": z.enum(["ai","manual","dxf","form"]),
    "model": z.string().min(1).max(200).optional(),
    "jobId": z.uuid().optional(),
    "editedAt": z.iso.datetime({ offset: true }).optional(),
  })
  .strict();
export type Provenance = z.infer<typeof provenanceSchema>;

/** What the plan was made from: a file that was uploaded, a drawing started blank, or a typed list of rooms. */
export const sourceSchema = z
  .object({
    "kind": z.enum(["image","pdf","dxf","manual","form"]),
    "assetId": z.uuid().optional(),
    "sha256": z.string().regex(new RegExp("^[0-9a-f]{64}$")).optional(),
    "pageIndex": z.number().int().min(0).max(999).optional(),
  })
  .strict();
export type Source = z.infer<typeof sourceSchema>;

/** What the drawing says about itself, as text: its reference, the kind of flat and the area it states. */
export const titleBlockSchema = z
  .object({
    "planRef": z.string().max(200).optional(),
    "bhk": z.string().max(200).optional(),
    "statedAreaText": z.string().max(200).optional(),
  })
  .strict();
export type TitleBlock = z.infer<typeof titleBlockSchema>;

/** How big a pixel of the picture is in the real flat, once one known length was pointed out. */
export const scaleSchema = z
  .object({
    "status": z.enum(["uncalibrated","calibrated"]),
    "umPerPixel": z.number().max(1000000000).gt(0).optional(),
    "calibratedFrom": z
      .object({
        "pixelLength": z.number().max(1000000).gt(0),
        "realLengthUm": z.number().int().min(1).max(1000000000),
      })
      .strict().optional(),
  })
  .strict();
export type Scale = z.infer<typeof scaleSchema>;

/** A wall, by its centre line and its thickness. */
export const wallSchema = z
  .object({
    "id": z.string().min(1).max(64),
    "start": ptSchema,
    "end": ptSchema,
    "thicknessUm": z.number().int().min(1000).max(2000000),
    "kind": z.enum(["external","internal","partition"]),
    "provenance": provenanceSchema,
  })
  .strict();
export type Wall = z.infer<typeof wallSchema>;

/** A room, by its outline. Its area is worked out from the outline and is not kept here. */
export const roomSchema = z
  .object({
    "id": z.string().min(1).max(64),
    "name": z.string().min(1).max(120),
    "type": z.enum(["living","dining","kitchen","bedroom","master_bedroom","toilet","balcony","utility","pooja","study","foyer","passage","ots","other"]),
    "polygon": z.array(ptSchema).min(3).max(200),
    /** The size as the drawing states it, as text, and what that text comes to. */
    "statedDimensions": z
      .object({
        "text": z.string().min(1).max(100),
        "widthUm": z.number().int().min(1).max(1000000000).optional(),
        "heightUm": z.number().int().min(1).max(1000000000).optional(),
      })
      .strict().optional(),
    "adjacentRoomIds": z.array(z.string().min(1).max(64)).max(50).optional(),
    "confidence": z.number().min(0).max(1).optional(),
    "provenance": provenanceSchema,
  })
  .strict();
export type Room = z.infer<typeof roomSchema>;

/** A door, a window or an arch in a wall, by how far along the wall it starts and how wide it is. */
export const openingSchema = z
  .object({
    "id": z.string().min(1).max(64),
    "wallId": z.string().min(1).max(64),
    "kind": z.enum(["door","window","arch","sliding"]),
    "offsetUm": z.number().int().min(0).max(1000000000),
    "widthUm": z.number().int().min(1000).max(100000000),
    "heightUm": z.number().int().min(1000).max(100000000).optional(),
    "sillUm": z.number().int().min(0).max(100000000).optional(),
    "swing": z.enum(["in","out"]).optional(),
    "hinge": z.enum(["left","right"]).optional(),
    "confidence": z.number().min(0).max(1).optional(),
    "provenance": provenanceSchema,
  })
  .strict();
export type Opening = z.infer<typeof openingSchema>;

/** Something fixed that is drawn on the plan, by its outline. */
export const fixtureSchema = z
  .object({
    "id": z.string().min(1).max(64),
    "type": z.enum(["wc","basin","sink","hob","wardrobe"]),
    "polygon": z.array(ptSchema).min(3).max(50),
    "provenance": provenanceSchema,
  })
  .strict();
export type Fixture = z.infer<typeof fixtureSchema>;

/** One floor of the flat. */
export const levelSchema = z
  .object({
    "walls": z.array(wallSchema).max(2000),
    "rooms": z.array(roomSchema).max(200),
    "openings": z.array(openingSchema).max(2000),
    "fixtures": z.array(fixtureSchema).max(2000),
  })
  .strict();
export type Level = z.infer<typeof levelSchema>;

/** Whether a person has checked the plan. Only a verified plan feeds an estimate or a deck. */
export const verificationSchema = z
  .object({
    "status": z.enum(["draft","ai_unverified","verified"]),
    "verifiedBy": z.uuid().optional(),
    "verifiedAt": z.iso.datetime({ offset: true }).optional(),
  })
  .strict();
export type Verification = z.infer<typeof verificationSchema>;

/** A floor plan (ADR-0005). All lengths are whole micrometres; the origin is the top left corner and y grows downwards, as on a picture; angles are in degrees. */
export const floorPlanSchema = z
  .object({
    "schemaVersion": z.literal(1),
    "id": z.uuid(),
    "units": z.literal("um"),
    "source": sourceSchema,
    "titleBlock": titleBlockSchema.optional(),
    "scale": scaleSchema,
    "levels": z.array(levelSchema).min(1).max(1),
    "verification": verificationSchema,
  })
  .strict();
export type FloorPlan = z.infer<typeof floorPlanSchema>;
