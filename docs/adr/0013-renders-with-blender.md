# ADR-0013: Photo-like renders with Blender, as a separate program

Status: Accepted (owner's decision, 2026-10-10)  
Deciders: Ruthran Raghavan  
Source: PRD M4, M5, 4.5, 13 (as changed on 2026-10-10); builds on ADR-0003 (documents are made in the worker), ADR-0005 (the plan as data), ADR-0007 (Node A is shared); plan `docs/plans/phase-3-visuals.md` (V5 to V7)

**Context.** After the first demo the owner asked for three things: his designers' own renders in a deck laid out like the firm's own, a furnished 3D view, and photo-like pictures made by the app itself. He called the third "very important". PRD 13 listed in-house photoreal rendering as out of scope for v1, and the decision of 2026-10-10 that closed Q32 named Blender as the route "if photoreal renders are ever wanted". AI pictures stay ruled out (Rule 2, Q32): nothing here uses AI.

**Decision.**

*What is built*
- The app renders a view of a furnished design with Blender's Cycles engine on our own server and keeps the result as one of the design's pictures (source `render`), which goes into the deck like an uploaded picture or one taken from the 3D view.
- One scene, two painters: `sceneOf` in `packages/floorplan` is the single description of a furnished flat (walls, floors, modules from their parts, places to look from), in metres. Three.js draws it in the browser; Blender draws it on the server. What the designer arranges is what is rendered, and every size and warning stays a pure, tested function.
- A render is a queued job on its own queue (`render`), never part of a request. One render at a time; a time limit and a memory limit; a daily allowance per workspace in `QuotaCounter` (PV-Q2); the same scene, camera and quality is rendered once and found again by its hash.
- Off by default: `RENDER_PROVIDER=off`. With it off, everything else works and the page says why there is no render button. Tests and development use a stand-in that returns a small picture.

*Blender stays a separate program*
- Blender is used unmodified, at a pinned version (recorded in `docs/dependencies.md`), from the Blender Foundation's own release. Our code hands it a scene file and a script on the command line and reads a picture back from disk; nothing of Blender is linked into, or copied into, our programs.
- On Node A it runs in its own container (`render`): the worker's own code, taking jobs from the `render` queue only, with Blender beside it. On a development machine the ordinary worker starts the Blender that `BLENDER_BIN` names, because Docker does not stay up on the development Mac.
- The script that runs inside Blender (`packages/integrations/render/blender/`) uses Blender's Python interface and is therefore kept under the GPL, in its own folder with its own licence note (PV-Q6). It is not given to anyone; nothing else in the repository is touched by that licence. Pictures made with Blender are ours: Blender's licence says what is created with it is the sole property of whoever created it.
- Node A only. Node B is small: after a failover the page says rendering is paused, and everything else, sketch pictures included, goes on working.
- Processor only (PV-Q1): nothing is installed on Node A for its graphics card. Render times are measured and written into the plan; using the card is a later decision of the owner's.

*Models and textures* (V4 and V6)
- Files from free libraries are not kept in git. A manifest in git names each file with its source, its licence and its checksum; a script fetches them into the object store. Only CC0 files, or the firm's own, are allowed, and a guard checks the manifest.

**Consequences.**
- PRD 13 no longer lists in-house photoreal rendering; PRD M4 names the furnished view and the renders.
- A new long-running kind of work on a machine shared with the owner's other applications: the container is capped in processor and memory, and takes one job at a time.
- A render takes minutes, not seconds. The page shows that it is waiting and tells the person when it is done.
- The pictures have true light and materials but plain furniture built from sizes. The designers' own renders (uploads) remain the way to the showpiece pictures; both go into the same deck.

**Rejected.**
- AI image models, local or cloud (Rule 2, Q32).
- Rendering in the browser and uploading the result as the "render": it is the sketch picture that already exists ("Take a picture of this view"), without true light.
- A paid render service, or a render farm (zero recurring cost, PRD 4.5).
- Linking a renderer into the worker as a library: Blender's licence would then reach our own code.
