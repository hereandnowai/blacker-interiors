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

Today: their name, and their projects with you (name, stage, since when). Quotes, invoices, designs to approve
and how to pay follow in the next steps of Phase 3 S9. A client never sees another client's projects.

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
