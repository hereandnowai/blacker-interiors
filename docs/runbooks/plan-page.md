# The public plan page ("send your plan, get a first proposal")

What it is: a page of your workspace that anyone can open without signing in:
`<your site>/start/<workspace>`. A visitor sends a picture of their floor plan (or types their rooms), checks
the rooms, picks a look and a budget, says who they are, and at once gets:

- a price **range** for their rooms (never one figure), and
- a PDF that says "Indicative, subject to site measurement" on every sheet.

You get a **lead** in the pipeline, marked as coming from the plan page, assigned by your usual rules.
On that lead's page the card **From the plan page** shows what the visitor gave: the rooms with their sizes, the
look and budget they chose, the range they were shown (as it was kept, not worked out again), their proposal as
a PDF, and the plan they sent (the part of it they chose to keep). If their plan could not be checked for
personal details it was never sent to AI; the card says so, and you read the plan yourself.

When that lead is won and becomes a project, **Add a floor plan** on the project starts with the rooms the
client gave, already filled in. Check each line against their plan, correct what is wrong, and save: the plan
they sent is kept with the new floor plan as its picture.

The page is **off** until you switch it on.

## Switching it on

1. Sign in, open **Settings**, then **Plan page**.
2. Type your rates: for each kind of room and each budget (Essential, Standard, Premium), what one square foot
   (or square metre) of floor usually comes to with you, everything included. These are your own figures. The
   program works nothing out for you. Leave a field empty for a kind of room you would rather price after a
   visit: the proposal then says "After a site visit" for it.
3. Set how the range is shown: how far below and above the worked-out amount (10% and 15% unless you change
   them), and what to round to (1000).
4. Tick "The public plan page is switched on" and save. The page shows its address; put it on your website or
   send it to people.

It cannot be switched on before every budget has at least one rate.

## How the price range is worked out

Area of the room, times your rate for that kind of room at the chosen budget; the range runs from so many
percent below to so many above, each end rounded outwards. The total is the rooms added up. It is plain
arithmetic on your own rates (`packages/calc/src/indicative.ts`). AI has no part in it, and it is not a quote.

## Reading the plan with AI (optional)

With AI switched on (see `docs/runbooks/ai.md`), a visitor who accepts the notice can send a picture and have
the rooms read for them:

1. The visitor cuts the edges of the picture away in the browser.
2. On our own server, names, phone numbers, e-mail and street addresses and identity numbers on it are found
   and covered. Nothing has left the server yet.
3. Only the covered copy is sent, to Groq and to nobody else (never Google for a visitor).
4. The rooms come back for the visitor to check and correct.

The visitor types the rooms instead, and the page goes on as before, whenever: AI is not switched on, the
visitor does not accept the notice, the covering step is unsure of itself, the day's or month's allowance is
used up, or nobody answers.

## Limits

| What | Limit |
| --- | --- |
| Visits started from one address | 10 in 10 minutes |
| Plans sent from one address | 5 a day |
| Size of a picture | 10 MB, JPEG or PNG |
| Rooms in one visit | 40 |
| Plans read by AI in a month, per workspace | `AI_FLOORPLAN_MONTHLY_CAP` (60) |

Every start needs a small proof of work done by the visitor's browser (no outside captcha service).

## What is kept

- The visit (`app.plan_intakes`): the answer to the notice, the rooms, the look, the budget, the range as it
  was shown, the lead and the deck. The visitor's secret is kept only as a hash, in a cookie their scripts
  cannot read.
- The picture as it was sent, the picture as it was worked on and the covered copy, in our own file store.
- The consent records: one for the notice about AI (accepted or not), one for news and offers if ticked.
- A visit that was **not finished** can be picked up again on the same device for 7 days. A day after that the
  worker removes it together with the plan that was sent (the picture as sent, as worked on and the covered
  copy). Nothing of it is kept, and the audit log says how many were removed. A visit that ended as a lead is
  never removed this way.

How long the picture of a visit that ended as a lead is kept is not decided yet (question P3-Q20): until you
say, it stays with the lead.

## When something is wrong

| What a visitor sees | What it means |
| --- | --- |
| The page does not exist (404) | It is switched off, or the address has the wrong workspace name. |
| Only "Start", no offer to read a plan | AI is not switched on for this workspace or this server. |
| "Your plan could not be read automatically" | The covering was unsure, or AI did not answer. They type the rooms. |
| "Too many tries from here" | The limits above. |
| "The proposal could not be made just now" | The PDF could not be printed. You still have the lead; look at the worker's log. |
