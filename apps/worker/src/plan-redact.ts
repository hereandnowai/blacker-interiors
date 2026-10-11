import { createHash } from "node:crypto";
import { planReadingKey, type CoverBox } from "@designos/config";
import {
  failPlanReading,
  findPlanReadings,
  planKnownNames,
  savePlanCover,
  savePlanFinding,
  type PlanReadingRow,
} from "@designos/db";
import { coverFor, findPersonalText, PictureError } from "@designos/integrations-redact";
import type { JobData } from "./jobs.js";
import { onceCommitted, type Deps } from "./processors.js";

export interface PlanRedactResult {
  /** `ready`: the covered copy is there. `review`: a person has to look. `skipped`: nothing was waiting. */
  status: "ready" | "review" | "failed" | "skipped";
  boxes?: number;
}

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

/**
 * Covers what is personal on a floor plan's picture, on this machine (Phase 3 S12; ADR-0011, PRD 12.4).
 *
 * First time round: the picture as received is turned, cut to the person's crop and sized; its text is read with
 * Tesseract; the rules say what is personal (with the names on record for the project's client); and if the
 * reading can be trusted the covered copy is made at once. If not, the reading waits for a person and nothing is
 * covered, so nothing can be sent.
 *
 * After a person's say: the same prepared picture is covered with exactly the boxes that person decided on.
 *
 * Nothing here sends anything anywhere: the only way out for a picture is the covered copy in our own store.
 */
export async function planRedact(
  deps: Deps,
  data: JobData<"plan-redact">,
  meta: { lastAttempt: boolean },
): Promise<PlanRedactResult> {
  const row = await onceCommitted<PlanReadingRow | undefined>(
    async () =>
      (await deps.db.withTenant(data.tenantId, (tx) => findPlanReadings(tx, { id: data.readingId })))[0],
    (found) => !found,
    { lastAttempt: meta.lastAttempt, what: "The reading to cover" },
  );
  if (row?.status !== "waiting") return { status: "skipped" };
  const fail = async (reason: string): Promise<PlanRedactResult> => {
    await deps.db.withTenant(data.tenantId, (tx) => failPlanReading(tx, { id: row.id, reason }));
    return { status: "failed" };
  };
  const { storage, ocr } = deps;
  if (!storage || !ocr) return fail("covering_off");
  const coveredKey = planReadingKey(data.tenantId, row.id, "covered");

  // After a person's say: cover the picture as it was worked on with exactly their boxes.
  if (row.reviewedAt) {
    const kept = row.preparedKey ? await storage.get(row.preparedKey) : null;
    if (!kept || !row.width || !row.height) return fail("picture_missing");
    const covered = await coverFor(
      { bytes: kept.body, width: row.width, height: row.height },
      row.boxes.map((b) => b.box),
    );
    await storage.put(coveredKey, covered.bytes, "image/png");
    const saved = await deps.db.withTenant(data.tenantId, (tx) =>
      savePlanCover(tx, { id: row.id, key: coveredKey, sha256: sha256(covered.bytes) }),
    );
    return saved ? { status: "ready", boxes: row.boxes.length } : { status: "skipped" };
  }

  const original = await storage.get(row.sourceKey);
  // Not the bytes that were recorded: never worked on, whatever they are.
  if (!original || sha256(original.body) !== row.sourceSha256) return fail("picture_missing");
  const knownNames = row.floorPlanId
    ? await deps.db.withTenant(data.tenantId, (tx) => planKnownNames(tx, row.floorPlanId ?? ""))
    : [];
  let found: Awaited<ReturnType<typeof findPersonalText>>;
  try {
    found = await findPersonalText(ocr, original.body, {
      ...(row.crop ? { crop: row.crop } : {}),
      knownNames,
    });
  } catch (err) {
    if (err instanceof PictureError) return fail("not_a_picture");
    throw err;
  }
  const boxes: CoverBox[] = found.flagged.map((f) => ({
    kind: f.kind,
    box: {
      x0: Math.round(f.box.x0),
      y0: Math.round(f.box.y0),
      x1: Math.round(f.box.x1),
      y1: Math.round(f.box.y1),
    },
  }));
  const preparedKey = planReadingKey(data.tenantId, row.id, "prepared");
  // The files first, then the row that points at them: a row never points at nothing.
  await storage.put(preparedKey, found.prepared.bytes, "image/png");
  const common = {
    id: row.id,
    width: found.prepared.width,
    height: found.prepared.height,
    preparedKey,
    found: boxes,
    confidence: found.assessment.confidence,
  };
  if (found.assessment.decision === "review" || found.assessment.why) {
    const why = found.assessment.why ?? "low_confidence";
    const saved = await deps.db.withTenant(data.tenantId, (tx) =>
      savePlanFinding(tx, { ...common, reviewWhy: why }),
    );
    return saved ? { status: "review", boxes: boxes.length } : { status: "skipped" };
  }
  const covered = await coverFor(
    found.prepared,
    boxes.map((b) => b.box),
  );
  await storage.put(coveredKey, covered.bytes, "image/png");
  const saved = await deps.db.withTenant(data.tenantId, (tx) =>
    savePlanFinding(tx, { ...common, covered: { key: coveredKey, sha256: sha256(covered.bytes) } }),
  );
  return saved ? { status: "ready", boxes: boxes.length } : { status: "skipped" };
}
