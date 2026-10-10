# Switching e-mail on

DesignOS sends notification e-mails (a follow-up is due, a lead was given to you, and so on) through an adapter,
`packages/integrations/email`. Until the steps below are done, e-mail is **off**: people still see every notification
inside the app (the bell), and nothing else changes.

Only the worker sends mail. It uses two routes:

| Route | What it is | Daily limit (default) |
|---|---|---|
| Main | Brevo's free SMTP relay | 300 messages for the whole installation (`EMAIL_DAILY_CAP`) |
| Fallback | a normal mailbox, for example Gmail | 100 messages (`EMAIL_FALLBACK_DAILY_CAP`) |

The fallback is used when the main route has used up its day or cannot be reached. Each workspace may send 100
messages a day (`EMAIL_TENANT_DAILY_CAP`); its admins get a notification at 80%. When a limit is reached, the
remaining notifications simply stay in the app.

## What you need to do (once)

Never paste a password or key into chat, a ticket or git. Type it only into the encrypted settings file in step 3.

1. **Create the Brevo account** (free plan) at brevo.com with the platform's e-mail address.
   In Brevo, open "SMTP & API", then "SMTP", and create an SMTP key. Keep the page open: you need the login and the key.
2. **Let Brevo send for the domain.** In Brevo, open "Senders, domains & dedicated IPs", add the platform domain, and
   copy the DKIM records it shows into `infra/tofu/cloudflare` (variable `email`). Then run `tofu apply` there.
   Wait until Brevo shows the domain as authenticated.
3. **Add the settings on Node A.** Run this on your Mac. It opens the encrypted settings file in an editor:

   ```
   ssh -t hn@ai 'sops --input-type dotenv --output-type dotenv ~/designos/secrets/prod.sops.env'
   ```

   Add these lines (use your own values), then save and close:

   ```
   EMAIL_PROVIDER=smtp
   EMAIL_FROM=no-reply@<your platform domain>
   SMTP_HOST=smtp-relay.brevo.com
   SMTP_PORT=587
   SMTP_USER=<the SMTP login Brevo shows>
   SMTP_PASSWORD=<the SMTP key>
   ```

   Do not change any other line in that file.
4. **Deploy** the current version again so that the containers read the new settings:

   ```
   ssh hn@ai '~/designos/deploy.sh <tag>'
   ```

5. **Check.** In the app, give yourself a follow-up that is due now. Within two minutes the bell shows it and the
   e-mail arrives. The Notifications page no longer says that e-mail is not set up.

## Optional: the fallback mailbox

Create an app password for a Gmail account (Google Account, Security, App passwords), then add to the same file:

```
SMTP_FALLBACK_HOST=smtp.gmail.com
SMTP_FALLBACK_PORT=465
SMTP_FALLBACK_USER=<the Gmail address>
SMTP_FALLBACK_PASSWORD=<the app password>
EMAIL_FALLBACK_FROM=<the Gmail address>
```

A mailbox can only send as itself, which is why the fallback has its own sender address.

## Switching it off again

Set `EMAIL_PROVIDER=off` in the settings file and deploy. Notifications that were waiting to be sent are dropped after
24 hours; they stay visible in the app.

## Where to look when mail does not arrive

- Worker log: `ssh hn@ai 'docker logs --tail 100 designos-app-worker-1'`. A failing job is named `notification-emails`.
- Each notification records what happened to its e-mail (`email_state` and `email_note` in `app.notifications`):
  `sent` (and by which route), `skipped` (`preference`: the person switched it off; `workspace_allowance` or
  `allowance`: a daily limit was reached; `expired`: older than 24 hours; `inactive`: the person has left), `failed`
  (`rejected`: the mail server refused it for good), or `pending` with `unavailable` (the server could not be
  reached; it is tried again up to five times).
- Today's counts are in `platform.quota_counters` with `scope = 'email'`.

## For developers

- Development and the end-to-end tests use `EMAIL_PROVIDER=mock` (`infra/scripts/dev-env.sh`): messages stay in the
  worker's memory and nothing leaves the machine.
- The app's compose file on Node A is read from the `main` checkout, so the settings above take effect only once the
  version that passes them to the containers (`infra/compose/node-a/app.yml`) is on `main`.
