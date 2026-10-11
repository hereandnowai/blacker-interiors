# The client's own page (the portal)

A client can see their projects with you on a page of their own. They have no password and no account: you send
them a link, and the link signs them in.

## Letting a client in

1. Open the client (Clients, then the client's name).
2. In the card **Their own page**, press **Make a sign-in link**.
3. Copy the link and send it to the client yourself (WhatsApp, e-mail, SMS).

The link is shown once, to you. It works **once**, for **three days**. Whoever opens it first and presses
"Sign in" is signed in as that client, so send it to the client only. After signing in they stay signed in on
that device for 30 days.

If the client says the link does not work (it was used already, or it is too old), make a new one.

## Ending a client's access

In the same card, **End their access** signs the client out on every device and spoils every link that was not
used yet. Make a new link when they should come back in.

## What the client sees

- Their name and their projects with you (name, stage, since when).
- For each project, the **quotes that went out to them**: the newest version that was issued, with its date,
  until when it is valid, the amount and where it stands. A draft, a version waiting for approval inside the
  firm and a version that a later one replaced are never shown.
- For each project, the **invoices that were issued**, with the amount, what was paid and what is still to pay
  (the same figures as your own list under Invoices).
- **Download (PDF)** beside a quote or an invoice, once its PDF has been made: press the PDF button on the quote
  or the invoice yourself once, and the client can download it from then on. Until then the client reads "Ask
  us for the PDF".

- **How to pay** beside an invoice that has something due: the amount to pay now, a UPI code to scan (or a
  button that opens the UPI app on a phone) made out for exactly that amount with the invoice number as its
  reference, and your bank account. These are the UPI ID and the bank account that stood in Settings, Billing
  on the day the invoice was issued. The portal takes no money itself: the client pays with their own app or
  bank, and you record the payment on the invoice as before; the client's page then shows it.

- **Designs you have shown them**, with their answer. See "Showing a design to the client" below.

A client never sees another client's projects, quotes, invoices or designs.

## Showing a design to the client

1. The design must be **approved** inside the firm first (the usual review).
2. On the design's page, in the card **The client**, press **Show it to the client**. This needs the right to
   review designs.
3. The client sees it on their project's page: the look, the colours, each room in your words, what goes into
   it, the pictures you put into the deck, and the deck as a PDF if you have made it. **No price is shown**; a
   design has none.
4. The client answers once: **I approve this design**, or **I would like changes** with what should change.
   Their answer, with their words, appears in the same card on the design's page.
5. If they ask for changes: open the design again (it becomes the next version), change it, have it approved,
   and show it again. Their earlier words stay in the card while you revise; showing the new version starts a
   new round.

**Take it back from the client** hides the design from them again; an answer they gave stays on record.
When a client answers, the person who showed them the design and the designer who sent it for review are told:
in Notifications, and by e-mail or push if they chose so under "How you are told".

## What is kept

- The link: only a fingerprint of its secret (`app.magic_links`), with when it runs out and when it was used.
- The session: only a fingerprint of its secret (`app.portal_sessions`), the client, when they were last there.
- The audit log says who made a link (never the link itself) and that a client signed in.

## When something is wrong

| What you see | What it means |
| --- | --- |
| "This link cannot be used" | It was used already, is older than three days, or was opened on another address than it was made for. Make a new one. |
| "You are signed out" on the client's page | Their 30 days are over, they signed out, or you ended their access. Send a new link. |
| The card is missing on the client's page | The server did not answer for it just now; load the page again. |
