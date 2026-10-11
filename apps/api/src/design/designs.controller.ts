import { createHash } from "node:crypto";
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  NotFoundException,
  Param,
  Post,
  Put,
  Res,
  ServiceUnavailableException,
  StreamableFile,
} from "@nestjs/common";
import { ApiProduces, ApiResponse, ApiTags } from "@nestjs/swagger";
import {
  arrangeDesignPicturesSchema,
  BUDGET_TIERS,
  createDesignSchema,
  DESIGN_CLIENT_DECISIONS,
  DESIGN_ITEM_KINDS,
  DESIGN_PICTURE_SOURCES,
  DESIGN_PICTURE_TITLE_MAX,
  DESIGN_PICTURES_MAX,
  DESIGN_STATUSES,
  DESIGN_STYLES,
  designSendBackSchema,
  designSteps,
  placeDesignItemsSchema,
  RENDER_QUALITIES,
  requestRenderSchema,
  suggestRoomWordsSchema,
  safeFileName,
  saveDesignSchema,
  sniffUploadType,
  STYLE_PALETTES,
  type ArrangeDesignPicturesInput,
  type DesignStep,
  type Env,
  type PlaceDesignItemsInput,
  type RequestRenderInput,
  type SuggestRoomWordsInput,
  type SaveDesignInput,
} from "@designos/config";
import {
  addAttachment,
  addDesignPicture,
  arrangeDesignPictures,
  attachmentKey,
  consumeQuota,
  createDesign,
  createDesignRender,
  deleteAttachment,
  deleteDesign,
  failLostRenders,
  findAiJob,
  findAttachments,
  findDesignPictures,
  findDesignRenders,
  findCatalogItems,
  findDesigns,
  findSameRender,
  findFloorPlans,
  findProjects,
  moveDesign,
  shareDesign,
  notifyQuotaWarning,
  placeDesignItems,
  saveDesign,
  type AiJobRow,
  type DesignRenderRow,
  type DesignRoomWrite,
  type DesignRow,
  type TenantTx,
} from "@designos/db";
import { loadMessages } from "@designos/i18n";
import { LOCALES } from "@designos/i18n/locales";
import type { ObjectStore } from "@designos/integrations-storage";
import type { DeckDocumentInput } from "@designos/pdf-templates";
import type { Response } from "express";
import {
  areaIn,
  drawingOf,
  floorProblems,
  FloorPlanError,
  LENGTH_UNITS,
  lengthText,
  furnishRoom,
  mmText,
  parseLength,
  placementProblems,
  placeOnFloor,
  placeOnWall,
  readFloorPlan,
  roomCorner,
  sceneOf,
  SHAPE_USUAL,
  um2OfMm2Text,
  umOfMmText,
  wallFacing,
  wallsOfRoom,
  type FloorPlan,
  type LengthUnit,
  type Pt,
  type Scene,
  type SceneLine,
  type ShapeKind,
} from "@designos/floorplan";
import { z } from "zod";
import { RequirePermissions } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import {
  PrintedDocuments,
  printedFileName,
  printedView,
  printRequest,
  type PrintedView,
} from "../common/printed-documents.js";
import { ZodValidationPipe } from "../common/zod.js";
import { readLetterhead } from "../letterhead/letterhead.controller.js";
import { AiJobs, aiJobView, countryOf, toAiJobView, type AiJobView } from "../ai/ai-jobs.service.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { ROOM_WORDS_PROMPT, roomWordsInput, roomWordsOf } from "./room-words.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";
import type { JobQueue } from "../imports/job-queue.js";
import { ENV, JOB_QUEUE, STORAGE } from "../tokens.js";

const idParam = new ZodValidationPipe(z.uuid());
const AREA_UNITS = ["sqft", "sqm"] as const;
const STEPS = ["save", "submit", "delete", "approve", "send_back", "reopen"] as const;
/** A module is at least a centimetre and at most a hundred metres along a side. */
const SIDE_MIN_UM = 10_000;
const SIDE_MAX_UM = 100_000_000;

const summary = z.object({
  id: z.uuid(),
  name: z.string(),
  style: z.enum(DESIGN_STYLES).nullable(),
  budgetTier: z.enum(BUDGET_TIERS),
  status: z.enum(DESIGN_STATUSES),
  version: z.number().int(),
  roomCount: z.number().int(),
  itemCount: z.number().int(),
  updatedAt: z.iso.datetime(),
});
const library = {
  /** The styles to choose from, each with the palette it starts with. */
  styles: z.array(z.object({ key: z.enum(DESIGN_STYLES), palette: z.array(z.string()) })),
  budgetTiers: z.array(z.enum(BUDGET_TIERS)),
};
const list = z.object({
  project: z.object({ id: z.uuid(), name: z.string() }),
  canWrite: z.boolean(),
  /** The project's floor plans a design can stand on. */
  plans: z.array(
    z.object({ id: z.uuid(), name: z.string(), status: z.string(), roomCount: z.number().int() }),
  ),
  items: z.array(summary),
});
const designView = summary.extend({
  project: z.object({ id: z.uuid(), name: z.string() }),
  ...library,
  areaUnit: z.enum(AREA_UNITS),
  lengthUnit: z.enum(LENGTH_UNITS),
  /** The floor plan the design stands on, and whether a person has checked it. */
  plan: z.object({ id: z.uuid(), name: z.string(), verified: z.boolean() }).nullable(),
  palette: z.array(z.string()),
  brief: z.string().nullable(),
  submittedBy: z.string().nullable(),
  submittedAt: z.iso.datetime().nullable(),
  reviewedBy: z.string().nullable(),
  reviewedAt: z.iso.datetime().nullable(),
  /** Why it was sent back, while it is the draft that came back. */
  reviewNote: z.string().nullable(),
  /**
   * The client's side (Phase 3 S9): whether the design is shown to them in the portal now, and their last answer
   * with the version it was about. `canShare` and `canUnshare` say what the caller may do about it.
   */
  client: z.object({
    shared: z.boolean(),
    sharedAt: z.iso.datetime().nullable(),
    decision: z.enum(DESIGN_CLIENT_DECISIONS).nullable(),
    decidedAt: z.iso.datetime().nullable(),
    decisionVersion: z.number().int().nullable(),
    note: z.string().nullable(),
    canShare: z.boolean(),
    canUnshare: z.boolean(),
  }),
  rooms: z.array(
    z.object({
      roomKey: z.string().nullable(),
      name: z.string(),
      type: z.string(),
      /** The room's area in the plan, in the workspace's unit; null without a plan or when the room is not in it. */
      area: z.string().nullable(),
      finishes: z.string().nullable(),
      lighting: z.string().nullable(),
      ceiling: z.string().nullable(),
      flooring: z.string().nullable(),
      walls: z.string().nullable(),
      notes: z.string().nullable(),
      /**
       * The walls of the room in the floor plan, to stand a module against, in the order of its outline; `facing`
       * says on which side of the room the wall is as the drawing shows it, and is null for a slanted wall.
       */
      planWalls: z.array(
        z.object({ key: z.string(), facing: z.enum(["top", "right", "bottom", "left"]).nullable() }),
      ),
      items: z.array(
        z.object({
          catalogItemId: z.uuid().nullable(),
          catalogItemName: z.string().nullable(),
          description: z.string(),
          /** Lengths as a person reads and types them, in the workspace's unit; null when not given. */
          width: z.string().nullable(),
          height: z.string().nullable(),
          depth: z.string().nullable(),
          quantity: z.string(),
          /** Where it stands: the wall's key and how far from the room's corner; both null when it is only listed. */
          wallKey: z.string().nullable(),
          fromCorner: z.string().nullable(),
          /** Or free on the floor: its middle across and down from the room's corner, and its turn in degrees. */
          floor: z.object({ x: z.string(), y: z.string(), turn: z.number().int() }).nullable(),
          /** How it is built; how far its foot is from the floor (null: what is usual for its kind); its colour. */
          kind: z.enum(DESIGN_ITEM_KINDS),
          fromFloor: z.string().nullable(),
          finish: z.string().nullable(),
          /** Its outline on the floor and its height, in micrometres, when it stands somewhere and has a size. */
          footprint: z
            .object({
              points: z.array(z.object({ x: z.number(), y: z.number() })),
              heightUm: z.number().nullable(),
            })
            .nullable(),
          /** What is wrong with where it stands; empty when it fits or is only listed. */
          problems: z.array(z.string()),
        }),
      ),
    }),
  ),
  /**
   * The design's pictures in their order: a render of a room, called what its page of the deck is called, and
   * whether it goes into the deck.
   */
  pictures: z.array(
    z.object({
      id: z.uuid(),
      title: z.string(),
      fileName: z.string(),
      inDeck: z.boolean(),
      source: z.enum(DESIGN_PICTURE_SOURCES),
    }),
  ),
  /** What the caller may do with it now. */
  steps: z.array(z.enum(STEPS)),
});
type DesignView = z.infer<typeof designView>;
/** Which deck is asked for: with the pages that list the look, the choices and the sizes after the pictures, or without. */
const deckRequest = printRequest.extend({ appendix: z.boolean().optional() }).strict();

