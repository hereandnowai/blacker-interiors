import type { BudgetTier, DesignItemKind, DesignStatus, DesignStyle } from "@designos/config";
import { Prisma } from "./generated/client.js";
import { assertUuid, type TenantTx } from "./client.js";

/**
 * A project's designs (PRD M4; Phase 3 S6). A design is written as a whole: its head, its rooms and the items
 * in them are replaced together, and only while it is a draft. Lengths are text, exact: millimetres with up to
 * three decimals. Row-level security scopes every query to the tenant.
 */
export interface DesignItemRow {
  catalogItemId: string | null;
  /** The catalogue item's name as it is now, when the line was picked from the catalogue. */
  catalogItemName: string | null;
  description: string;
  widthMm: string | null;
  heightMm: string | null;
  depthMm: string | null;
  quantity: string;
  /** Where it stands: the wall's id in the floor plan and how far from the room's corner; both or neither. */
  wallKey: string | null;
  offsetMm: string | null;
  /** Or free on the floor: its middle from the room's corner, and its turn in degrees; all three or none. */
  floorXMm: string | null;
  floorYMm: string | null;
  turnDeg: number | null;
  /** How it is built, how far its foot is from the floor (null: what is usual for its kind), and its colour. */
  shapeKind: DesignItemKind;
  floorMm: string | null;
  finish: string | null;
}

export interface DesignRoomRow {
  roomKey: string | null;
  name: string;
  type: string;
  finishes: string | null;
  lighting: string | null;
  ceiling: string | null;
  flooring: string | null;
  walls: string | null;
  notes: string | null;
  items: DesignItemRow[];
}

export type DesignClientDecision = "approved" | "changes_requested";

export interface DesignRow {
  id: string;
  projectId: string;
  floorPlanId: string | null;
  floorPlanName: string | null;
  floorPlanStatus: string | null;
  name: string;
  style: DesignStyle | null;
  budgetTier: BudgetTier;
  palette: string[];
  brief: string | null;
  status: DesignStatus;
  version: number;
  submittedByName: string | null;
  submittedAt: Date | null;
  reviewedByName: string | null;
  reviewedAt: Date | null;
  reviewNote: string | null;
  /**
   * The client's side (Phase 3 S9): when the design was shown to them, and their last answer with the version it
   * was about. An answer stays when the design is opened again, for whoever revises it.
   */
  client: {
    sharedAt: Date | null;
    decision: DesignClientDecision | null;
    decidedAt: Date | null;
    decisionVersion: number | null;
    note: string | null;
  };
  roomCount: number;
  itemCount: number;
  /** Empty in a list, where the rooms are not read. */
  rooms: DesignRoomRow[];
  createdAt: Date;
  updatedAt: Date;
}

