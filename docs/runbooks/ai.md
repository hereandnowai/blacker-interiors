# AI (the Python worker)

What it is: some features may ask an AI model for help (reading a floor plan, writing the words for a room in
the deck). Every such question is a **job**. The API records it; a separate small program, the **AI worker**
(`apps/ai-worker`, Python), is the only thing that calls a model, and only the models you approved
(`config/ai-models.allowlist.json`). It uses the free tiers of Groq and Google AI Studio and nothing else.

AI is **off** unless it is switched on. With it off every feature works by hand, as before.

## What must be true before a model is called

All of these, checked for every job:

1. The API has a worker token (`AI_WORKER_TOKEN`) and the AI worker is running with the same token.
2. The worker has a key for the provider (`GROQ_API_KEY`; `GOOGLE_API_KEY` for Google AI Studio). A provider
   without a key is never called.
3. AI is enabled for the workspace (the pilot switch, Blacker only for now) and the workspace's policy is not
   "off".
4. The person has accepted the notice about what the free tiers do with content.
5. The workspace is not in the EEA, Switzerland or the UK. A person in one of those, a visitor or a client is
   never sent to Google AI Studio.

If any is not true, the job ends at once on the manual path and says why. Nobody sees an error.

## Settings

| Setting | Who reads it | What it does |
| --- | --- | --- |
| `AI_WORKER_TOKEN` | API and AI worker | A long random text, the same in both. Without it the API has no address for the worker at all. It is not a provider's key. |
| `GROQ_API_KEY` | AI worker only | Your Groq key (free tier, Zero Data Retention switched on in the Groq console). |
| `GOOGLE_API_KEY` | AI worker only | Your Google AI Studio key. Leave it out and Google AI Studio is never called. |
| `AI_POLL_SECONDS` | AI worker | How often it looks for waiting jobs when nothing woke it. Default 30. |
| `AI_GROQ_MINUTE_CALLS`, `AI_GOOGLE_MINUTE_CALLS` | AI worker | Calls a minute to each provider, for all workspaces together. Defaults 20 and 10. When the minute is full the worker waits; nothing is refused. |
| `AI_GROQ_DAILY_CALLS`, `AI_GOOGLE_DAILY_CALLS` | API | Calls a day (UTC) to each provider, for all workspaces together. Default 800 each. When the day is used up the provider is not called. |
| `AI_FLOORPLAN_MONTHLY_CAP`, `AI_TEXT_MONTHLY_CAP`, `AI_MODERATION_MONTHLY_CAP` | API | What one workspace may use in a month (UTC). Defaults 60, 300 and 600. |

Set the four provider numbers a little below what each provider's console shows for your free account (question
P3-Q18 in `docs/plans/phase-3.md`). How long a task may take and how much it may write is in
`config/ai-tasks.json`; that file names no model.

Keys are never put in chat, in git or in a log. The API, the ordinary worker and the web app never see a
provider's key.

## On the development Mac

The Groq key is in `~/designos-keys/dev.env` (outside the repository, because the secret scanner also reads
ignored files). With the API running on 3401 and Valkey on 56379, both started with the same
`AI_WORKER_TOKEN`:

```
cd apps/ai-worker
export AI_WORKER_TOKEN=<the same text the API was started with>
export API_INTERNAL_URL=http://127.0.0.1:3401 PUBLIC_URL=http://localhost:3400 VALKEY_URL=redis://127.0.0.1:56379
export GROQ_API_KEY="$(sed -n 's/^GROQ_API_KEY=//p' ~/designos-keys/dev.env)"
uv run python -m designos_ai_worker.main
```

To prove an installation without calling a model: `uv run python -m designos_ai_worker.selftest`.

## Switching it on on Node A (owner's steps)

Do these once, in this order. Until all are done, AI stays off and nothing changes for anyone.

1. Make the worker token and put it, with the Groq key, into the settings file:

   ```
   ssh hn@ai
   openssl rand -hex 32
   sops --input-type dotenv --output-type dotenv ~/designos/secrets/prod.sops.env
   ```

   In the editor add two lines and save: `AI_WORKER_TOKEN=<the text openssl printed>` and
   `GROQ_API_KEY=<your key from the Mac Passwords app>`.

2. The compose file with the `ai-worker` service must be the one on `main` on Node A (`~/designos/repo`).

3. Deploy as usual (`~/designos/deploy.sh <sha>`), so that the API starts with the token.

4. Start the AI worker (it is in a profile of its own, so the usual deploy leaves it alone):

   ```
   IMAGE_TAG=<sha> ~/designos/dc.sh -f app.yml --profile ai up -d ai-worker
   ```

5. Look at its first lines: `docker logs designos-app-ai-worker-1`. It says "the AI worker is up" and which
   providers have a key.

To switch it off again: `~/designos/dc.sh -f app.yml --profile ai stop ai-worker`. Jobs asked for while it is
stopped wait until it is started again. To switch AI off for good, also take `AI_WORKER_TOKEN` out of the
settings file and deploy: from then on every job ends at once on the manual path.

## What is kept

- `app.ai_jobs`: every job, who asked, what became of it, and the answer.
- `app.ai_usage`: every call to a provider: which model, how long, how many tokens, how it ended.
- The audit trail says that a job was taken and how it ended, never what was asked or answered.
- The same question (same task, same prompt, same content) is answered from the answer already there: no
  second call.

## When something is wrong

| What you see | What it means |
| --- | --- |
| The worker's log says "looking for jobs failed: the API answered 404" | The token differs between the API and the worker, or the API has none. |
| "the API could not be reached" | The API is restarting or down. The worker tries again by itself. |
| Jobs end with the reason `no_key` | The worker has no key for any provider the job may use. |
| Jobs end with `allowance_used` | The workspace has used its month's allowance for that task. It is told at 80% and at 100%. |
| Jobs end with `pool_used` | The day's shared allowance at every provider the job may use is used up. It starts again at midnight UTC. |
| Jobs end with `rate_limited` | The provider said "too many" within the last minute for every model the job may use. |
| Jobs end with `all_failed` | Every model that could be asked failed (rate limit, time-out). `app.ai_usage` shows each try. |
| Jobs stay "running" | The worker died in the middle. After 15 minutes the job is handed out again, three times at most. |
| The API refuses a report with `unapproved_model` | The worker named a model that is not in the approved file. This must never happen; stop the worker and look. |