const notFound = (what = "Design"): NotFoundException =>
  new NotFoundException({ code: "not_found", message: `${what} not found` });
// The kinds a line may be are the kinds a scene can build: the two lists are kept in two packages, and this
// line stops compiling when they part.
const SCENE_KINDS: readonly ShapeKind[] = DESIGN_ITEM_KINDS satisfies readonly ShapeKind[];
const box = z.object({
  centre: z.object({ x: z.number(), y: z.number(), z: z.number() }),
  size: z.object({ length: z.number(), thickness: z.number(), height: z.number() }),
  angleDeg: z.number(),
});
const point = z.object({ x: z.number(), y: z.number(), z: z.number() });
/**
 * A design as one scene (`sceneOf`): the plan's walls and floors and every line that has a place, built from
 * its parts, in metres. The 3D view draws it, and so will the render service.
 */
const sceneView = z.object({
  version: z.literal(1),
  height: z.number(),
  floors: z.array(
    z.object({
      roomId: z.string(),
      name: z.string(),
      type: z.string(),
      points: z.array(z.tuple([z.number(), z.number()])),
    }),
  ),
  walls: z.array(box.extend({ wallId: z.string(), part: z.enum(["wall", "above", "below"]) })),
  modules: z.array(
    z.object({
      key: z.string(),
      roomId: z.string(),
      kind: z.enum(DESIGN_ITEM_KINDS),
      finish: z.string().nullable(),
      parts: z.array(box.extend({ role: z.string() })),
    }),
  ),
  cameras: z.array(
    z.object({
      key: z.string(),
      roomId: z.string(),
      kind: z.enum(["door", "corner", "top"]),
      from: point,
      to: point,
      fovDeg: z.number(),
    }),
  ),
});

/**
 * What the furnishing screen works from: the plan as it is drawn, and every line of a room that is in the plan,
 * with its sizes and its place in whole micrometres (null where the line does not say), so that the screen can
 * move a line and see at once where it stands and whether it fits.
 */
const furnishingView = z.object({
  plan: z.unknown(),
  lengthUnit: z.enum(LENGTH_UNITS),
  canPlace: z.boolean(),
  lines: z.array(
    z.object({
      /** The room's and the line's place in the design's order: what a place is saved by. */
      room: z.number().int(),
      item: z.number().int(),
      roomKey: z.string(),
      roomName: z.string(),
      description: z.string(),
      wallKey: z.string().nullable(),
      fromCornerUm: z.number().int().nullable(),
      /** On the floor instead: its middle from the room's corner, and its turn. */
      floor: z.object({ xUm: z.number().int(), yUm: z.number().int(), turnDeg: z.number().int() }).nullable(),
      widthUm: z.number().int().nullable(),
      depthUm: z.number().int().nullable(),
      heightUm: z.number().int().nullable(),
      floorUm: z.number().int().nullable(),
      kind: z.enum(DESIGN_ITEM_KINDS),
      finish: z.string().nullable(),
    }),
  ),
});
type FurnishingView = z.infer<typeof furnishingView>;

const renderView = z.object({
  id: z.uuid(),
  title: z.string(),
  quality: z.enum(RENDER_QUALITIES),
  /** `waiting` until the worker takes it, `rendering` while Blender draws, then `done` or `failed`. */
  status: z.enum(["waiting", "rendering", "done", "failed"]),
  /** Why it failed, as a key under `designs.renders.errors`. */
  error: z.string().nullable(),
  /** The design's picture that was made, while it is still with the design. */
  pictureId: z.uuid().nullable(),
  seconds: z.number().int().nullable(),
  createdAt: z.iso.datetime(),
});
type RenderView = z.infer<typeof renderView>;
const rendersView = z.object({
  /** Whether this server renders at all (`RENDER_PROVIDER`), and whether the caller may ask for one now. */
  enabled: z.boolean(),
  canRender: z.boolean(),
  items: z.array(renderView),
});
const toRender = (row: DesignRenderRow): RenderView => ({
  id: row.id,
  title: row.title,
  quality: row.quality,
  status: row.status,
  error: row.error,
  pictureId: row.pictureId,
  seconds: row.seconds,
  createdAt: row.createdAt.toISOString(),
});

const tooManyPictures = (): ConflictException =>
  new ConflictException({
    code: "too_many_pictures",
    message: `A design carries at most ${String(DESIGN_PICTURES_MAX)} pictures`,
  });
/** A suggestion for a room's words: the AI job, and the words themselves once there are any. */
const roomWordsView = aiJobView.omit({ result: true, provider: true, model: true }).extend({
  words: z.string().nullable(),
});
type RoomWordsView = Omit<AiJobView, "result" | "provider" | "model"> & { words: string | null };
/** Only what the form needs: how the job stands and the words; not the raw answer, and not who answered. */
function roomWords(job: AiJobRow, finalPath: string): RoomWordsView {
  const view = toAiJobView(job, finalPath);
  return {
    id: view.id,
    task: view.task,
    status: view.status,
    outcome: view.outcome,
    finalPath: view.finalPath,
    reason: view.reason,
    createdAt: view.createdAt,
    finishedAt: view.finishedAt,
    words: roomWordsOf(view.result),
  };
}

const wrongState = (): ConflictException =>
  new ConflictException({ code: "design_wrong_state", message: "The design is not in a state for that" });
/** A quantity without zeros at its end: "2.000" is "2". */
const tidy = (decimal: string): string => (decimal.includes(".") ? decimal.replace(/\.?0+$/, "") : decimal);

/**
 * A project's designs (PRD M4; Phase 3 S6). A design has a style, a palette, a budget tier and a brief, and room
 * by room what was chosen and the modules that go in, each with its size and how many. It may stand on one of
 * the project's floor plans, whose rooms it takes over. It is written as a whole while it is a draft, submitted
 * for review, approved or sent back with a note by someone who may, and opened again as its next version.
 * Whoever sees the project sees its designs. Every mutation is audited. No AI is involved here, and no price:
 * the estimate is made from a design by the quote engine.
 */
@ApiTags("designs")
@Controller()
export class DesignsController {
  constructor(
    @Inject(TenantDb) private readonly tdb: TenantDb,
    @Inject(PrintedDocuments) private readonly printed: PrintedDocuments,
    @Inject(STORAGE) private readonly storage: ObjectStore,
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
    @Inject(ENV) private readonly env: Env,
    @Inject(AiJobs) private readonly ai: AiJobs,
  ) {}

  private viewer() {
    const ctx = requestContext.require();
    const has = (permission: string): boolean => ctx.permissions?.has(permission) ?? false;
    return {
      tenantId: requestContext.requireTenant().id,
      userId: ctx.principal?.userId ?? null,
      seesAllProjects: has("projects.read_all"),
      canWrite: has("designs.write"),
      canReview: has("designs.review"),
    };
  }