/** Designs, oldest first: one by its id (with its rooms and their items), or a project's (heads only). */
export async function findDesigns(
  tx: TenantTx,
  o: { id?: string; projectId?: string },
): Promise<DesignRow[]> {
  if (o.id) assertUuid(o.id, "design id");
  if (o.projectId) assertUuid(o.projectId, "project id");
  if (!o.id && !o.projectId) throw new Error("A design is asked for by its id or by its project");
  const where = o.id ? Prisma.sql`d.id = ${o.id}::uuid` : Prisma.sql`d.project_id = ${o.projectId}::uuid`;
  const heads = await tx.$queryRaw<
    {
      id: string;
      project_id: string;
      floor_plan_id: string | null;
      floor_plan_name: string | null;
      floor_plan_status: string | null;
      name: string;
      style: DesignStyle | null;
      budget_tier: BudgetTier;
      palette: string[];
      brief: string | null;
      status: DesignStatus;
      version: number;
      submitted_by_name: string | null;
      submitted_at: Date | null;
      reviewed_by_name: string | null;
      reviewed_at: Date | null;
      review_note: string | null;
      client_shared_at: Date | null;
      client_decision: DesignClientDecision | null;
      client_decided_at: Date | null;
      client_decision_version: number | null;
      client_note: string | null;
      room_count: number;
      item_count: number;
      created_at: Date;
      updated_at: Date;
    }[]
  >`
    SELECT d.id, d.project_id, d.floor_plan_id, fp.name AS floor_plan_name, fp.status AS floor_plan_status,
           d.name, d.style, d.budget_tier, d.palette, d.brief, d.status, d.version,
           coalesce(su.display_name, su.email) AS submitted_by_name, d.submitted_at,
           coalesce(ru.display_name, ru.email) AS reviewed_by_name, d.reviewed_at, d.review_note,
           d.client_shared_at, d.client_decision, d.client_decided_at, d.client_decision_version, d.client_note,
           (SELECT count(*)::int FROM app.design_rooms r WHERE r.design_id = d.id) AS room_count,
           (SELECT count(*)::int FROM app.design_items i
              JOIN app.design_rooms r ON r.id = i.design_room_id WHERE r.design_id = d.id) AS item_count,
           d.created_at, d.updated_at
      FROM app.designs d
      LEFT JOIN app.floor_plans fp ON fp.id = d.floor_plan_id
      LEFT JOIN platform.users su ON su.id = d.submitted_by
      LEFT JOIN platform.users ru ON ru.id = d.reviewed_by
     WHERE ${where}
     ORDER BY d.created_at, d.id`;
  const rooms = o.id
    ? await tx.$queryRaw<
        {
          id: string;
          room_key: string | null;
          name: string;
          room_type: string;
          finishes: string | null;
          lighting: string | null;
          ceiling: string | null;
          flooring: string | null;
          walls: string | null;
          notes: string | null;
        }[]
      >`
        SELECT id, room_key, name, room_type, finishes, lighting, ceiling, flooring, walls, notes
          FROM app.design_rooms WHERE design_id = ${o.id}::uuid ORDER BY position`
    : [];
  const items = o.id
    ? await tx.$queryRaw<
        {
          design_room_id: string;
          catalog_item_id: string | null;
          catalog_item_name: string | null;
          description: string;
          width_mm: string | null;
          height_mm: string | null;
          depth_mm: string | null;
          quantity: string;
          wall_key: string | null;
          offset_mm: string | null;
          floor_x_mm: string | null;
          floor_y_mm: string | null;
          turn_deg: number | null;
          shape_kind: DesignItemKind;
          floor_mm: string | null;
          finish: string | null;
        }[]
      >`
        SELECT i.design_room_id, i.catalog_item_id, c.name AS catalog_item_name, i.description,
               i.width_mm::text AS width_mm, i.height_mm::text AS height_mm, i.depth_mm::text AS depth_mm,
               i.quantity::text AS quantity, i.wall_key, i.offset_mm::text AS offset_mm,
               i.floor_x_mm::text AS floor_x_mm, i.floor_y_mm::text AS floor_y_mm, i.turn_deg, i.shape_kind,
               i.floor_mm::text AS floor_mm, i.finish
          FROM app.design_items i
          JOIN app.design_rooms r ON r.id = i.design_room_id
          LEFT JOIN app.catalog_items c ON c.id = i.catalog_item_id
         WHERE r.design_id = ${o.id}::uuid
         ORDER BY r.position, i.position`
    : [];
  return heads.map((d) => ({
    id: d.id,
    projectId: d.project_id,
    floorPlanId: d.floor_plan_id,
    floorPlanName: d.floor_plan_name,
    floorPlanStatus: d.floor_plan_status,
    name: d.name,
    style: d.style,
    budgetTier: d.budget_tier,
    palette: d.palette,
    brief: d.brief,
    status: d.status,
    version: d.version,
    submittedByName: d.submitted_by_name,
    submittedAt: d.submitted_at,
    reviewedByName: d.reviewed_by_name,
    reviewedAt: d.reviewed_at,
    reviewNote: d.review_note,
    client: {
      sharedAt: d.client_shared_at,
      decision: d.client_decision,
      decidedAt: d.client_decided_at,
      decisionVersion: d.client_decision_version,
      note: d.client_note,
    },
    roomCount: d.room_count,
    itemCount: d.item_count,
    rooms: rooms.map((room) => ({
      roomKey: room.room_key,
      name: room.name,
      type: room.room_type,
      finishes: room.finishes,
      lighting: room.lighting,
      ceiling: room.ceiling,
      flooring: room.flooring,
      walls: room.walls,
      notes: room.notes,
      items: items
        .filter((item) => item.design_room_id === room.id)
        .map((item) => ({
          catalogItemId: item.catalog_item_id,
          catalogItemName: item.catalog_item_name,
          description: item.description,
          widthMm: item.width_mm,
          heightMm: item.height_mm,
          depthMm: item.depth_mm,
          quantity: item.quantity,
          wallKey: item.wall_key,
          offsetMm: item.offset_mm,
          floorXMm: item.floor_x_mm,
          floorYMm: item.floor_y_mm,
          turnDeg: item.turn_deg,
          shapeKind: item.shape_kind,
          floorMm: item.floor_mm,
          finish: item.finish,
        })),
    })),
    createdAt: d.created_at,
    updatedAt: d.updated_at,
  }));
}

