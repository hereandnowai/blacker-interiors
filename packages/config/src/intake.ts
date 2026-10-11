import { z } from "zod";
import { BUDGET_TIERS, DESIGN_STYLES } from "./designs.js";

/**
 * "Upload a plan, get an indicative deck" (PRD 8, the self-serve generator; Phase 3 S14): what a workspace sets
 * about it, and what a visitor sends. The deck's budget is a range worked out from the rooms' areas and the
 * workspace's own rates, by `@designos/calc`; nothing about it is AI's, and nothing about it is a quote.
 */
const decimal = (max: number) =>
  z
    .string()
    .trim()
    .regex(/^\d{1,9}(\.\d{1,2})?$/, "a number with up to two decimals")
    .refine((text) => Number(text) <= max, "too large");
const percent = decimal(100);
const roomType = z.string().regex(/^[a-z_]{1,40}$/);
/** What a unit of area of each kind of room comes to, in the workspace's currency and unit of area. */
const rateCard = z.record(roomType, decimal(100_000_000));

export const intakeSettingsSchema = z
  .object({
    /** Whether the public page exists at all. */
    enabled: z.boolean(),
    /** The range starts this far below the worked-out amount and ends this far above it (P3-Q10). */
    belowPercent: percent,
    abovePercent: decimal(500),
    /** Both ends are rounded outwards to a multiple of this ("1000"); "0" leaves them as they are. */
    roundTo: decimal(10_000_000),
    /** A rate card for each budget tier. A kind of room without a rate is "after a site visit". */
    rates: z.object({ essential: rateCard, standard: rateCard, premium: rateCard }).strict(),
  })
  .strict()
  .refine(
    (s) =>
      !s.enabled ||
      BUDGET_TIERS.every((tier) => Object.values(s.rates[tier]).some((rate) => Number(rate) > 0)),
    { message: "Every budget tier needs at least one rate before the page is switched on", path: ["rates"] },
  );
export type IntakeSettings = z.infer<typeof intakeSettingsSchema>;
export const DEFAULT_INTAKE: IntakeSettings = {
  enabled: false,
  belowPercent: "10",
  abovePercent: "15",
  roundTo: "1000",
  rates: { essential: {}, standard: {}, premium: {} },
};

/** How a visitor's rooms came about: read by AI and confirmed by the visitor, or typed by the visitor. */
export const INTAKE_ROOM_SOURCES = ["ai", "typed"] as const;
export type IntakeRoomSource = (typeof INTAKE_ROOM_SOURCES)[number];

const line = (max: number) => z.string().trim().min(1).max(max);
const roomRow = z.object({ name: line(120), type: roomType, width: line(40), length: line(40) }).strict();

/** A visitor starts: the proof that a person is there, and their answer to the notice about AI. */
export const startIntakeSchema = z
  .object({
    captcha: z.string().min(1).max(2000),
    /** Whether the visitor accepted that their covered plan is read by an AI service. Declined: they type the rooms. */
    consent: z.enum(["granted", "declined"]),
    locale: z.enum(["en", "ta", "hi", "ar"]),
    /** A field people do not see: filled in, the request is a robot's. */
    website: z.string().max(200).optional(),
  })
  .strict();
export type StartIntakeInput = z.infer<typeof startIntakeSchema>;

/** The rooms as the visitor confirmed or typed them. */
export const intakeRoomsSchema = z.object({ rooms: z.array(roomRow).min(1).max(40) }).strict();
export type IntakeRoomsInput = z.infer<typeof intakeRoomsSchema>;

/** What the visitor chooses and who they are, before the deck is made. */
export const finishIntakeSchema = z
  .object({
    style: z.enum(DESIGN_STYLES),
    budgetTier: z.enum(BUDGET_TIERS),
    name: line(120),
    phone: line(30),
    email: z.email().max(254).optional(),
    city: line(80).optional(),
    /** Whether the firm may write to them about its offers (a separate consent from the one about AI). */
    marketingConsent: z.boolean().default(false),
  })
  .strict();
export type FinishIntakeInput = z.infer<typeof finishIntakeSchema>;

/**
 * How long a visit that was not finished can be picked up again (the life of the visitor's cookie), and after
 * how long such a visit is removed with the plan that was sent: a day later, when nobody can come back to it.
 */
export const INTAKE_VISIT_DAYS = 7;
export const INTAKE_ABANDONED_DAYS = INTAKE_VISIT_DAYS + 1;

/** Where a visitor's uploaded plan is kept: under the workspace and the visit, never under a name they chose. */
export const intakeUploadKey = (
  tenantId: string,
  intakeId: string,
  type: "image/jpeg" | "image/png",
): string => `tenants/${tenantId}/plan_intakes/${intakeId}/upload.${type === "image/png" ? "png" : "jpg"}`;
