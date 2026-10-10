# Phase 5 plan: procurement, production and work on site

Status: written on 2026-10-10 with defaults, under the owner's standing instruction of 2026-10-09 ("build all the
remaining phases and do not stop"). Nothing here waits for approval; the questions in section 5 have a default each,
and an answer from the owner at any time changes the default.
Scope: PRD section 11 Phase 5 (M11 procurement and inventory, M12 production, M13 project execution, and the
offline app for the site team from PRD 4.4).

**Why Phase 5 before Phase 3.** Phase 3 (AI, floor plan, design studio, deck, client portal) still waits for the
owner's decisions on the AI models (Rule 3) and the last part of Q32. Phase 5 needs two things that Phase 3 would
have given it, and it is planned to work without them and to take them up later:

- **What a job needs in materials.** With a design studio this would come from the modules that were drawn. Without
  it, it comes from the accepted quote: each catalogue item gets a "recipe" (what one unit of it uses), and the
  quote's quantities do the rest (P5-Q1).
- **The client's side** (booking a visit, seeing the schedule and the site photos). Until the client portal exists,
  staff enter visits themselves and send the handover pack as a file.

No AI is used anywhere in this phase.

## 1. What you get at the end

1. **Vendors**: who you buy from, what each one charges for what, and their tax details.
2. **What a job needs**: from an accepted quote, the list of materials with quantities, and what of it is in stock.
3. **Buying**: ask vendors for prices (RFQ), compare the answers, raise a purchase order with its own number and
   PDF; an order above a set amount needs approval.
4. **Receiving**: goods received against an order, in parts if they come in parts, with returns; stock goes up in
   the store or at the site it was delivered to.
5. **Stock**: what is where (main store, each site), every movement in and out, and what is running low.
6. **Production**: a production order for a contract's factory-made items, moving through cutting, edge banding,
   assembly, quality check and dispatch, with a cut list; dispatch tells the people who bill that the "on dispatch"
   payment is due.
7. **The schedule**: tasks with dates and dependencies as a Gantt chart, started from a template, with the plan as
   first agreed kept beside what really happened.
8. **On site**: tasks and checklists, a daily log with photos, who worked that day, inspections, a snag list,
   issues, change requests (which become change orders), visits by the client, and the handover pack.
9. **Offline**: the site team installs the app on a phone, and the daily log, attendance, checklists, snags and
   photos work without a signal and send themselves when the phone is online again.

**Exit criteria** (PRD 11 gives none for Phase 5, so these are proposed):

1. From the reference quote (PRD 12.1), accepted, the material requirement is worked out by rule from recipes; a
   purchase order for part of it is approved, received in two deliveries with a return, and the stock of the store
   says exactly what arrived less what went back and what was issued to the site.
2. A production order for that contract goes through all five stages; its dispatch raises the reminder for the
   payment line it is linked to.
3. A schedule made from a template shows baseline against actual after tasks slip; a dependency moves what follows.
4. With the network switched off, a site supervisor writes a daily log with a photo, marks attendance, ticks a
   checklist and raises a snag; switched on again, all of it arrives once, and nothing is lost or doubled.
5. All quantities and money are exact (no floating-point numbers) and no AI is involved: what a job needs and
   what an order comes to are worked out in `packages/calc`; what is in stock is the exact sum of the ledger,
   added up by the database.
6. The usual: two workspaces with different currency, tax and units; every new table with row-level security and
   an isolation test; every change audited; English, Tamil and Arabic; accessibility checks; zero-cost audit; demo.

## 2. What is not in Phase 5

- A cut list worked out from drawn modules, and nesting of panels on boards: these need the design studio's
  modules (Phase 3). Phase 5 has a cut list that is typed or imported, and exported for the factory (P5-Q8).
- Vendor bills, payments to vendors and input-tax accounts: the PRD does not ask for them in M11. A purchase order
  and what was received are recorded; paying the vendor stays in your accounts program (P5-Q6).
- Payroll. Attendance says who worked; wages are not worked out (P5-Q12).
- The client's own view of the schedule, photos and visit booking: client portal, Phase 3.
- Barcode or QR scanning of stock, and machine files for a panel saw or CNC.
- Video editing or streaming: a video is a file that is uploaded and played back (P5-Q13).

