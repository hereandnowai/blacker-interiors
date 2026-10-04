# ADR-0005: FloorPlan JSON schema

Status: Accepted (2026-10-04, owner answers Q1 to Q12 and D6); amended 2026-10-04: JSON Schema is the source, Zod and Pydantic are generated (ADR-0012)  
Deciders: Ruthran Raghavan  
Source: PRD.md, CLAUDE.md, reference/

**Context.** One schema must serve manual tracing (Konva), AI extraction (strict JSON mode), DXF import, the room-list form, 3D extrusion (Three.js), module placement with clearances, and the auto-BOQ. The reference plan is a raster with ft-in labels per room (e.g. "Bed room 10'0" x 12'0"", "Living 11'6" x 14'4.5"") and a title block "213/4, 3 Bed + 3 Toi, 1715 sft".

**Decision.**
- Defined once in `packages/floorplan/schema/*.schema.json` as JSON Schema (draft 2020-12). Zod (TypeScript) and Pydantic (Python, for `apps/ai-worker`) are generated from it in CI and must never be hand-edited (amended per ADR-0012). The same JSON Schema is embedded in prompts and used for parser validation. `schemaVersion` is a required integer; migrations between versions are functions in the package.
- Units: all geometry in micrometres as integers (consistent with ADR-0004); coordinate origin top-left, y down (matches raster and Konva); angles in degrees. A single `level` in v1, array-shaped for later floors.
- Top level: `FloorPlan { schemaVersion, id, units: 'um', source: { kind: 'image'|'pdf'|'dxf'|'manual'|'form', assetId, sha256, pageIndex? }, titleBlock?: { planRef, bhk, statedAreaText }, scale: { status: 'uncalibrated'|'calibrated', umPerPixel?, calibratedFrom?: { pixelLength, realLengthUm } }, levels: [Level], verification: { status: 'draft'|'ai_unverified'|'verified', verifiedBy?, verifiedAt? } }`.
- `Level { walls: Wall[], rooms: Room[], openings: Opening[], fixtures: Fixture[] }`.
- `Wall { id, start: Pt, end: Pt, thicknessUm, kind: 'external'|'internal'|'partition', provenance }`.
- `Room { id, name, type: enum (living, dining, kitchen, bedroom, master_bedroom, toilet, balcony, utility, pooja, study, foyer, passage, ots, other), polygon: Pt[], statedDimensions?: { text, widthUm?, heightUm? }, derivedAreaUm2 (computed, not stored by AI), adjacentRoomIds?: string[], confidence, provenance }`.
- `Opening { id, wallId, kind: 'door'|'window'|'arch'|'sliding', offsetUm (along wall), widthUm, heightUm?, sillUm?, swing?: 'in'|'out', hinge?: 'left'|'right', confidence, provenance }`.
- `Fixture` (optional v1: wc, basin, sink, hob, wardrobe placeholder) with `polygon` and `type`.
- `Pt { x: number, y: number }` integers in µm. `provenance: { by: 'ai'|'manual'|'dxf'|'form', model?, jobId?, editedAt? }`; `confidence` 0..1 required on AI output, absent on manual.
- **AI draft contract**: providers return `FloorPlanDraft`, a deliberately smaller schema: `rooms[] { name, type, statedDimensionsText, approxBounds (normalised 0..1 box in image space), adjacentRoomNames[], confidence }`, `openings[] { betweenRooms: [a,b] | [a,'exterior'], kind, confidence }`, `titleBlock`, `overallConfidence`. The package converts a draft plus a scale calibration into a full `FloorPlan` with rectangular rooms and derived walls; the human then corrects in the editor. Asking a vision model for exact wall coordinates is unreliable; asking for rooms, stated labels and adjacency is reliable and is what the auto-BOQ actually needs (room sizes).
- Storage: `FloorPlan.data jsonb` plus normalised `Room` rows synced on save for queries and BOQ; a `GIN` index is unnecessary in v1.
- Geometry utilities: shoelace area, polygon validity (simple, clockwise normalised), wall-to-room association, extrusion to meshes for Three.js (walls as boxes, openings as cut-outs), snapping and clearance checks for module placement (configurable mm clearances).
- Validation on the Python side uses the generated Pydantic models (ADR-0012); on the TypeScript side the generated Zod schemas.
- DXF import via `dxf-parser` (MIT): LINE/LWPOLYLINE on wall layers become walls; TEXT/MTEXT inside closed regions become room names; result is a `FloorPlan` with `provenance.by = 'dxf'` and `verification.status = 'draft'`.

**Consequences.** One schema version check at every boundary; AI prompts and the editor evolve independently of each other via the draft converter. BOQ can start from stated dimensions even when the polygon is approximate.

**Alternatives.** IFC/BIM subset (far too heavy); storing only raster plus annotations (no geometry for 3D/BOQ); letting the AI emit wall coordinates (tested poorly in practice, brittle).

**Verification.** Schema round-trip tests; reference plan hand-digitised as a fixture with expected room areas (e.g. 10' x 12' = 120 sq.ft); draft-to-plan conversion test; a plan with `ai_unverified` status is rejected by the BOQ and deck services.
