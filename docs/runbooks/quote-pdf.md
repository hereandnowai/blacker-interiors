# Quote PDFs

How a quote becomes a PDF, how to check that an installation can make one, and what to look at when it cannot.
Design: `docs/adr/0003-pdf-rendering-playwright.md`.

## How it works

1. Someone presses "Download PDF" on a quote. The API works the quote out with the engine, adds the workspace's
   letterhead and who the quote is for, and keeps that with a row in `app.quote_documents` (state `pending`). It
   hands the row's id to the worker's queue (job `quote-pdf`).
2. The worker lays the document out as one HTML page (`packages/pdf-templates`: fonts and logo inside the page),
   prints it with Chromium (no network), stores the file in the object store under
   `tenants/<workspace>/quotes/<quote>/<document>.pdf`, and records its SHA-256, size and page count (`ready`).
3. The page asks every second and a half; when the document is ready the browser downloads it. The API hands the
   file out only if it is exactly what was stored.

The same quote, letterhead and language asked for again is the same document and the same file. A newer document of
a version and language removes the older ones.

**Contracts, invoices, receipts, credit notes and change orders** are printed the same way, with their own
names: the row is in `app.documents` (`kind` says what it is of: `contract`, `invoice`, `receipt`, `credit_note`
or `change_order`; `entity_id` which one), the job is `document-pdf`, and the file is kept under
`tenants/<workspace>/<kind>s/<id>/<document>.pdf`. Everything below applies to them with those names. A cancelled
contract is not printed; removing a draft contract removes its files. A contract's PDF shows the value that was
signed and lists the change orders agreed since.

## Check that an installation can print

No database, queue or network is needed:

```
# on a laptop, once: the browser
pnpm --filter @designos/worker exec playwright-core install --only-shell chromium
pnpm --filter @designos/worker exec tsx src/pdf-selftest.ts

# in the worker image, with the restrictions it runs under in production
docker run --rm --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true \
  --memory 1g <registry>/designos-worker:<tag> node --import tsx src/pdf-selftest.ts
```

Both print `pdf selftest ok: en ...` and `pdf selftest ok: ar ...`. CI runs the second form on every image it builds
(`infra/scripts/images-smoke.sh`).

## When a PDF does not arrive

| What is seen | Where to look |
| --- | --- |
| "The PDF could not be started right now" | the API could not reach the queue (Valkey). Nothing was recorded; try again. |
| "Preparing the PDF…" and then "taking longer than usual" | the worker is not running, or not taking jobs: `docker logs` of the worker; `quote-pdf` jobs in the queue. A document that has waited ten minutes is queued again the next time it is asked for. |
| "The PDF could not be made" | the row is `failed`; `error` on `app.quote_documents` says why (three tries were made). Asking again puts it back in line. |
| `error` mentions the browser or a missing library | run the self-test in the image (above). The image must be built with BuildKit so that the Chromium layer is there. |
| `error`: "The worker has no object store or no printer" | the worker started without its settings: check `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`. |
| A download answers "has to be made again" | the stored file was missing or not what was recorded. The document was forgotten on purpose; press "Download PDF" again. |
| The logo is missing on the PDF, the name is set in type | the logo was replaced or removed after the PDF was asked for; ask for the PDF again. The worker logs "the logo is not in the store". |

Useful queries (as the platform role):

```sql
SELECT status, count(*) FROM app.quote_documents GROUP BY status;
SELECT id, quote_id, locale, error, updated_at FROM app.quote_documents WHERE status = 'failed' ORDER BY updated_at DESC LIMIT 20;
SELECT kind, status, count(*) FROM app.documents GROUP BY kind, status;
```

## The object store's keys

SeaweedFS's S3 gateway is started with one administrator, whose keys are `S3_ACCESS_KEY_ID` and
`S3_SECRET_ACCESS_KEY` from the env file (`infra/compose/node-a/data.yml`). The API and the worker sign every
request with the same two values, and the gateway refuses a request that is not signed with them.

**On Node A, once, before the first version with PDFs is deployed:** the SeaweedFS container that is running was
started before these keys existed, so it has to be made again from the new compose file. Nothing is stored in it
yet. With `main` up to date in `~/designos/repo`, recreate only the `seaweedfs` service of the data stack
(`infra/compose/node-a/data.yml`), with the decrypted env file, the same way the data stack was started
(`~/designos/dc.sh` does the decrypting). Postgres and Valkey are not touched.

The command, run from the Mac (checked on 2026-10-11 with a dry run: it makes the `seaweedfs` container again and
touches nothing else):

```
ssh hn@ai '~/designos/dc.sh -f data.yml up -d --no-deps seaweedfs'
```

Then deploy once more (`ssh hn@ai '~/designos/deploy.sh <sha>'`, the same version is fine), so that the API and
the worker start from the newer `app.yml` (the worker's 1 GB, the newer settings).

Afterwards, ask for a PDF and look at the worker's log: there must be no "refused to store" line.

## Limits

- At most two prints at a time per worker, 90 seconds per print, a fresh browser after 50 prints.
- The worker container has 1 GB of memory (`infra/compose/node-a/app.yml`).
- A logo is PNG, JPEG or WebP, at most 500 KB.