/** A room as it is written: what was chosen for it and the items in it. */
export type DesignRoomWrite = Omit<DesignRoomRow, "items"> & {
  items: Omit<DesignItemRow, "catalogItemName">[];
};

const DECIMAL = /^\d{1,11}(\.\d{1,3})?$/;
function assertDecimal(value: string | null, what: string): void {
  if (value !== null && !DECIMAL.test(value)) throw new Error(`${what} is not a plain decimal number`);
}

async function writeRooms(
  tx: TenantTx,
  o: { tenantId: string; userId: string | null; designId: string; rooms: readonly DesignRoomWrite[] },
): Promise<void> {
  await tx.$executeRaw`DELETE FROM app.design_rooms WHERE design_id = ${o.designId}::uuid`;
  for (const [position, room] of o.rooms.entries()) {
    const made = await tx.$queryRaw<{ id: string }[]>`
      INSERT INTO app.design_rooms (tenant_id, design_id, position, room_key, name, room_type, finishes, lighting,
                                    ceiling, flooring, walls, notes, created_by)
      VALUES (${o.tenantId}::uuid, ${o.designId}::uuid, ${position}, ${room.roomKey}, ${room.name}, ${room.type},
              ${room.finishes}, ${room.lighting}, ${room.ceiling}, ${room.flooring}, ${room.walls}, ${room.notes},
              ${o.userId}::uuid)
      RETURNING id`;
    const roomId = made[0]?.id ?? "";
    for (const [at, item] of room.items.entries()) {
      if (item.catalogItemId) assertUuid(item.catalogItemId, "catalogue item id");
      assertDecimal(item.widthMm, "A width");
      assertDecimal(item.heightMm, "A height");
      assertDecimal(item.depthMm, "A depth");
      assertDecimal(item.quantity, "A quantity");
      assertDecimal(item.offsetMm, "A distance from the corner");
      assertDecimal(item.floorMm, "A height from the floor");
      assertDecimal(item.floorXMm, "A place on the floor");
      assertDecimal(item.floorYMm, "A place on the floor");
      // On the floor means all three, and wins over a wall. At a wall means both: a wall without a distance, or
      // a distance without a wall, is not placed.
      const onFloor = item.floorXMm !== null && item.floorYMm !== null && item.turnDeg !== null;
      const placed = !onFloor && item.wallKey !== null && item.offsetMm !== null;
      await tx.$executeRaw`
        INSERT INTO app.design_items (tenant_id, design_room_id, position, catalog_item_id, description, width_mm,
                                      height_mm, depth_mm, quantity, wall_key, offset_mm, floor_x_mm,
                                      floor_y_mm, turn_deg, shape_kind, floor_mm, finish, created_by)
        VALUES (${o.tenantId}::uuid, ${roomId}::uuid, ${at}, ${item.catalogItemId}::uuid, ${item.description},
                ${item.widthMm}::numeric, ${item.heightMm}::numeric, ${item.depthMm}::numeric,
                ${item.quantity}::numeric, ${placed ? item.wallKey : null},
                ${placed ? item.offsetMm : null}::numeric, ${onFloor ? item.floorXMm : null}::numeric,
                ${onFloor ? item.floorYMm : null}::numeric, ${onFloor ? item.turnDeg : null}::smallint,
                ${item.shapeKind}, ${item.floorMm}::numeric,
                ${item.finish}, ${o.userId}::uuid)`;
    }
  }
}