  /** The project, if the caller can see it; otherwise "not found", as for the project itself. */
  private async project(tx: TenantTx, projectId: string) {
    const v = this.viewer();
    const [project] = await findProjects(tx, {
      id: projectId,
      ...(v.seesAllProjects || !v.userId ? {} : { memberUserId: v.userId }),
    });
    if (!project) throw notFound("Project");
    return project;
  }

  private async units(tx: TenantTx): Promise<{ areaUnit: "sqft" | "sqm"; lengthUnit: LengthUnit }> {
    const tenant = await tx.tenants.findUnique({
      where: { id: this.viewer().tenantId },
      select: { area_unit: true, length_unit: true },
    });
    return {
      areaUnit: tenant?.area_unit === "sqm" ? "sqm" : "sqft",
      lengthUnit: LENGTH_UNITS.find((unit) => unit === tenant?.length_unit) ?? "mm",
    };
  }

  /** A design, if the caller can see its project. */
  private async design(tx: TenantTx, id: string): Promise<DesignRow> {
    const [row] = await findDesigns(tx, { id });
    if (!row) throw notFound();
    await this.project(tx, row.projectId).catch(() => {
      throw notFound();
    });
    return row;
  }

  private steps(row: DesignRow): DesignStep[] {
    const v = this.viewer();
    return designSteps(row.status, { write: v.canWrite, review: v.canReview });
  }

