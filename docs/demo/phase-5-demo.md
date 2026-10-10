# Phase 5 demo script

About 40 minutes. Everything runs on a laptop with `bash infra/scripts/dev-stack.sh` and
`bash infra/scripts/dev-run.sh` (the worker starts too, and prints the PDFs), or on the live site once the newest
version is deployed. Sign in as the Blacker owner (`admin@blacker.example`) unless a step says otherwise: the
owner may do everything shown here. Nothing in this phase calls an outside service, and no AI is involved
anywhere in it.

Before you start, have a project with an accepted quote and a signed contract (Phase 4 demo, section 1), or use
the seeded project "Sample apartment (reference estimate 216/4)".

## 1. Vendors and stock (6 min)

1. **Buying** in the main menu, then **Vendors**, "Add a vendor": name, city, state, tax number. The state
   decides the tax on a purchase later.
2. On the vendor's page, "Add or change a price": pick a catalogue item (Edge banding), the price of one pack as
   the vendor sells it (2,400), what a pack holds (32), what the pack is called ("8 x 4 sheet"), days to deliver.
   The page says what one unit comes to (75), so that vendors who sell in different packs can be compared.
3. **Stock** under Buying: add a store by name. On an item's stock page, count in what you have (a movement of the kind
   "Counted"), issue some to a project, move some to the project's site. What is on hand is what the
   movements add up to, place by place. Try to issue more than is there: it is refused.
4. Give an item a low-stock level: the stock list shows what is running low.

## 2. What a job needs, and buying it (9 min)

1. **A recipe.** In the catalogue, open an item and add its recipe: what one unit of it uses of each material,
   and the wastage. Blacker has no recipes until you fill them in (P5-Q1).
2. **Materials** on a project's page: the quantities of its accepted quotes times the recipes, and next to each
   material what has gone to the project, what is at its site, what is on hand, what is on order and what is
   still to order. Lines that add nothing are listed with the reason (no recipe yet, a lump sum).
3. **Ask vendors for prices** (from the Materials page, or Buying, "Requests for prices"): it starts with what
   the project still has to order. Choose two vendors. Record each answer: the price of a pack and what a pack
   holds, or "cannot supply". The page sets the answers side by side for what you need, in whole packs, and
   marks the lowest. The program does not write to the vendors; you do (P5-Q23).
4. **Make a purchase order** from the answer you take: a draft order for that vendor, with its packs and prices.
   It shows what it comes to with tax (CGST and SGST for a vendor in your state, IGST for another). "Download as
   PDF". "Place the order": it gets its number (`PO/26-27/0001`) and does not change any more.
5. **Above the limit** (50,000 INR unless you set another): sign in as procurement and the order offers "Send for approval"
   instead; the owner or the project manager places it or sends it back with a reason.
6. **Record a delivery** on the placed order: 5 of 12 packs, where the goods went, the vendor's bill number. The
   order is "Partly received" and the delivery has its number (`GRN/26-27/0001`). Record the other 7: "Received".
   Stock went up by itself. "Send goods back to the vendor" takes them out again, with the reason.

## 3. Production (5 min)

1. **Production** in the main menu, "New production order": the project, what the factory makes, by when,
   and the payment of the contract that falls due on dispatch.
2. **The cut list**: "Read a cut list from a CSV file" (a wrong row is named with its row number and nothing is
   kept), add a part by hand, and "Download the cut list (CSV)" for the factory. The page adds the parts up per board.
3. **The stages**: cutting, edge banding, assembly, quality check, dispatch, one at a time. Send a stage back one
   step with a reason. Every move keeps who did it and when.
4. **Mark as dispatched**: everyone who bills gets a notice that names the payment to invoice, with a link to the
   contract. Nothing is invoiced by itself.

## 4. The schedule (5 min)

1. On a project, **Schedule**, "Start from a template": the starter "Interior fit-out, measuring to handover"
   (9 tasks) and a first day. Every date is worked out in your working days and holidays.
2. Change how long a task takes: everything that waits for it moves. Make two tasks wait for each other: refused.
3. **Agree the plan**: the dates as they stand are kept as the baseline, once.
4. Record that a task started and finished later than planned: the page shows the plan beside the agreed plan,
   per task and for the whole project ("3 days late").
5. Name a payment line of the contract on a task (Handover): when it is finished, those who bill are told.

## 5. On site (7 min)

1. On a project, **Site**: today's **log** (what was done, what stood in the way, the plan for the next day),
   **photos** (made smaller before they are sent), and **attendance** (who worked, present or half a day).
   Yesterday's workers are offered again.
2. **Snags and issues**: raise a snag with a photo, who deals with it and by when. "Mark as fixed" (whoever is on
   site), "Close the snag" (whoever inspects), or "Open it again" with the reason.
3. **Inspections**: keep a checklist ("Before handover" comes with the program), start an inspection from it,
   mark each point as passing, failing or not applying. A point that failed becomes a snag with one press.
4. **Change requests**: write down what the client asked for on site. "Write a change order" opens the contract
   with the change order form filled in; or decline it with the reason.
5. **Visits**: enter a client's visit, and afterwards what came of it.
6. **Handover**: how things stand and what a careful handover would still wait for. "Download the handover PDF"
   and "Download the documents and photos (zip)".

## 6. The phone, without a signal (5 min)

1. On the project's Site page, **Use on the phone**. The page "On site today" opens. On a phone: the browser's
   menu, "Add to Home screen".
2. Switch the phone to flight mode (on a laptop: the browser's developer tools, Network, "Offline"). The page says
   "No signal".
3. Write today's log, add a photo, mark attendance, press "Started today" on a task, raise a snag, and mark the
   points of an inspection. The bar at the top says how many entries wait to be sent.
4. Close the page and open it again, still without a signal: it opens, with everything that was entered.
5. Switch the signal back on: "Everything is sent." Open the project's own Site pages: it is all there, once.
6. What does not work without a signal, on purpose: buying, stock and money.

## 7. Another country (3 min)

Sign in as `admin@test-interiors.example` (the UAE workspace, which opens in Arabic). The same paths in dirhams:
add a material and a vendor, order three packs, and the order shows 5% VAT instead of GST and is numbered by the
calendar year (`PO/2026/0001`). The page for the phone and every other screen read right to left.

## What to say about cost

What a job needs, what an order comes to, the schedule's dates and the cut list's totals are our own code in
`packages/calc`; documents are printed by our own worker; photos stay in our own object store; the offline page
uses what every browser has built in. Phase 5 added no library, no service and no recurring cost
(`docs/audits/phase-5-zero-cost-audit.md`).
