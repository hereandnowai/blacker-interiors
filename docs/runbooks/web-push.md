# Switching web push on

Web push shows a notification on a person's phone or computer even when DesignOS is closed (a follow-up is due, a
lead was given to you, and so on). Until the steps below are done it is **off**: people still see every notification
inside the app (the bell) and, if e-mail is on, by e-mail.

How it works: a browser that a person allows hands the app a "subscription" at its maker's push service (Google for
Chrome, Mozilla for Firefox, Apple for Safari, Microsoft for Edge). The worker encrypts each message for that browser
and posts it to the push service, which only passes it on and cannot read it. These services are free and have no
published limit, so nothing is metered. The app signs its messages with a key pair (called VAPID) that you create
once.

## What you need to do (once)

Never paste the private key into chat, a ticket or git. Type it only into the encrypted settings file in step 2.

1. **Create the key pair.** Run this on your Mac, in the repository folder. It prints a public key and a private key:

   ```
   pnpm --filter @designos/integrations-push exec web-push generate-vapid-keys
   ```

   Save both in the Passwords app. If the private key is ever lost or leaked, make a new pair: everyone then has to
   turn notifications on again in their browser.
2. **Add the settings on Node A.** This opens the encrypted settings file in an editor:

   ```
   ssh -t hn@ai 'sops --input-type dotenv --output-type dotenv ~/designos/secrets/prod.sops.env'
   ```

   Add these lines (use your own values), then save and close:

   ```
   PUSH_PROVIDER=webpush
   VAPID_PUBLIC_KEY=<the public key>
   VAPID_PRIVATE_KEY=<the private key>
   VAPID_SUBJECT=mailto:<an address you read>
   ```

   The address is only for the push services, in case they need to reach the sender. Do not change any other line.
3. **Deploy** the current version again so that the containers read the new settings:

   ```
   ssh hn@ai '~/designos/deploy.sh <tag>'
   ```

4. **Check.** In the app open Notifications, and under "On this device" press "Turn on for this browser". Allow
   notifications when the browser asks. Then give yourself a follow-up that is due now: within two minutes the
   notification appears on the device.

## Good to know

- Each person turns it on in each browser they use. On an iPhone or iPad the site must first be added to the Home
  Screen (Share, then "Add to Home Screen"); Safari only allows notifications for sites opened from there.
- A person keeps at most ten browsers. A browser whose subscription has ended is forgotten automatically.
- A push is tried once. If the device cannot be reached, the notification is still in the app.
- Under "How you are told" each person chooses, kind by kind, what comes as a push.

## Switching it off again

Set `PUSH_PROVIDER=off` in the settings file and deploy.

## Where to look when a push does not arrive

- Worker log: `ssh hn@ai 'docker logs --tail 100 designos-app-worker-1'`. A failing job is named
  `notification-pushes`.
- Each notification records what happened to its push (`push_state` and `push_note` in `app.notifications`): `sent`,
  `skipped` (`no_device`: no browser switched on; `preference`: the person switched this kind off; `expired`: older
  than an hour; `inactive`: the person has left), or `failed` (`gone`: the browser had unsubscribed; `unavailable`:
  the push service could not be reached; `interrupted`: the worker stopped half-way).
- The browsers are in `app.push_subscriptions`.

## For developers

- Development and the end-to-end tests use `PUSH_PROVIDER=mock` (`infra/scripts/dev-env.sh`): there is no key, so no
  browser can subscribe, and nothing leaves the machine. The screens still show the push choices.
- A subscription is only accepted when its address is at a known push service (`DEFAULT_PUSH_HOSTS` in
  `packages/integrations/push`), because the worker posts to that address from inside the installation's network.
  `PUSH_ALLOWED_HOSTS` replaces the list, for example for a self-hosted push service.
- The service worker is served at `/sw.js` from `apps/web/src/lib/service-worker.ts`. It only shows notifications:
  no caching, no offline mode.
- The app's compose file on Node A is read from the `main` checkout, so the settings above take effect only once the
  version that passes them to the containers (`infra/compose/node-a/app.yml`) is on `main`.