  private summary(row: DesignRow): z.infer<typeof summary> {
    return {
      id: row.id,
      name: row.name,
      style: row.style,
      budgetTier: row.budgetTier,
      status: row.status,
      version: row.version,
      roomCount: row.roomCount,
      itemCount: row.itemCount,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async view(tx: TenantTx, id: string): Promise<DesignView> {
    const row = await this.design(tx, id);
    const v = this.viewer();
    const project = await this.project(tx, row.projectId);
    const units = await this.units(tx);
    const [plan] = row.floorPlanId ? await findFloorPlans(tx, { id: row.floorPlanId }) : [];
    const areas = new Map((plan?.rooms ?? []).map((room) => [room.key, room.areaMm2]));
    const length = (mm: string | null): string | null =>
      mm === null ? null : lengthText(umOfMmText(mm), units.lengthUnit);
    // The plan itself, to say where a module stands and whether it fits there.
    let drawn: FloorPlan | null = null;
    if (plan) {
      try {
        drawn = readFloorPlan(plan.data);
      } catch (err) {
        if (!(err instanceof FloorPlanError)) throw err;
      }
    }
    const level = drawn?.levels[0];
    const pictures = await findDesignPictures(tx, id);
    return {
      ...this.summary(row),
      project: { id: project.id, name: project.name },
      styles: DESIGN_STYLES.map((key) => ({ key, palette: [...STYLE_PALETTES[key]] })),
      budgetTiers: [...BUDGET_TIERS],
      ...units,
      plan: plan ? { id: plan.id, name: plan.name, verified: plan.status === "verified" } : null,
      palette: row.palette,
      brief: row.brief,
      submittedBy: row.submittedByName,
      submittedAt: row.submittedAt?.toISOString() ?? null,
      reviewedBy: row.reviewedByName,
      reviewedAt: row.reviewedAt?.toISOString() ?? null,
      reviewNote: row.status === "draft" ? row.reviewNote : null,
      client: {
        shared: row.client.sharedAt !== null,
        sharedAt: row.client.sharedAt?.toISOString() ?? null,
        decision: row.client.decision,
        decidedAt: row.client.decidedAt?.toISOString() ?? null,
        decisionVersion: row.client.decisionVersion,
        note: row.client.note,
        canShare: v.canReview && row.status === "approved" && row.client.sharedAt === null,
        canUnshare: v.canReview && row.client.sharedAt !== null,
      },
      rooms: row.rooms.map((room) => {
        const area = room.roomKey ? areas.get(room.roomKey) : undefined;
        const planRoom = level?.rooms.find((r) => r.id === room.roomKey);
        const sides = level && planRoom ? wallsOfRoom(level, planRoom) : [];
        // Every line that stands somewhere, in the order of the lines: each is checked against the ones before it.
        // What hangs clear above a piece is not in its way (a loft over a wardrobe, a wall unit over a base unit).
        const standing: { polygon: Pt[]; footUm: number; topUm: number }[] = [];
        const placed = room.items.map((item) => {
          const usual = SHAPE_USUAL[item.shapeKind];
          const footUm = item.floorMm === null ? usual.floorUm : umOfMmText(item.floorMm);
          const topUm = footUm + (item.heightMm === null ? usual.heightUm : umOfMmText(item.heightMm));
          const inTheWay = standing.filter((other) => other.footUm < topUm && footUm < other.topUm);
          const onFloor = item.floorXMm !== null && item.floorYMm !== null && item.turnDeg !== null;
          if (!level || !planRoom || (!onFloor && (item.wallKey === null || item.offsetMm === null)))
            return null;
          if (item.widthMm === null || item.depthMm === null)
            return { footprint: null, problems: ["no_size"] };
          const module = { widthUm: umOfMmText(item.widthMm), depthUm: umOfMmText(item.depthMm) };
          const height = item.heightMm === null ? null : umOfMmText(item.heightMm);
          if (onFloor) {
            const corner = roomCorner(planRoom);
            const on = placeOnFloor(
              {
                xUm: corner.x + umOfMmText(item.floorXMm ?? "0"),
                yUm: corner.y + umOfMmText(item.floorYMm ?? "0"),
                turnDeg: item.turnDeg ?? 0,
              },
              module,
            );
            // A rug lies under things: it is not in the way of what stands on it, nor they in its way.
            const rug = item.shapeKind === "rug";
            const problems: string[] = floorProblems(planRoom, on.polygon, rug ? [] : inTheWay);
            if (!rug) standing.push({ polygon: on.polygon, footUm, topUm });
            return { footprint: { points: on.polygon, heightUm: height }, problems };
          }
          if (item.wallKey === null || item.offsetMm === null) return null;
          const at = placeOnWall(level, planRoom, item.wallKey, umOfMmText(item.offsetMm), module);
          if (!at) return { footprint: null, problems: ["not_on_a_wall"] };
          const problems: string[] = placementProblems(level, planRoom, at, module, inTheWay);
          standing.push({ polygon: at.polygon, footUm, topUm });
          return {
            footprint: {
              points: at.polygon,
              heightUm: item.heightMm === null ? null : umOfMmText(item.heightMm),
            },
            problems,
          };
        });
        return {
          roomKey: room.roomKey,
          name: room.name,
          type: room.type,
          area: area === undefined ? null : areaIn(um2OfMm2Text(area), units.areaUnit),
          finishes: room.finishes,
          lighting: room.lighting,
          ceiling: room.ceiling,
          flooring: room.flooring,
          walls: room.walls,
          notes: room.notes,
          planWalls: sides
            // A wall is offered once, by the first side of the room it runs along.
            .filter((side, i) => sides.findIndex((other) => other.wall.id === side.wall.id) === i)
            .map((side) => ({ key: side.wall.id, facing: wallFacing(side.inward) })),
          items: room.items.map((item, i) => ({
            catalogItemId: item.catalogItemId,
            catalogItemName: item.catalogItemName,
            description: item.description,
            width: length(item.widthMm),
            height: length(item.heightMm),
            depth: length(item.depthMm),
            quantity: tidy(item.quantity),
            wallKey: item.wallKey,
            fromCorner: length(item.offsetMm),
            floor:
              item.floorXMm !== null && item.floorYMm !== null && item.turnDeg !== null
                ? { x: length(item.floorXMm) ?? "", y: length(item.floorYMm) ?? "", turn: item.turnDeg }
                : null,
            kind: item.shapeKind,
            fromFloor: length(item.floorMm),
            finish: item.finish,
            footprint: placed[i]?.footprint ?? null,
            problems: placed[i]?.problems ?? [],
          })),
        };
      }),
      pictures: pictures.map((picture) => ({
        id: picture.id,
        title: picture.title,
        fileName: picture.fileName,
        inDeck: picture.inDeck,
        source: picture.source,
      })),
      steps: this.steps(row),
    };
  }

  /**
   * The rooms of a design as they are written: every typed length read in the workspace's unit, and every
   * catalogue item checked to be one of this workspace's. What cannot be read is named room by room and line by
   * line, and then nothing is written.
   */
  private async written(
    tx: TenantTx,
    rooms: SaveDesignInput["rooms"],
    lengthUnit: LengthUnit,
  ): Promise<DesignRoomWrite[]> {
    const problems: { room: number; item: number; field: string; code: string }[] = [];
    const ids = [
      ...new Set(
        rooms.flatMap((room) => room.items.flatMap((i) => (i.catalogItemId ? [i.catalogItemId] : []))),
      ),
    ];
    const known = new Set(
      ids.length === 0
        ? []
        : (await tx.catalog_items.findMany({ where: { id: { in: ids } }, select: { id: true } })).map(
            (c) => c.id,
          ),
    );
    const out = rooms.map((room, r) => ({
      roomKey: room.roomKey ?? null,
      name: room.name,
      type: room.type,
      finishes: room.finishes ?? null,
      lighting: room.lighting ?? null,
      ceiling: room.ceiling ?? null,
      flooring: room.flooring ?? null,
      walls: room.walls ?? null,
      notes: room.notes ?? null,
      items: room.items.map((item, i) => {
        const side = (field: "width" | "height" | "depth" | "fromCorner" | "fromFloor"): string | null => {
          const typed = item[field] ?? null;
          if (typed === null) return null;
          const um = parseLength(typed, lengthUnit);
          if (um === null) problems.push({ room: r, item: i, field, code: "not_a_length" });
          // A module may stand right in the corner, or on the floor: nothing from it.
          else if ((field === "fromCorner" || field === "fromFloor") && um < SIDE_MIN_UM) return mmText(um);
          else if (um < SIDE_MIN_UM) problems.push({ room: r, item: i, field, code: "too_small" });
          else if (um > SIDE_MAX_UM) problems.push({ room: r, item: i, field, code: "too_large" });
          else return mmText(um);
          return null;
        };
        if (item.catalogItemId && !known.has(item.catalogItemId))
          problems.push({ room: r, item: i, field: "catalogItemId", code: "unknown_item" });
        // A place on the floor: both distances are lengths (nothing is the room's own corner), or it is refused.
        const across = item.floor ? parseLength(item.floor.x === "" ? "0" : item.floor.x, lengthUnit) : null;
        const down = item.floor ? parseLength(item.floor.y === "" ? "0" : item.floor.y, lengthUnit) : null;
        if (item.floor && (across === null || down === null || across > SIDE_MAX_UM || down > SIDE_MAX_UM))
          problems.push({ room: r, item: i, field: "floor", code: "not_a_length" });
        const onFloor =
          item.floor && across !== null && down !== null
            ? { xMm: mmText(across), yMm: mmText(down), turnDeg: item.floor.turn }
            : null;
        return {
          catalogItemId: item.catalogItemId ?? null,
          description: item.description,
          widthMm: side("width"),
          heightMm: side("height"),
          depthMm: side("depth"),
          quantity: item.quantity,
          // Against a wall and no distance typed means in the corner. On the floor wins over a wall.
          wallKey: onFloor ? null : (item.wallKey ?? null),
          offsetMm: !onFloor && item.wallKey ? (side("fromCorner") ?? "0.000") : null,
          floorXMm: onFloor?.xMm ?? null,
          floorYMm: onFloor?.yMm ?? null,
          turnDeg: onFloor?.turnDeg ?? null,
          shapeKind: item.kind,
          floorMm: side("fromFloor"),
          finish: item.finish ?? null,
        };
      }),
    }));
    if (problems.length > 0) {
      const first = problems[0];
      throw new BadRequestException({
        code: "design_item_invalid",
        message: `Room ${String((first?.room ?? 0) + 1)}, line ${String((first?.item ?? 0) + 1)}: ${first?.field ?? ""} ${first?.code ?? ""}`,
        details: problems.slice(0, 50),
      });
    }
    return out;
  }

  @RequirePermissions("designs.read")
  @Get("projects/:id/designs")
  @ApiZodResponse(200, list)
  async list(@Param("id", idParam) id: string): Promise<z.infer<typeof list>> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const project = await this.project(tx, id);
      const plans = await findFloorPlans(tx, { projectId: id });
      const rows = await findDesigns(tx, { projectId: id });
      return {
        project: { id: project.id, name: project.name },
        canWrite: v.canWrite,
        plans: plans.map((p) => ({ id: p.id, name: p.name, status: p.status, roomCount: p.roomCount })),
        items: rows.map((row) => this.summary(row)),
      };
    });
  }

  /** Starts a design. On a floor plan of the project, it begins with that plan's rooms. */
  @RequirePermissions("designs.write")
  @AuditEntity({ type: "design" })
  @Post("projects/:id/designs")
  @ApiZodBody(createDesignSchema)
  @ApiZodResponse(201, designView, "Created")
  async create(
    @Param("id", idParam) id: string,
    @ZodBody(createDesignSchema) body: z.infer<typeof createDesignSchema>,
  ): Promise<DesignView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      await this.project(tx, id);
      const [plan] = body.floorPlanId ? await findFloorPlans(tx, { id: body.floorPlanId }) : [];
      if (body.floorPlanId && plan?.projectId !== id)
        throw new BadRequestException({
          code: "no_such_plan",
          message: "That floor plan is not this project's",
        });
      const rooms = (plan?.rooms ?? []).map((room) => ({
        roomKey: room.key,
        name: room.name,
        type: room.type,
        finishes: null,
        lighting: null,
        ceiling: null,
        flooring: null,
        walls: null,
        notes: null,
        items: [],
      })) as DesignRoomWrite[];
      if (body.furnish && plan) {
        let level: FloorPlan["levels"][number] | undefined;
        try {
          level = readFloorPlan(plan.data).levels[0];
        } catch (err) {
          if (!(err instanceof FloorPlanError)) throw err;
        }
        if (!level || level.rooms.length === 0)
          throw new ConflictException({
            code: "plan_empty",
            message: "A plan without rooms has nothing to furnish",
          });
        // The firm's own catalogue item for each kind of piece, where it has one: the estimate then has its rate.
        const catalogue = new Map<string, { id: string; name: string }>();
        for (const item of await findCatalogItems(tx, { activeOnly: true }))
          if (item.shapeKind && item.shapeKind !== "box" && !catalogue.has(item.shapeKind))
            catalogue.set(item.shapeKind, { id: item.id, name: item.name });
        const tenant = await tx.tenants.findUnique({
          where: { id: v.tenantId },
          select: { default_locale: true },
        });
        const names = loadMessages(LOCALES.find((l) => l === tenant?.default_locale) ?? "en").designs.items
          .kinds;
        for (const room of rooms) {
          const planRoom = level.rooms.find((r) => r.id === room.roomKey);
          if (!planRoom) continue;
          room.items = furnishRoom(level, planRoom).placed.map((piece) => ({
            catalogItemId: catalogue.get(piece.kind)?.id ?? null,
            description: catalogue.get(piece.kind)?.name ?? names[piece.kind],
            widthMm: mmText(piece.widthUm),
            heightMm: null,
            depthMm: mmText(piece.depthUm),
            quantity: "1",
            wallKey: piece.wall?.wallId ?? null,
            offsetMm: piece.wall ? mmText(piece.wall.fromCornerUm) : null,
            floorXMm: piece.floor ? mmText(piece.floor.xUm) : null,
            floorYMm: piece.floor ? mmText(piece.floor.yUm) : null,
            turnDeg: piece.floor ? piece.floor.turnDeg : null,
            shapeKind: piece.kind,
            floorMm: null,
            finish: null,
          }));
        }
      }
      const designId = await createDesign(tx, {
        tenantId: v.tenantId,
        userId: v.userId,
        projectId: id,
        floorPlanId: plan?.id ?? null,
        name: body.name,
        rooms,
      });
      // The look and the budget, when they were said at once: the style brings its own palette.
      if (body.style !== undefined || body.budgetTier !== undefined)
        await saveDesign(tx, {
          tenantId: v.tenantId,
          userId: v.userId,
          id: designId,
          design: {
            name: body.name,
            style: body.style ?? null,
            budgetTier: body.budgetTier ?? "standard",
            palette: body.style ? [...STYLE_PALETTES[body.style]] : [],
            brief: null,
            rooms,
          },
        });
      return this.view(tx, designId);
    });
  }

  @RequirePermissions("designs.read")
  @Get("designs/:id")
  @ApiZodResponse(200, designView)
  async get(@Param("id", idParam) id: string): Promise<DesignView> {
    return this.tdb.run((tx) => this.view(tx, id));
  }

  /**
   * Asks AI to suggest the words for a room of a draft design, for the client's deck (Phase 3 S13). The room is
   * sent as it stands in the form, saved or not; nothing about money is part of it. The answer is a job: answered
   * at once from an earlier answer to the same room, waiting for the worker, or ended on "by hand" with the
   * reason (AI not on, the notice not accepted, the month's allowance used up). The words are only ever a
   * suggestion: the designer reads them and decides, and saves the design as always.
   */
  @RequirePermissions("designs.write", "ai.use")
  @AuditEntity({ type: "ai_job" })
  @Post("designs/:id/words")
  @HttpCode(202)
  @ApiZodBody(suggestRoomWordsSchema)
  @ApiZodResponse(202, roomWordsView, "Accepted")
  async suggestWords(
    @Param("id", idParam) id: string,
    @ZodBody(suggestRoomWordsSchema) body: SuggestRoomWordsInput,
    @Headers("x-actor-country") country?: string,
  ): Promise<RoomWordsView> {
    const row = await this.tdb.run((tx) => this.design(tx, id));
    if (row.status !== "draft") throw wrongState();
    const job = await this.ai.ask({
      task: "text.generate",
      audience: "staff",
      promptVersion: ROOM_WORDS_PROMPT,
      input: roomWordsInput(body),
      subject: { kind: "design", id },
      actorCountry: countryOf(country),
    });
    return roomWords(job, this.ai.finalPath(job.task));
  }

  /** How a suggestion for a room's words stands now: the page asks again while it is waiting. */
  @RequirePermissions("designs.write", "ai.use")
  @Get("designs/:id/words/:jobId")
  @ApiZodResponse(200, roomWordsView)
  async words(
    @Param("id", idParam) id: string,
    @Param("jobId", idParam) jobId: string,
  ): Promise<RoomWordsView> {
    const userId = this.viewer().userId;
    return this.tdb.run(async (tx) => {
      await this.design(tx, id);
      const job = await findAiJob(tx, jobId);
      // Only the person who asked, and only a job that was about this design.
      const mine =
        userId !== null && job?.createdBy === userId && job.subjectKind === "design" && job.subjectId === id
          ? job
          : null;
      if (!mine) throw notFound("Suggestion");
      return roomWords(mine, this.ai.finalPath(mine.task));
    });
  }

  /** The lines of a design that have a place and a size, as a scene takes them. */
  private sceneLines(row: DesignRow): SceneLine[] {
    return row.rooms.flatMap((room, r) =>
      room.items.flatMap((item, i): SceneLine[] => {
        const onFloor = item.floorXMm !== null && item.floorYMm !== null && item.turnDeg !== null;
        const atWall = item.wallKey !== null && item.offsetMm !== null;
        if (room.roomKey === null || item.widthMm === null || item.depthMm === null || !(onFloor || atWall))
          return [];
        return [
          {
            key: `${String(r + 1)}.${String(i + 1)}`,
            roomId: room.roomKey,
            ...(onFloor
              ? {
                  floor: {
                    xUm: umOfMmText(item.floorXMm ?? "0"),
                    yUm: umOfMmText(item.floorYMm ?? "0"),
                    turnDeg: item.turnDeg ?? 0,
                  },
                }
              : { wallId: item.wallKey ?? "", fromCornerUm: umOfMmText(item.offsetMm ?? "0") }),
            widthUm: umOfMmText(item.widthMm),
            depthUm: umOfMmText(item.depthMm),
            heightUm: item.heightMm === null ? null : umOfMmText(item.heightMm),
            floorUm: item.floorMm === null ? null : umOfMmText(item.floorMm),
            kind: SCENE_KINDS.find((kind) => kind === item.shapeKind) ?? "box",
            finish: item.finish,
          },
        ];
      }),
    );
  }

  /** A design's renders, newest first, and whether one can be asked for. */
  @RequirePermissions("designs.read")
  @Get("designs/:id/renders")
  @ApiZodResponse(200, rendersView)
  async renders(@Param("id", idParam) id: string): Promise<z.infer<typeof rendersView>> {
    return this.tdb.run(async (tx) => {
      const row = await this.design(tx, id);
      const enabled = this.env.RENDER_PROVIDER !== "off";
      return {
        enabled,
        canRender: enabled && row.floorPlanId !== null && this.steps(row).includes("save"),
        items: (await findDesignRenders(tx, id)).map(toRender),
      };
    });
  }

  /**
   * Asks for a photo-like render of a draft design from a place to look from (ADR-0013). The scene as it stands
   * now is kept with the request and handed to the render worker; the picture arrives among the design's
   * pictures when it is done. The same scene, view and quality is rendered once: asking again gives the render
   * that is there. Each workspace has an allowance of drafts and of final renders a day.
   */
  @RequirePermissions("designs.write")
  @AuditEntity({ type: "design_render", captureResult: true })
  @Post("designs/:id/renders")
  @HttpCode(202)
  @ApiZodBody(requestRenderSchema)
  @ApiZodResponse(202, renderView, "Accepted")
  async requestRender(
    @Param("id", idParam) id: string,
    @ZodBody(requestRenderSchema) body: RequestRenderInput,
  ): Promise<RenderView> {
    const v = this.viewer();
    if (this.env.RENDER_PROVIDER === "off")
      throw new ConflictException({
        code: "render_off",
        message: "Rendering is switched off on this server",
      });
    return this.tdb.run(async (tx) => {
      const row = await this.design(tx, id);
      if (row.status !== "draft") throw wrongState();
      const [plan] = row.floorPlanId ? await findFloorPlans(tx, { id: row.floorPlanId }) : [];
      if (!plan) throw notFound("Scene");
      let drawn: FloorPlan;
      try {
        drawn = readFloorPlan(plan.data);
      } catch (err) {
        if (err instanceof FloorPlanError) throw notFound("Scene");
        throw err;
      }
      const scene = sceneOf(drawn, this.sceneLines(row));
      const sceneHash = createHash("sha256")
        .update(JSON.stringify({ scene, camera: body.camera, quality: body.quality }))
        .digest("hex");
      // A render whose worker died is given up first, so that its view can be asked for again.
      await failLostRenders(tx, id);
      const same = await findSameRender(tx, { designId: id, sceneHash });
      if (same) return toRender(same);
      if ((await findDesignPictures(tx, id)).length >= DESIGN_PICTURES_MAX) throw tooManyPictures();
      const period = new Date().toISOString().slice(0, 10);
      const quota = await consumeQuota(tx, {
        tenantId: v.tenantId,
        scope: "render",
        key: body.quality,
        period,
        cap: body.quality === "final" ? this.env.RENDER_FINAL_DAILY_CAP : this.env.RENDER_DRAFT_DAILY_CAP,
      });
      if (!quota.allowed)
        throw new HttpException(
          { code: "render_allowance", message: "Today's renders for this workspace are used up" },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      if (quota.crossed80) {
        await tx.audit_events.create({
          data: {
            tenant_id: v.tenantId,
            actor_kind: "system",
            action: "system.quota.80_percent",
            entity_type: "quota",
            entity_id: `render:${body.quality}:${period}`,
            after: { used: quota.used, cap: quota.cap },
          },
        });
        await notifyQuotaWarning(tx, {
          scope: "render",
          key: body.quality,
          used: quota.used,
          cap: quota.cap,
        });
      }
      const made = await createDesignRender(tx, {
        tenantId: v.tenantId,
        userId: v.userId,
        designId: id,
        title: body.title,
        quality: body.quality,
        scene,
        camera: body.camera,
        sceneHash,
      });
      try {
        // Inside the transaction: if the queue cannot take the job, nothing was asked for and it can be tried again.
        await this.queue.enqueue("design-render", { tenantId: v.tenantId, renderId: made.id }, "render");
      } catch {
        throw new ServiceUnavailableException({
          code: "queue_unavailable",
          message: "The render could not be started right now. Please try again in a moment.",
        });
      }
      return toRender(made);
    });
  }

  /**
   * The design as one scene, for the 3D view: the walls and floors of the plan it stands on, and every line that
   * has a place and a size, built from its parts. "Not found" for a design that stands on no plan that can be
   * drawn.
   */
  @RequirePermissions("designs.read")
  @Get("designs/:id/scene")
  @ApiZodResponse(200, sceneView)
  async scene(@Param("id", idParam) id: string): Promise<Scene> {
    return this.tdb.run(async (tx) => {
      const row = await this.design(tx, id);
      const [plan] = row.floorPlanId ? await findFloorPlans(tx, { id: row.floorPlanId }) : [];
      if (!plan) throw notFound("Scene");
      let drawn: FloorPlan;
      try {
        drawn = readFloorPlan(plan.data);
      } catch (err) {
        if (err instanceof FloorPlanError) throw notFound("Scene");
        throw err;
      }
      const lines = this.sceneLines(row);
      return sceneOf(drawn, lines);
    });
  }

  /** What the furnishing screen works from: the plan, and the lines of its rooms with their sizes and places. */
  @RequirePermissions("designs.read")
  @Get("designs/:id/furnishing")
  @ApiZodResponse(200, furnishingView)
  async furnishing(@Param("id", idParam) id: string): Promise<FurnishingView> {
    return this.tdb.run(async (tx) => {
      const row = await this.design(tx, id);
      const [plan] = row.floorPlanId ? await findFloorPlans(tx, { id: row.floorPlanId }) : [];
      if (!plan) throw notFound("Scene");
      try {
        readFloorPlan(plan.data);
      } catch (err) {
        if (err instanceof FloorPlanError) throw notFound("Scene");
        throw err;
      }
      const um = (mm: string | null): number | null => (mm === null ? null : umOfMmText(mm));
      return {
        plan: plan.data,
        lengthUnit: (await this.units(tx)).lengthUnit,
        canPlace: this.steps(row).includes("save"),
        lines: row.rooms.flatMap((room, r) =>
          room.roomKey === null
            ? []
            : room.items.map((item, i) => ({
                room: r,
                item: i,
                roomKey: room.roomKey ?? "",
                roomName: room.name,
                description: item.description,
                wallKey: item.wallKey,
                fromCornerUm: um(item.offsetMm),
                floor:
                  item.floorXMm !== null && item.floorYMm !== null && item.turnDeg !== null
                    ? {
                        xUm: umOfMmText(item.floorXMm),
                        yUm: umOfMmText(item.floorYMm),
                        turnDeg: item.turnDeg,
                      }
                    : null,
                widthUm: um(item.widthMm),
                depthUm: um(item.depthMm),
                heightUm: um(item.heightMm),
                floorUm: um(item.floorMm),
                kind: item.shapeKind,
                finish: item.finish,
              })),
        ),
      };
    });
  }

  /**
   * Says where lines of a draft stand, as the furnishing screen leaves them: the wall and the distance from the
   * corner of each line that is named, or neither for one that is taken off its wall. Nothing else of the design
   * changes. What does not fit is still saved, and said in the answer line by line, as when the design is saved.
   */
  @RequirePermissions("designs.write")
  @AuditEntity({ type: "design" })
  @Put("designs/:id/places")
  @ApiZodBody(placeDesignItemsSchema)
  @ApiZodResponse(200, designView)
  async place(
    @Param("id", idParam) id: string,
    @ZodBody(placeDesignItemsSchema) body: PlaceDesignItemsInput,
  ): Promise<DesignView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const row = await this.design(tx, id);
      if (row.status !== "draft") throw wrongState();
      for (const place of body.places) {
        const line = row.rooms[place.room]?.items[place.item];
        if (!line || row.rooms[place.room]?.roomKey === null)
          throw new ConflictException({
            code: "lines_changed",
            message: "The design's lines are not the ones that were placed any more",
          });
      }
      const placed = await placeDesignItems(tx, {
        id,
        userId: v.userId,
        places: body.places.map((place) => ({
          room: place.room,
          item: place.item,
          wallKey: place.wallKey,
          offsetMm: place.wallKey === null ? null : mmText(place.fromCornerUm ?? 0),
          floor: place.floor
            ? { xMm: mmText(place.floor.xUm), yMm: mmText(place.floor.yUm), turnDeg: place.floor.turnDeg }
            : null,
        })),
      });
      if (!placed) throw wrongState();
      return this.view(tx, id);
    });
  }

  /** Writes a draft again as a whole: its head, its rooms and the items in them. */
  @RequirePermissions("designs.write")
  @AuditEntity({ type: "design" })
  @Put("designs/:id")
  @ApiZodBody(saveDesignSchema)
  @ApiZodResponse(200, designView)
  async save(
    @Param("id", idParam) id: string,
    @ZodBody(saveDesignSchema) body: SaveDesignInput,
  ): Promise<DesignView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const row = await this.design(tx, id);
      if (row.status !== "draft") throw wrongState();
      const rooms = await this.written(tx, body.rooms, (await this.units(tx)).lengthUnit);
      const saved = await saveDesign(tx, {
        tenantId: v.tenantId,
        userId: v.userId,
        id,
        design: {
          name: body.name,
          style: body.style ?? null,
          budgetTier: body.budgetTier,
          palette: body.palette,
          brief: body.brief ?? null,
          rooms,
        },
      });
      if (!saved) throw wrongState();
      return this.view(tx, id);
    });
  }

  private async move(
    id: string,
    step: "submit" | "approve" | "send_back" | "reopen",
    note?: string,
  ): Promise<DesignView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const row = await this.design(tx, id);
      if (!this.steps(row).includes(step)) throw wrongState();
      if (step === "submit" && row.roomCount === 0)
        throw new ConflictException({
          code: "design_empty",
          message: "A design without rooms has nothing to review",
        });
      const moved = await moveDesign(tx, {
        id,
        userId: v.userId,
        step,
        ...(note === undefined ? {} : { note }),
      });
      if (!moved) throw wrongState();
      return this.view(tx, id);
    });
  }

  /** Sends a draft to review. It then waits, unchanged, for someone who may approve it. */
  @RequirePermissions("designs.write")
  @AuditEntity({ type: "design" })
  @Post("designs/:id/submit")
  @HttpCode(200)
  @ApiZodResponse(200, designView)
  async submit(@Param("id", idParam) id: string): Promise<DesignView> {
    return this.move(id, "submit");
  }

  @RequirePermissions("designs.review")
  @AuditEntity({ type: "design" })
  @Post("designs/:id/approve")
  @HttpCode(200)
  @ApiZodResponse(200, designView)
  async approve(@Param("id", idParam) id: string): Promise<DesignView> {
    return this.move(id, "approve");
  }

  /** Sends a design back from review with the reason; it is a draft again, and the note stays with it. */
  @RequirePermissions("designs.review")
  @AuditEntity({ type: "design" })
  @Post("designs/:id/send-back")
  @HttpCode(200)
  @ApiZodBody(designSendBackSchema)
  @ApiZodResponse(200, designView)
  async sendBack(
    @Param("id", idParam) id: string,
    @ZodBody(designSendBackSchema) body: z.infer<typeof designSendBackSchema>,
  ): Promise<DesignView> {
    return this.move(id, "send_back", body.note);
  }

  /** Opens an approved design again, as its next version, to be changed and reviewed anew. */
  @RequirePermissions("designs.review")
  @AuditEntity({ type: "design" })
  @Post("designs/:id/reopen")
  @HttpCode(200)
  @ApiZodResponse(200, designView)
  async reopen(@Param("id", idParam) id: string): Promise<DesignView> {
    return this.move(id, "reopen");
  }

  /**
   * Shows an approved design to the project's client in the portal (Phase 3 S9), for them to approve or to ask
   * for changes. Only a design that was approved inside the firm can be shown. Showing it starts a new round:
   * an earlier answer of the client's no longer stands.
   */
  @RequirePermissions("designs.review")
  @AuditEntity({ type: "design" })
  @Post("designs/:id/share")
  @HttpCode(200)
  @ApiZodResponse(200, designView)
  async share(@Param("id", idParam) id: string): Promise<DesignView> {
    return this.shown(id, true);
  }

  /** Takes a design back from the client's view. Their answer, if they gave one, stays on record. */
  @RequirePermissions("designs.review")
  @AuditEntity({ type: "design" })
  @Post("designs/:id/unshare")
  @HttpCode(200)
  @ApiZodResponse(200, designView)
  async unshare(@Param("id", idParam) id: string): Promise<DesignView> {
    return this.shown(id, false);
  }

  private shown(id: string, shared: boolean): Promise<DesignView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      await this.design(tx, id);
      if (!(await shareDesign(tx, { id, userId: v.userId, shared }))) throw wrongState();
      return this.view(tx, id);
    });
  }

  /** Removes a draft. A design that went to review stays on record. */
  @RequirePermissions("designs.write")
  @AuditEntity({ type: "design" })
  @Delete("designs/:id")
  @HttpCode(204)
  @ApiResponse({ status: 204, description: "Removed" })
  async remove(@Param("id", idParam) id: string): Promise<void> {
    const stale = await this.tdb.run(async (tx) => {
      const row = await this.design(tx, id);
      if (row.status !== "draft") throw wrongState();
      // The design's pictures go with it: nothing is left behind in the object store.
      const keys: string[] = [];
      for (const file of await findAttachments(tx, { kind: "design_picture", entityId: id })) {
        const key = await deleteAttachment(tx, { kind: "design_picture", entityId: id, id: file.id });
        if (key) keys.push(key);
      }
      if (!(await deleteDesign(tx, id))) throw wrongState();
      return keys;
    });
    for (const key of stale) await this.storage.delete(key).catch(() => undefined);
  }

  /**
   * Adds a picture to a draft: a render of a room, a JPEG or a PNG as the body of the request, its name in the
   * `X-File-Name` header and what its page of the deck is called in `X-Picture-Title` (both percent-encoded;
   * without a title the file's name stands in). It goes to the end and into the deck. The file is kept as it was
   * sent. `X-Picture-Source: view` marks a picture that was taken from the 3D view; anything else is an upload.
   */
  @RequirePermissions("designs.write")
  @AuditEntity({ type: "design" })
  @Post("designs/:id/pictures/:pictureId")
  @HttpCode(200)
  @ApiZodResponse(200, designView)
  async addPicture(
    @Param("id", idParam) id: string,
    @Param("pictureId", idParam) pictureId: string,
    @Body() body: unknown,
    @Headers("x-file-name") rawName: string | undefined,
    @Headers("x-picture-title") rawTitle: string | undefined,
    @Headers("x-picture-source") rawSource: string | undefined,
  ): Promise<DesignView> {
    const v = this.viewer();
    if (!Buffer.isBuffer(body) || body.length === 0)
      throw new BadRequestException({
        code: "file_missing",
        message: "Send the picture as the body of the request",
      });
    const type = sniffUploadType(body);
    if (type !== "image/jpeg" && type !== "image/png")
      throw new BadRequestException({ code: "file_kind", message: "The picture is a JPEG or a PNG" });
    const decoded = (raw: string | undefined): string => {
      try {
        return decodeURIComponent(raw ?? "");
      } catch {
        return "";
      }
    };
    const fileName = safeFileName(decoded(rawName), type);
    const title = (decoded(rawTitle).replace(/\s+/g, " ").trim() || fileName.replace(/\.[a-z]+$/, "")).slice(
      0,
      DESIGN_PICTURE_TITLE_MAX,
    );
    const sha256 = createHash("sha256").update(body).digest("hex");
    const before = await this.tdb.run(async (tx) => {
      const row = await this.design(tx, id);
      const files = await findAttachments(tx, { kind: "design_picture", entityId: id });
      // The same picture sent again: nothing to do.
      if (files.some((f) => f.id === pictureId)) return this.view(tx, id);
      if (row.status !== "draft") throw wrongState();
      if (files.length >= DESIGN_PICTURES_MAX) throw tooManyPictures();
      return null;
    });
    if (before) return before;
    const key = attachmentKey(v.tenantId, "design_picture", id, pictureId, type);
    // The file first, then the rows that point at it: a row never points at nothing.
    await this.storage.put(key, body, type).catch(() => {
      throw new ServiceUnavailableException({
        code: "storage_unavailable",
        message: "The picture cannot be kept right now. Please try again in a moment.",
      });
    });
    try {
      return await this.tdb.run(async (tx) => {
        await this.design(tx, id);
        const file = await addAttachment(tx, {
          id: pictureId,
          tenantId: v.tenantId,
          userId: v.userId,
          kind: "design_picture",
          entityId: id,
          fileName,
          contentType: type,
          bytes: body.length,
          sha256,
          objectKey: key,
          max: DESIGN_PICTURES_MAX,
        });
        if (!file) throw tooManyPictures();
        const added = await addDesignPicture(tx, {
          id: pictureId,
          tenantId: v.tenantId,
          userId: v.userId,
          designId: id,
          title,
          // A render is recorded by the render service, never by a caller's word.
          source: rawSource === "view" ? "view" : "upload",
        });
        if (!added) throw wrongState();
        return this.view(tx, id);
      });
    } catch (err) {
      await this.storage.delete(key).catch(() => undefined);
      throw err;
    }
  }

  /**
   * Writes a draft's pictures again as a list: their order, what each is called and whether it goes into the
   * deck. The list names every picture of the design once.
   */
  @RequirePermissions("designs.write")
  @AuditEntity({ type: "design" })
  @Put("designs/:id/pictures")
  @ApiZodBody(arrangeDesignPicturesSchema)
  @ApiZodResponse(200, designView)
  async arrangePictures(
    @Param("id", idParam) id: string,
    @ZodBody(arrangeDesignPicturesSchema) body: ArrangeDesignPicturesInput,
  ): Promise<DesignView> {
    return this.tdb.run(async (tx) => {
      const row = await this.design(tx, id);
      if (row.status !== "draft") throw wrongState();
      const there = new Set((await findDesignPictures(tx, id)).map((picture) => picture.id));
      const named = new Set(body.pictures.map((picture) => picture.id));
      if (
        named.size !== body.pictures.length ||
        named.size !== there.size ||
        [...named].some((p) => !there.has(p))
      )
        throw new ConflictException({
          code: "pictures_changed",
          message: "The design's pictures are not the ones in the list any more",
        });
      if (!(await arrangeDesignPictures(tx, { designId: id, pictures: body.pictures }))) throw wrongState();
      return this.view(tx, id);
    });
  }

  /** A picture of the design as it was added, checked against the checksum that was recorded then. */
  @RequirePermissions("designs.read")
  @Get("designs/:id/pictures/:pictureId/file")
  @ApiProduces("image/jpeg", "image/png")
  @ApiResponse({ status: 200, description: "The picture" })
  async pictureFile(
    @Param("id", idParam) id: string,
    @Param("pictureId", idParam) pictureId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const found = await this.tdb.run(async (tx) => {
      await this.design(tx, id);
      const [file] = await findAttachments(tx, { kind: "design_picture", entityId: id, id: pictureId });
      if (!file) throw notFound("Picture");
      return file;
    });
    const file = await this.storage.get(found.objectKey).catch(() => {
      throw new ServiceUnavailableException({
        code: "storage_unavailable",
        message: "The picture cannot be read right now. Please try again in a moment.",
      });
    });
    if (!file || createHash("sha256").update(file.body).digest("hex") !== found.sha256)
      throw new ConflictException({
        code: "file_damaged",
        message: "The stored picture is missing or has changed",
      });
    res.setHeader("Content-Type", found.contentType);
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    return new StreamableFile(file.body);
  }

  /** Takes a picture out of a draft, and its file out of the store. */
  @RequirePermissions("designs.write")
  @AuditEntity({ type: "design" })
  @Delete("designs/:id/pictures/:pictureId")
  @HttpCode(200)
  @ApiZodResponse(200, designView)
  async removePicture(
    @Param("id", idParam) id: string,
    @Param("pictureId", idParam) pictureId: string,
  ): Promise<DesignView> {
    const { view, stale } = await this.tdb.run(async (tx) => {
      const row = await this.design(tx, id);
      if (row.status !== "draft") throw wrongState();
      const stale = await deleteAttachment(tx, { kind: "design_picture", entityId: id, id: pictureId });
      if (!stale) throw notFound("Picture");
      return { view: await this.view(tx, id), stale };
    });
    await this.storage.delete(stale).catch(() => undefined);
    return view;
  }

  /**
   * Asks for the design deck: the design as a PDF for the client, in a language: a cover, the floor plan (the
   * drawing as it was received when the plan has one, and the plan as drawn), a page for each picture that goes
   * into the deck, and, unless `appendix` is false, the pages that list the look, the choices and the sizes. The
   * same content is printed once. A design that is not approved yet prints with "Draft" on it.
   */
  @RequirePermissions("designs.read")
  @AuditEntity({ type: "design_document" })
  @Post("designs/:id/pdf")
  @HttpCode(202)
  @ApiZodBody(deckRequest)
  @ApiZodResponse(202, printedView, "Accepted")
  async requestPdf(
    @Param("id", idParam) id: string,
    @ZodBody(deckRequest) body: z.infer<typeof deckRequest>,
  ): Promise<PrintedView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const view = await this.view(tx, id);
      const pictures = (await findDesignPictures(tx, id)).filter((picture) => picture.inDeck);
      if (view.roomCount === 0 && pictures.length === 0)
        throw new ConflictException({
          code: "design_empty",
          message: "A design without rooms and without pictures has nothing to show",
        });
      const row = await this.design(tx, id);
      const project = await this.project(tx, row.projectId);
      const tenant = await tx.tenants.findUnique({
        where: { id: v.tenantId },
        select: { name: true, default_locale: true },
      });
      const locale = body.locale ?? LOCALES.find((l) => l === tenant?.default_locale) ?? "en";
      const { letterhead, logo } = await readLetterhead(tx);
      const [plan] = row.floorPlanId ? await findFloorPlans(tx, { id: row.floorPlanId }) : [];
      let drawing: ReturnType<typeof drawingOf> = null;
      if (plan) {
        try {
          drawing = drawingOf(readFloorPlan(plan.data));
        } catch (err) {
          if (!(err instanceof FloorPlanError)) throw err;
        }
      }
      const areaOf = new Map(
        (plan?.rooms ?? []).map((room) => [room.key, areaIn(um2OfMm2Text(room.areaMm2), view.areaUnit)]),
      );
      // The drawing as it was received (the builder's plan), when the plan was traced over one.
      const [received] = plan
        ? await findAttachments(tx, { kind: "floor_plan_source", entityId: plan.id })
        : [];
      const document: DeckDocumentInput = {
        locale,
        letterhead: { name: tenant?.name ?? "", logo: null, ...letterhead },
        project: project.name,
        client: project.client.name,
        design: {
          name: view.name,
          version: view.version,
          style: view.style,
          budgetTier: view.budgetTier,
          palette: view.palette,
          brief: view.brief,
          approved: view.status === "approved",
        },
        areaUnit: view.areaUnit,
        appendix: body.appendix ?? true,
        planPicture: received ? { src: null } : null,
        pictures: pictures.map((picture) => ({ title: picture.title, src: null })),
        plan:
          plan && drawing
            ? {
                name: plan.name,
                // A plan typed as a list has its rooms side by side, not where they are: it is not drawn for a client.
                drawn: plan.sourceKind !== "form",
                totalArea: areaIn(um2OfMm2Text(plan.areaMm2), view.areaUnit),
                box: drawing.box,
                rooms: drawing.rooms.map((room) => ({
                  name: room.name,
                  area: areaOf.get(room.id) ?? "",
                  points: room.points,
                  middle: room.middle,
                  width: room.width,
                })),
                walls: drawing.walls,
                gaps: drawing.gaps,
              }
            : null,
        rooms: view.rooms.map((room) => ({
          name: room.name,
          type: room.type,
          area: room.area,
          choices: (["finishes", "lighting", "ceiling", "flooring", "walls"] as const).flatMap((aspect) =>
            room[aspect] ? [{ aspect, text: room[aspect] }] : [],
          ),
          notes: room.notes,
          items: room.items.map((item) => ({
            description: item.description,
            size: [item.width, item.height, item.depth].filter((side) => side !== null).join(" x ") || null,
            quantity: item.quantity,
          })),
        })),
      };
      const printed = await this.printed.request(tx, {
        kind: "design_deck",
        entityId: id,
        locale,
        input: {
          document,
          logo: logo ? { key: logo.key, sha256: logo.sha256, contentType: logo.contentType } : null,
          // Where the worker finds each picture, in the order of the pages; the checksum makes a changed
          // picture a different deck.
          planPicture: received
            ? { key: received.objectKey, sha256: received.sha256, contentType: received.contentType }
            : null,
          pictures: pictures.map((picture) => ({
            key: picture.objectKey,
            sha256: picture.sha256,
            contentType: picture.contentType,
          })),
        },
      });
      return this.printed.view(printed, printedFileName("", locale, "design-deck"));
    });
  }

  @RequirePermissions("designs.read")
  @Get("designs/:id/pdf/:documentId")
  @ApiZodResponse(200, printedView)
  async pdfState(
    @Param("id", idParam) id: string,
    @Param("documentId", idParam) documentId: string,
  ): Promise<PrintedView> {
    return this.tdb.run(async (tx) => {
      await this.design(tx, id);
      const row = await this.printed.find(tx, "design_deck", id, documentId);
      return this.printed.view(row, printedFileName("", row.locale, "design-deck"));
    });
  }

  @RequirePermissions("designs.read")
  @Get("designs/:id/pdf/:documentId/file")
  @ApiProduces("application/pdf")
  @ApiResponse({ status: 200, description: "The PDF" })
  async pdfFile(
    @Param("id", idParam) id: string,
    @Param("documentId", idParam) documentId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const row = await this.tdb.run(async (tx) => {
      await this.design(tx, id);
      return this.printed.find(tx, "design_deck", id, documentId);
    });
    return this.printed.send(res, row, printedFileName("", row.locale, "design-deck"));
  }
}