/** Starts a design as a draft, with the rooms it begins with (those of the plan it stands on, or none). */
export async function createDesign(
  tx: TenantTx,
  o: {
    tenantId: string;
    userId: string | null;
    projectId: string;
    floorPlanId: string | null;
    name: string;
    rooms: readonly DesignRoomWrite[];
  },
): Promise<string> {
  assertUuid(o.tenantId, "tenant id");
  assertUuid(o.projectId, "project id");
  if (o.floorPlanId) assertUuid(o.floorPlanId, "floor plan id");
  if (o.userId) assertUuid(o.userId, "user id");
  const made = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO app.designs (tenant_id, project_id, floor_plan_id, name, created_by, updated_by)
    VALUES (${o.tenantId}::uuid, ${o.projectId}::uuid, ${o.floorPlanId}::uuid, ${o.name}, ${o.userId}::uuid,
            ${o.userId}::uuid)
    RETURNING id`;
  const id = made[0]?.id ?? "";
  await writeRooms(tx, { tenantId: o.tenantId, userId: o.userId, designId: id, rooms: o.rooms });
  return id;
}

/** Writes a draft again as a whole. False when the design is not there or is no longer a draft. */
export async function saveDesign(
  tx: TenantTx,
  o: {
    tenantId: string;
    userId: string | null;
    id: string;
    design: {
      name: string;
      style: DesignStyle | null;
      budgetTier: BudgetTier;
      palette: readonly string[];
      brief: string | null;
      rooms: readonly DesignRoomWrite[];
    };
  },
): Promise<boolean> {
  assertUuid(o.tenantId, "tenant id");
  assertUuid(o.id, "design id");
  if (o.userId) assertUuid(o.userId, "user id");
  const d = o.design;
  const changed = await tx.$executeRaw`
    UPDATE app.designs
       SET name = ${d.name}, style = ${d.style}, budget_tier = ${d.budgetTier}, palette = ${[...d.palette]}::text[],
           brief = ${d.brief}, updated_by = ${o.userId}::uuid
     WHERE id = ${o.id}::uuid AND status = 'draft'`;
  if (changed === 0) return false;
  await writeRooms(tx, { tenantId: o.tenantId, userId: o.userId, designId: o.id, rooms: d.rooms });
  return true;
}

/**
 * Says where lines of a draft stand, without writing the design again: each by its room's and its own place in
 * the design's order, with the wall it stands against and how far from the corner, or neither for a line that
 * stands nowhere. False when the design is not there, is no longer a draft, or a line that is named is not in it;
 * nothing is changed then.
 */
export async function placeDesignItems(
  tx: TenantTx,
  o: {
    id: string;
    userId: string | null;
    places: readonly {
      room: number;
      item: number;
      wallKey: string | null;
      offsetMm: string | null;
      /** On the floor instead, which wins over a wall. */
      floor?: { xMm: string; yMm: string; turnDeg: number } | null;
    }[];
  },
): Promise<boolean> {
  assertUuid(o.id, "design id");
  if (o.userId) assertUuid(o.userId, "user id");
  const draft = await tx.$executeRaw`
    UPDATE app.designs SET updated_by = ${o.userId}::uuid WHERE id = ${o.id}::uuid AND status = 'draft'`;
  if (draft === 0) return false;
  for (const place of o.places) {
    assertDecimal(place.offsetMm, "A distance from the corner");
    const floor = place.floor ?? null;
    assertDecimal(floor?.xMm ?? null, "A place on the floor");
    assertDecimal(floor?.yMm ?? null, "A place on the floor");
    const placed = floor === null && place.wallKey !== null && place.offsetMm !== null;
    const changed = await tx.$executeRaw`
      UPDATE app.design_items i
         SET wall_key = ${placed ? place.wallKey : null}, offset_mm = ${placed ? place.offsetMm : null}::numeric,
             floor_x_mm = ${floor?.xMm ?? null}::numeric, floor_y_mm = ${floor?.yMm ?? null}::numeric,
             turn_deg = ${floor?.turnDeg ?? null}::smallint
        FROM app.design_rooms r
       WHERE r.id = i.design_room_id AND r.design_id = ${o.id}::uuid
         AND r.position = ${place.room}::int AND i.position = ${place.item}::int`;
    // A line that is not there: the caller's transaction is given up, so nothing of this stays.
    if (changed === 0) return false;
  }
  return true;
}

/**
 * Moves a design from one state to the next: submitted for review, approved, sent back with a note, or opened
 * again as its next version. False when the design is not there or is not in the state it is moved from.
 */
export async function moveDesign(
  tx: TenantTx,
  o: {
    id: string;
    userId: string | null;
    step: "submit" | "approve" | "send_back" | "reopen";
    note?: string;
  },
): Promise<boolean> {
  assertUuid(o.id, "design id");
  if (o.userId) assertUuid(o.userId, "user id");
  const by = Prisma.sql`${o.userId}::uuid`;
  const changed =
    o.step === "submit"
      ? await tx.$executeRaw`
          UPDATE app.designs SET status = 'in_review', submitted_by = ${by}, submitted_at = now(), updated_by = ${by}
           WHERE id = ${o.id}::uuid AND status = 'draft'`
      : o.step === "approve"
        ? await tx.$executeRaw`
            UPDATE app.designs
               SET status = 'approved', reviewed_by = ${by}, reviewed_at = now(), review_note = NULL, updated_by = ${by}
             WHERE id = ${o.id}::uuid AND status = 'in_review'`
        : o.step === "send_back"
          ? await tx.$executeRaw`
              UPDATE app.designs
                 SET status = 'draft', reviewed_by = ${by}, reviewed_at = now(), review_note = ${o.note ?? null},
                     updated_by = ${by}
               WHERE id = ${o.id}::uuid AND status = 'in_review'`
          : await tx.$executeRaw`
              UPDATE app.designs
                 SET status = 'draft', version = version + 1, submitted_by = NULL, submitted_at = NULL,
                     reviewed_by = NULL, reviewed_at = NULL, review_note = NULL, updated_by = ${by},
                     client_shared_at = NULL, client_shared_by = NULL
               WHERE id = ${o.id}::uuid AND status = 'approved'`;
  return changed > 0;
}

/**
 * Shows an approved design to the client, or takes it back. Showing starts a new round: an earlier answer of the
 * client's is cleared (the audit log keeps it). False when the design is not approved, or is (not) shown already.
 */
export async function shareDesign(
  tx: TenantTx,
  o: { id: string; userId: string | null; shared: boolean },
): Promise<boolean> {
  assertUuid(o.id, "design id");
  if (o.userId) assertUuid(o.userId, "user id");
  const changed = o.shared
    ? await tx.$executeRaw`
        UPDATE app.designs
           SET client_shared_at = now(), client_shared_by = ${o.userId}::uuid, client_decision = NULL,
               client_decided_at = NULL, client_decision_version = NULL, client_note = NULL
         WHERE id = ${o.id}::uuid AND status = 'approved' AND client_shared_at IS NULL`
    : await tx.$executeRaw`
        UPDATE app.designs SET client_shared_at = NULL, client_shared_by = NULL
         WHERE id = ${o.id}::uuid AND client_shared_at IS NOT NULL`;
  return changed > 0;
}

/**
 * The client's answer to the design that was shown to them: once per showing. False when the design is not shown
 * (any more) or was answered already. Returns the version the answer is about.
 */
export async function decideDesignAsClient(
  tx: TenantTx,
  o: { id: string; decision: DesignClientDecision; note: string | null },
): Promise<number | null> {
  assertUuid(o.id, "design id");
  const rows = await tx.$queryRaw<{ version: number }[]>`
    UPDATE app.designs
       SET client_decision = ${o.decision}, client_decided_at = now(), client_decision_version = version,
           client_note = ${o.note}
     WHERE id = ${o.id}::uuid AND status = 'approved' AND client_shared_at IS NOT NULL AND client_decision IS NULL
    RETURNING version`;
  return rows[0]?.version ?? null;
}

/** Removes a draft with its rooms and items. False when it is not there or is no longer a draft. */
export async function deleteDesign(tx: TenantTx, id: string): Promise<boolean> {
  assertUuid(id, "design id");
  return (await tx.$executeRaw`DELETE FROM app.designs WHERE id = ${id}::uuid AND status = 'draft'`) > 0;
}

/** How many designs stand on a floor plan: such a plan is not removed. */
export async function countDesignsOnPlan(tx: TenantTx, floorPlanId: string): Promise<number> {
  assertUuid(floorPlanId, "floor plan id");
  const rows = await tx.$queryRaw<{ n: number }[]>`
    SELECT count(*)::int AS n FROM app.designs WHERE floor_plan_id = ${floorPlanId}::uuid`;
  return rows[0]?.n ?? 0;
}
