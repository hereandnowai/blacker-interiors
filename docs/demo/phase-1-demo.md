# Phase 1 demo script

About 25 minutes. Everything runs on a laptop with `bash infra/scripts/dev-stack.sh` and
`bash infra/scripts/dev-run.sh` (the worker starts too), or on the live site once the newest version is deployed.
Sign in as the Blacker sales manager unless a step says otherwise. On a laptop, e-mail and web push use stand-ins:
nothing leaves the machine.

## 1. A lead arrives (4 min)

1. **By hand.** Leads, "Add a lead". Type a name and a phone number without the country code. Show that the number is
   stored in international form and that a wrong number is refused with a clear message.
2. **From the website.** Settings, Enquiry form: switch it on and name the firm's website. Open `/enquiry/blacker`
   in a private window, send an enquiry. Back in Leads it is there, with "Website form" as its source. Point out the
   built-in puzzle that keeps robots out (no outside captcha service) and the consent tick that is put on record.
3. **From a spreadsheet.** Leads, Import: download the template, upload a file with one bad row. Show the preview,
   run the import, and download the report of rows with problems.

## 2. Nobody forgets a lead (5 min)

1. **Assignment.** Settings, Lead assignment: a rule ("referrals go to ...") and a round of people for the rest. Add
   a lead without an owner and show who got it.
2. **Duplicates.** Add a lead with the same phone number typed differently. The lead page warns and offers
   "Merge into this lead"; show that the history of both is kept.
3. **First response.** Settings, Working hours: the firm's week, hours and holidays, and "answer within 2 working
   hours". On the dashboard, "My day" lists the leads still waiting, most urgent first.
4. **Score.** The Leads list sorted by score; Settings, Lead score shows the points and lets the manager change them.
   No AI is involved: it is plain rules.

## 3. Working a lead (5 min)

1. On a lead, log a call and a note. Plan a site visit for later today: type the address, open the map, click the
   spot. The visit appears under "To do" and on "My day".
2. **WhatsApp.** In the WhatsApp card pick "Site visit", switch the language to Tamil, change a word, press
   "Open WhatsApp". WhatsApp opens with the message ready, sent from the staff member's own number. Back on the lead,
   the chat is on the timeline. Then Settings, Message templates: reword one, add one of your own.
3. **Reminders.** Within a minute or two of the visit falling due, the bell in the top bar shows a number. Open
   Notifications: "Follow-up due". Open it: it leads to the lead and is marked as read.
4. Under "How you are told", untick a kind for e-mail or push, save, and show that it is remembered. Explain that
   e-mail and push on phones start once the accounts in `docs/runbooks/email.md` and `docs/runbooks/web-push.md`
   exist; the inbox works without them.

## 4. From lead to project (5 min)

1. Open the pipeline board. Drag the lead through the stages (or use "Move to stage" with the keyboard). Mark another
   one as lost and give the reason.
2. Move the lead to Won. "Turn this lead into a project" appears: confirm the names and press "Create the project".
3. The project page: the client and the property came from the lead; the budget is in rupees; the area is typed and
   shown in square feet; the lead's whole history is on the project's timeline.
4. Add a designer to the team. Sign in as the designer: they see this project and nothing else, can log work on it,
   and cannot see the lead list.
5. Clients: the new client with its contact and property; add a second property and a second project.

## 5. Two workspaces, two worlds (3 min)

1. Sign in as the Test Interiors sales manager (`/t/test-interiors`). The whole app is in Arabic and reads right to
   left; money is in dirhams, areas in square metres, times on Dubai's clock.
2. Do the short version of part 4 there: lead, site visit, won, project. This is the Phase 1 exit test, and it runs
   automatically for both workspaces on every release.
3. Show that neither workspace can see anything of the other (leads, clients, projects, templates, notifications).

## 6. What is underneath (3 min)

1. Audit log: every change made in this demo is there, with who and when. A reminder raised by the system is there
   too.
2. Leads, Sources: leads and wins per source for the month, with the monthly cost you enter and the cost per win.
3. `docs/audits/phase-1-zero-cost-audit.md`: nothing paid was added; every outside service is off until you switch
   it on, capped, and has a fallback.

## What the audience should leave knowing

A lead cannot fall through the cracks: it is assigned, timed, reminded and visible on one board. One click turns a
won lead into a client, a property and a project with its history intact. It works in English, Tamil and Arabic, for
two very different firms, at no running cost.