## 3. Slices

| # | Slice | What you see |
|---|---|---|
| S1 | **Vendors.** `vendors`, `vendor_price_list_items`; permissions for the procurement role; screens. | A vendor with what they charge. |
| S2 | **Materials and stock.** Materials as catalogue items of kind "material"; `stock_locations` (store, site), `stock_movements` as a ledger; stock per place; a low-stock level per material. | What is where. |
| S3 | **What a job needs.** Recipes on catalogue items (`catalog_item_materials`); in `packages/calc`: quantities of an accepted quote times recipes, with wastage, exact; the requirement of a project against stock and against what is on order. Test-first with the reference quote. | The material list of a project. |
| S4 | **Buying.** `rfqs`, `rfq_vendors`, `purchase_orders`, `purchase_order_lines`; numbers per series and year; totals and tax by the engine; approval above a limit; the PO as a PDF. | Ask, compare, order. |
| S5 | **Receiving.** `goods_receipts` (GRN) and their lines against a PO; partial deliveries; returns; stock in and out through the ledger; a PO's state follows (open, part received, received, closed). | Goods in, stock up. |
| S6 | **Production.** `production_orders` with their items and stages; who moved it when; the cut list (typed, CSV in and out); issue of materials from stock; dispatch notifies the people who bill for the linked payment line. | A job on the factory floor. |
| S7 | **The schedule.** `tasks` with dates, dependencies and a baseline; `schedule_templates`; working days; the Gantt chart (drawn by us, with a table for screen readers); milestones tied to payment lines. | The plan against what happened. |
| S8 | **On site.** Checklists, `site_logs` with photos, `attendance`, `inspections`, `snags`, `issues`, `change_requests` (one becomes a draft change order), `visits`, and the handover pack as a PDF with a zip of the documents. | The site supervisor's day. |
| S9 | **Offline.** Web app manifest and a service worker written by us; the site screens keep what they need on the phone; what is entered offline waits in the phone's own store and is sent when online, once, in order. | Works in a basement. |
| S10 | **Exit.** End-to-end tests for both workspaces and for offline; zero-cost audit; demo; docs. | Demo walkthrough. |

## 4. New dependencies (licences recorded in `docs/dependencies.md` before they are added)

| What | Why | Licence |
|---|---|---|
| Possibly `idb` | a small helper for the phone's own store (IndexedDB) in the offline slice; left out if plain code is enough | ISC |
| Possibly a zip writer (`fflate` or `client-zip`) | the handover pack as one file | MIT |

Nothing else is expected. The Gantt chart, the service worker, the CSV files and the purchase order PDF are our own
code on what is already there. No outside service is called by anything in this phase.

## 5. Questions for the owner (each has a default that applies until you say otherwise)

| # | Question | Default |
|---|---|---|
| P5-Q1 | Where does "what a job needs" come from while there is no design studio? | From the accepted quote. Each catalogue item can have a recipe: what one unit of it uses (for example one square foot of wardrobe: so much plywood, laminate, edge band, hinges). The quote's quantities times the recipes, plus a wastage percent per material, give the list. An item without a recipe is listed as "no recipe yet" and is bought by hand. Blacker starts with no recipes: they are yours to fill in. |
| P5-Q2 | How is stock valued? | Quantities are exact. Each material shows its last purchase price and a moving average cost, for information. Nothing is posted to accounts. |
| P5-Q3 | Who approves a purchase order? | Whoever does procurement prepares it. Up to a limit (50,000 INR; 2,500 AED; editable) they send it themselves; above it, the owner or a project manager approves. |
| P5-Q4 | Numbers. | `PO/26-27/0001`, `GRN/26-27/0001`, `RFQ/26-27/0001`, `PRD/26-27/0001`, by financial year like invoices; the prefixes are editable. |
| P5-Q5 | Tax on purchases. | A purchase order line has a tax rate; the totals and the tax split are worked out by the same engine as a quote, with the vendor's state deciding CGST and SGST or IGST in India. It is printed on the PO. Input-tax credit is not tracked. |
| P5-Q6 | Vendor bills and payments to vendors. | Not built (the PRD does not list them). A goods receipt can note the vendor's bill number and date for your accountant. |
| P5-Q7 | Production stages. | Cutting, edge banding, assembly, quality check, dispatch, in that order; a stage can be sent back one step with a reason. The list is fixed in this phase. |
| P5-Q8 | The cut list. | Typed or imported as CSV per production order (part, length, width, thickness, quantity, material, which edges are banded), and exported as CSV for the factory. Working it out from drawn modules comes with the design studio. |
| P5-Q9 | "Dispatch triggering payment milestone." | A production order names the line of the contract's payment schedule that falls due on dispatch (the second line unless chosen otherwise). On dispatch, the people who bill get a notification to raise that invoice. The invoice is not raised by itself. |
| P5-Q10 | The schedule's rules. | A task starts after the tasks it depends on have finished (finish to start, with a gap in days if given). Working days are the workspace's working days from its settings; Sunday is off unless set otherwise. The baseline is the plan on the day the schedule is first agreed, and is kept unchanged. |
| P5-Q11 | Who does what on site. | The site supervisor writes logs, attendance, checklists, snags and issues for their own projects; the project manager schedules, inspects and closes; procurement buys; the owner sees all. New permissions are added for each of these. |
| P5-Q12 | Attendance. | Per project and day: each worker by name and trade, present, half a day or absent. A daily rate can be noted. Wages are not worked out and nobody is paid from here. |
| P5-Q13 | Photos and video. | A photo is made smaller on the phone (longest side 2,000 pixels) before it is sent, at most 10 MB. A video is at most 100 MB, MP4, and is sent only when online. Both are kept in your own object store on Node A; a site with daily photos uses roughly 1 to 3 GB a year. |
| P5-Q14 | What works offline. | For the projects a person is on: today's tasks and checklists, the daily log, attendance, snags, and photos for them. They are kept on the phone and sent when it is online. If two people changed the same thing, the later one wins and the audit log keeps both. Buying, stock and money need a connection. |
| P5-Q15 | Client visits. | Staff enter a visit (day, time, who comes, what for) and its outcome. The client booking it themselves comes with the client portal. |
| P5-Q16 | The handover pack. | A PDF (what was built, the final contract value with its change orders, snags and their closure, warranty notes, selected photos) and a zip of the project's documents. |
| P5-Q17 | Change requests. | Anyone on the project records a change the client or the site asks for; a person who writes contracts turns it into a draft change order (Phase 4), which then takes its usual path. |
| P5-Q18 | Inspections. | Checklists per stage, kept as templates per workspace; each point passes, fails or does not apply, with a note and a photo; a failed point can become a snag. |
| P5-Q19 | Stock places. | One "Main store" to start with, and every project's site as a place of its own. More stores can be added. Stock moves between places by a transfer. |
| P5-Q20 | Units for materials. | Each material has one unit it is kept in (sheet, sq.ft, running ft, piece, kg, litre...). A vendor may sell in another unit with a fixed conversion (for example a box of 50). Quantities have up to three decimals. |
| P5-Q21 | May more arrive than was ordered? | No: a delivery is recorded up to what is still to come on each line. If the vendor sends more and you keep it, order the extra with another purchase order. |
| P5-Q22 | How are vendors' answers compared? | By what each comes to for what you need, before tax: the whole packs that cover each quantity, at the vendor's price. A lower price for a bigger pack is therefore not taken for the cheaper one. The program marks the lowest; you choose. Delivery time is shown beside it and is not weighed in. |
| P5-Q23 | Does the program send the request to the vendors? | No. You send it yourself, as today (phone, WhatsApp, e-mail), and record who was asked and what each answered. Sending by e-mail can follow once e-mail is set up. An answer does not change the vendor's own price list. |
| P5-Q24 | Who runs production? | The project manager and the owner write production orders and move them from stage to stage. Procurement, accounts and the site supervisor can follow them (the site supervisor only for their own projects). There is no separate factory role yet: say if the factory supervisor should have a sign-in of their own. |
| P5-Q25 | What does the cut list add up? | Per board (a material in a thickness): pieces, area in square metres and edge band in metres, net of the parts as listed. Sizes are typed in millimetres. Offcuts, the saw's cut and how parts sit on boards are not worked out (that comes with the design studio's modules). |
| P5-Q26 | Who is told when a job is dispatched? | Everyone who bills (accounts, the sales manager, the owner), in the app and by e-mail or push as each has chosen, including the person who dispatched it. It names the payment line and leads to the contract, where the invoice is raised. An order without a payment line tells nobody. |
| P5-Q27 | What does a schedule start from? | From a template: one of your own (any project's schedule can be saved as one), or the starter that comes with the program: site measurement 2 days, design signed off 6, materials 7, site work 8, factory production 15, dispatch, installation 10, finishing 4, handover. Say what your usual job looks like and the starter becomes that. |
| P5-Q28 | How does the plan follow what happens? | A task is planned from the day it really started, and ends on the day it really finished; what waits for it moves with it, in working days (your working days and holidays from Settings). The agreed plan (baseline) is taken once, with "Agree the plan", and never changes; tasks added later have no agreed dates. "Late" means not finished and past its planned last day. |
| P5-Q29 | The daily site log. | One log per project and day: what was done, what stood in the way, the plan for the next day, and up to 20 photos. Whoever is on site (site supervisor, project manager) writes it; writing it again changes it, and the audit log keeps what was said before. A day to come cannot be written. Everyone on the project reads it. |
| P5-Q30 | Who sees the daily rates on the attendance sheet? | Only those who write the sheet (site supervisor, project manager, owner). Everyone else on the project sees who worked, not what they are paid. |
| P5-Q31 | Snags and issues. | A snag is something not right in the work: whoever is on site raises it and marks it fixed; the project manager (or the owner) closes it after checking, or opens it again with the reason. An issue stands in the way of the work: it is raised and closed. Both have a priority, a place, who deals with it (in words), a day it is to be done by, and up to 10 photos. They are numbered per project ("Snag 3"). |
| P5-Q32 | Inspections. | The project manager (or the owner) keeps the checklists; a starter "Before handover" list of ten points comes with the program. Whoever is on site starts an inspection from a checklist and marks each point: passes, fails, does not apply, with a note. A point that fails becomes a snag with one click, and the snag is what carries the photos and is followed until it is put right (so a point has no photo of its own). The project manager says when the inspection is done, once every point was looked at. |
| P5-Q33 | How does a change request become a change order? | Anyone on the project writes the request down (what is asked for, and whether the client, the site or the design asks). Whoever writes contracts opens it, chooses "Write a change order" on the signed contract, prices it there as any change order, and saving it marks the request as taken up; or declines the request with the reason. Deleting the draft change order opens the request again. A request is not priced on the site pages: money stays on the contract. |
| P5-Q34 | Who sees the site pages? | Everyone who sees the project (so also sales and the estimator, when they are on it). Writing stays with the site supervisor and the project manager. |
| P5-Q35 | What is in the handover pack? | A PDF on your letterhead: what was built (the rooms and lines of the contract's quote), the contract value as signed, each change order the client agreed to and the final value, how many snags were raised and closed and which are still open, the inspections, the warranty as you type it, and two lines to sign. And a zip: the newest printed copy of each contract, change order, invoice, credit note and receipt, the signed copies, and the photos of the site days and snags. Photos go into the zip, not into the PDF. The pack can be taken at any time; the page says what a careful handover would still wait for (open snags, an unfinished inspection, no date). |
| P5-Q36 | What does the phone keep, and what happens on a phone two people use? | The phone keeps the day's pack and what was entered for one person in one workspace: nobody sees or sends what another person entered on the same phone. Signing out throws away the kept copy of the page; what was entered and not yet sent stays for the person who entered it and goes when they sign in again with a signal. An entry the server refuses for good is shown as refused, is not sent again, and can be removed. |
| P5-Q37 | Which tasks does the phone show? | The tasks that have started and are not finished, and the ones planned to start within three days, at most twenty per project. One tap says "started today" or "finished today"; other days are entered on the schedule page. |
| P5-Q38 | What if the phone has no signal past midnight? | The page says which day its entries are for (the day the phone last heard from the server). Entries made after midnight without a signal go to that day; open the page with a signal to move on to the new day. |

## 6. What I need from you during the phase

- Recipes for Blacker's main items, or leave to fill them in on screen later (P5-Q1).
- Blacker's vendors and their price lists, if you want them loaded: send the list as a spreadsheet and an import
  is added for it; until then they are typed in on screen.
- An accountant's word on P5-Q5 and P5-Q6.
- Deploys, as before. Nothing since the first slice of Phase 1 is on the live site yet.

## 7. Risks

- **Scope.** This is the largest phase so far (three modules and offline). It is cut into ten slices that each
  stand on their own; the order puts what Blacker would use first.
- **Recipes are data only you have.** Without them the material list is empty by design, not by fault.
- **Offline is the hard part.** A phone's store can be cleared by the phone; entries that wait there are shown
  with a count, and the app says so before a person signs out. It is tested with the network switched off in the
  end-to-end run.
- **Photos and video grow the disk on Node A**, which has no backup yet (see the Phase 4 audit, section 5).
- **GitHub Actions minutes**: about 500 of 2,000 are left for October. Pushes are batched, two or three slices to
  an end-to-end run.

## 8. Progress log

- 2026-10-10: plan written.
- 2026-10-10, S1, vendors (done in code): a new entry **Buying** in the main menu, with **Vendors** under it.
  A vendor has a name, how to reach them, where they are (the state decides the tax on a purchase later), their
  tax number and payment terms; it can be switched off instead of removed. Each vendor has **what they charge**
  for the catalogue's items: the price of one pack as they sell it (a sheet, a box of 50), how many of the item's
  unit a pack holds, from which day, the least they sell and the days to deliver. The page says what one unit
  comes to (worked out by the engine, `unitPriceOfPack`), so that vendors who sell in different packs can be
  compared; `GET /catalog/items/:id/vendor-prices` lists who sells an item, the cheapest unit first. A later price
  does not replace an earlier one. New permissions: `vendors.read` (the owner, procurement, estimator, project
  manager, accounts) and `vendors.manage` (the owner and procurement). Migration `0040_vendors.sql`. Not done in
  this slice: an import of vendors from a spreadsheet (waits for your list).
- 2026-10-10, S2, materials and stock (done in code): **Stock** under Buying. A store is added by name; the site
  of a project becomes a place by itself the first time something is moved to it. Every movement is a line in a
  ledger that is never changed (migration `0041_stock.sql`): stock counted when you start, an issue to a project,
  what came back, a correction after a count, and a move between places; goods received and returns to a vendor
  join it in S5. What is on hand is the sum of the ledger, place by place, exact to three decimals, and a
  movement that would take a place below nothing is refused. An item can have a low-stock level; the list shows
  what is running low. Materials are counted in the units they are bought in: sheet, kg, litre, box, roll, pair
  and bag were added to the catalogue's units. New permissions: `stock.read` (the owner, procurement, project
  manager, estimator, accounts, site supervisor) and `stock.manage` (the owner, procurement, project manager).
  Not in this slice: what stock is worth (comes with goods received, P5-Q2), and the site supervisor recording
  what was used at the site (S8).
- 2026-10-10, S3, what a job needs (done in code): a catalogue item has a **recipe** (on the item's own page,
  for whoever keeps the catalogue): what one unit of it uses of each material, and the wastage to add (migration
  `0042_recipes.sql`). A project has a **Materials** page: the quantities of its accepted quotes times the
  recipes, worked out exactly by the engine (`materialRequirement`; what to have is rounded up, never down), and
  next to each material what has gone to the project, what is at its site, what is on hand everywhere, and what
  is still missing (`shortfall`). Lines that add nothing are listed with the reason (no recipe yet, a lump sum,
  a unit that is not the item's), and lines typed by hand are counted and said. Blacker has no recipes until you
  fill them in (P5-Q1). Change orders do not add to the list: their lines are typed, not picked from the
  catalogue. What is on order joins the page with purchase orders (S4).
- 2026-10-10, S4 part 1, purchase orders (done in code): **Purchase orders** under Buying. An order is started
  from a vendor (or from the list): the vendor, optionally the project and where the goods go, and lines by the
  pack. A line whose price is left empty takes the vendor's own price and pack. Every amount is the engine's
  (`purchaseOrderValue`: packs times the price of a pack, tax as on a quote; in India the order says whether the
  vendor is in your state, in another, or charges no tax, P5-Q5). Up to the limit (50,000 INR or 2,500 AED unless
  you set another, P5-Q3) whoever buys places the order; above it, it is sent for approval and someone who
  approves places it or sends it back with a reason. Placing gives the order its number (`PO/26-27/0001`) and
  fixes it; it can be downloaded as a PDF in three languages (a draft says "Draft"). Cancelling keeps it on
  record. A vendor or a catalogue item that an order names can no longer be removed, only switched off. The
  prefixes and the limit are set on the purchase orders page by whoever looks after the workspace's settings.
  Migration `0043_purchase_orders.sql`; new permissions `purchases.read`, `.write` (procurement, the owner) and
  `.approve` (the owner, the project manager). Not in this part: asking several vendors for prices (RFQ), which
  follows as S4 part 2, and what is on order on the Materials page, which comes with goods received (S5).
- 2026-10-10, S5, goods received (done in code): on a placed order, **Record a delivery**: the packs of each
  line that arrived, where they went, the day, and the vendor's own bill number and date for your accountant
  (P5-Q6). Several deliveries are several receipts, each with its number (`GRN/26-27/0001`); the order becomes
  partly received, then received. **Send goods back to the vendor** takes them out of the place they are in,
  with the reason, and they are to come again. An order whose rest will not come is **closed** with a reason.
  A delivery of more than is still to come, and a return of more than arrived, are refused (new default,
  P5-Q21 below). Every line writes a movement into the stock ledger, so stock follows by itself; what arrives is
  kept at the order's price, and an item's stock page shows, to those who see costs, what it was last bought at
  and the moving average of what is on hand (`stockCost` in the engine; P5-Q2). A project's Materials page now
  also says what is **on order** for it and what is still to order. Migration `0044_goods_receipts.sql`.
  This meets exit criterion 1 at API level (`apps/api/test-int/goods-receipts.test.ts`).
- 2026-10-10, S4 part 2, asking for prices (done in code): **Buying > Requests for prices**. A request lists
  what is needed, in each item's own unit, for a project or for none, with the day it is needed and the vendors
  that are asked; it gets its number at once (`RFQ/26-27/0001`; the prefix is set with the other buying
  settings). Opened from a project's Materials page (**Ask vendors for prices**), it starts with what that
  project still has to order. For each vendor you record its answer: the price of a pack and what a pack holds
  for the lines it priced, in how many days it delivers, a note, or that it cannot supply. The page then sets
  the answers side by side, worked out for what you need (`offerValue` in the engine: whole packs that cover
  each quantity, times the price of a pack, before tax), and marks the lowest per line and the lowest in all
  among the answers that price every line (P5-Q22). **Make a purchase order** turns an answer into a draft order
  for that vendor and the request's project, with the packs and prices of the answer; from there it is an order
  like any other (where it goes, tax, approval). An answer an order was made from stays as it is; deleting or
  cancelling that order frees it. A request is closed when it is done with and can be opened again; one no
  order was made from can be deleted. The program does not write to the vendors (P5-Q23). Migration
  `0045_rfqs.sql`; no new permissions (`purchases.read` and `.write`); no new dependency.
- 2026-10-10, S6, production (done in code): a new **Production** entry in the menu. A production order is
  written for a project: what the factory makes, by when, and (if the project has a signed contract) the payment
  of its schedule that falls due on dispatch; the second line is offered first (P5-Q9). It gets its number at
  once (`PRD/26-27/0001`; the prefix is set with the buying settings). It moves through cutting, edge banding,
  assembly, quality check and dispatch one stage at a time; a stage is sent back one step with a reason; every
  move keeps who did it and when (P5-Q7). **Mark as dispatched** ends it and tells everyone who bills which
  payment to invoice, with a link to the contract; nothing is invoiced by itself (P5-Q26). An order that never
  started can be deleted; one that started is cancelled with a reason. **Cut list**: read from a CSV file (a
  wrong row is named with its row number and nothing is kept), typed or changed by hand, and downloaded as CSV
  for the factory; the page adds it up per board (`cutListTotals` in the engine, P5-Q25). **Materials from
  stock**: an issue or a return on the order's page writes a stock movement that names the order and goes to
  its project, so the stock ledger and the project's Materials page follow. A project's page links to its
  production orders. Migration `0046_production.sql`; new permissions `production.read` and
  `production.manage` (P5-Q24); a new notification kind `dispatch_payment_due`; no new dependency. This meets
  exit criterion 2 (`apps/api/test-int/production-orders.test.ts`, and end to end in
  `phase4-contracts.spec.ts` and `phase5-production.spec.ts`).
- 2026-10-10, S7, the schedule (done in code): every project has a **Schedule** page. A schedule starts from a
  template (your own, or the starter, P5-Q27) or task by task. A task has a name, a number of working days (0 is
  a milestone), the tasks it waits for (each with a gap in working days) and, if wanted, a day it must not start
  before. The dates of the whole plan are worked out again after every change by the engine (`planSchedule` in
  `packages/calc`), in the workspace's working days and holidays; tasks that would wait for each other in a
  circle are refused. **Agree the plan** keeps the dates as the baseline, once (P5-Q10). Whoever is on site
  records the days tasks really started and finished; the plan follows, and the page shows the plan as it
  stands beside the plan as agreed, per task and for the whole project ("3 days late"). The page is a Gantt
  chart drawn by us as a table: every date is in a cell in words, and the bars show the same dates (plan,
  agreed plan under it, colour by state), right-to-left in Arabic. A task can name a payment line of a signed
  contract: when it is finished, those who bill are told (the same way as on dispatch). A project's schedule
  can be saved as a template. Migration `0047_schedule.sql`; new permissions `schedule.read` (everyone who sees
  projects), `schedule.manage` (project manager, owner) and `schedule.progress` (also the site supervisor); a
  new notification kind `milestone_payment_due`; no new dependency. This meets exit criterion 3
  (`packages/calc/test/plan.test.ts`, `apps/api/test-int/schedule.test.ts`, `phase5-schedule.spec.ts`).
- 2026-10-10, S8 part 1, the site day (done in code): every project has a **Site** page, day by day. **Site
  log**: what was done, what stood in the way, the plan for the next day (P5-Q29). **Photos**: added to the
  day's log, made smaller in the browser first (2,000 pixels on the longest side, P5-Q13), kept in your own
  object store and shown on the page; JPEG or PNG, up to 20 a day. **Attendance**: who worked, by name and
  trade, present, half a day or absent, with a daily rate that is only noted (P5-Q12, P5-Q30); the workers of
  the last weeks are offered again so that names are not typed twice. The page lists the other days with what
  was written. Everything is addressed by project and day, and a photo by an id the sender chooses, so sending
  the same thing twice changes nothing: that is what the offline slice relies on. Migration `0048_site.sql`;
  permissions `site.read` and `site.write`; photos are attachments of kind `site_photo`; no new dependency.
  Not in this part: video (P5-Q13), snags, issues, inspections, change requests, visits and the handover pack.
- 2026-10-10, S8 part 2, snags and issues (done in code): from a project's Site page, **Snags and issues**.
  A snag or an issue is raised with what it is, where, how pressing, who deals with it and by when, and carries
  photos. A snag goes from open to fixed (whoever is on site) to closed (whoever inspects), and can be opened
  again with the reason; an issue is closed when it no longer stands in the way (P5-Q31). The list shows what is
  open first, with what is late. A new one carries an id made by the sender, so a form or a phone that sends it
  twice raises it once. Migration `0049_site_items.sql`; new permission `site.manage` (project manager, owner);
  photos are attachments of kind `site_item_photo`; no new dependency.
- 2026-10-10, S8 part 3, inspections (done in code): from a project's Site page, **Inspections**. Whoever
  inspects keeps **checklists** (a name and its points, one to a line); the starter "Before handover" comes
  with the program in three languages. An inspection is started from a checklist, and each point is marked as
  passing, failing or not applying, with a note; the page says how many are still to look at. **Raise a snag**
  turns a point that failed into a snag on the project's list, once, with the point's words and note. The
  inspection is done when whoever inspects says so, and every point was looked at; it can be opened again
  (P5-Q32). Migration `0050_inspections.sql`; no new permission (`site.write` fills in, `site.manage` keeps
  checklists and says done); no new dependency.
- 2026-10-10, S8 part 4, change requests and visits (done in code): from a project's Site page, **Change
  requests** and **Visits**. A change request is written down by anyone on the project; whoever writes
  contracts takes it up with **Write a change order** (the contract page opens with the change order form
  filled in with the request's words; saving it marks the request as taken up) or declines it with the reason
  (P5-Q17, P5-Q33). A visit is entered with its day, time, who comes and what for; afterwards what came of it
  is recorded, or that it was called off (P5-Q15). Migration `0051_change_requests_visits.sql`; `site.read` now
  goes to everyone who sees projects (P5-Q34); no new dependency.
- 2026-10-10, S8 part 5, the handover pack (done in code): from a project's Site page, **Handover**. The page
  says how things stand (contract value, change orders, snags, inspections, what the zip would hold) and what a
  careful handover would still wait for. Whoever inspects notes the day, the warranty and anything else.
  **Download the handover PDF** prints the pack on the letterhead, in three languages, through the same path as
  every other document; the contract's value as signed is the engine's (`valueAsSigned`). **Download the
  documents and photos (zip)** puts the project's printed documents, signed copies and photos into one file; a
  file that is missing or is not what was stored is left out. The zip is written by our own code (stored, not
  compressed: PDFs and photos are compressed already), so there is no new dependency (P5-Q35). Migration
  `0052_handover.sql`. **S8 is complete.** Not built: video on the site log (P5-Q13: photos only so far).
- 2026-10-10, S9, offline (done in code): a page for the phone, **On site today** (`/t/<workspace>/site`,
  reached from a project's Site page with **Use on the phone**, and installable on the home screen through a
  web app manifest). It shows, for the projects a person is on, today's log, photos, attendance, the tasks
  under way, open snags and open inspections. Everything entered goes into the phone's own store first
  (IndexedDB, written by hand: no new dependency) and is sent in the order it was entered when there is a
  signal; the bar at the top says how many entries wait. The server takes each entry once however often it is
  sent: the log and attendance are addressed by project and day, a photo and a snag by an id made on the phone,
  an inspection's answers by its points, a task's progress by the task. A log written again before it was sent
  keeps its place, so its photos still go after it. Our own service worker keeps the page and what it is built
  from, so it opens without a signal from the first visit on; every other page and all data always come from
  the network. The API gives the day's work in one answer (`GET /site-pack`); the web app takes one entry at a
  time (`POST /t/<workspace>/site/sync`, this site's pages only) and passes it to the ordinary site endpoints
  as the signed-in person. Defaults in P5-Q36 to P5-Q38. This meets exit criterion 4
  (`apps/web/e2e/phase5-site.spec.ts`, "works on site without a signal": log, photo, attendance, snag,
  inspection and a task entered with the network off, the page reloaded with the network off, all of it on
  the server once when the network is back). Not offline, as planned (P5-Q14): buying, stock and money.
  Not built: fixing or closing a snag and adding a photo to a snag from the phone page (they work on the
  project's own pages, with a signal).
- 2026-10-10, S10, exit (done in code): an end-to-end test for the second workspace
  (`apps/web/e2e/phase5-exit.spec.ts`: the UAE workspace adds a material and a vendor, orders in dirhams with
  5% VAT, numbered by the calendar year, reads the order right to left, and writes a site log from the page for
  the phone); the test without a signal (S9); the zero-cost audit (`docs/audits/phase-5-zero-cost-audit.md`:
  Phase 5 added no dependency and no service) and the demo (`docs/demo/phase-5-demo.md`). Exit criteria 1 to 6
  are met in code; what needs you is in section 5 of the audit. **Phase 5 is complete in code.**
