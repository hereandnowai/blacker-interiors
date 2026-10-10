# Photo-like renders (Blender)

What it is: on a draft design's 3D page, **Render this view** asks our own server to draw the view with real
light. The picture arrives among the design's pictures and goes into the deck like any other (ADR-0013). Nothing
here uses AI, and nothing leaves our machines.

Rendering is **off** unless it is switched on. With it off, the 3D view, "Take a picture of this view" and the
deck work as before, and the page says that rendering is switched off.

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| `RENDER_PROVIDER` | `off` | `blender` starts Blender; `mock` answers at once with a small picture (development, tests). |
| `BLENDER_BIN` | none | The Blender program to start. Needed for `blender`. |
| `RENDER_TIMEOUT_SECONDS` | `600` | A render that takes longer is stopped and marked as failed. |
| `RENDER_THREADS` | `4` | How many processor threads Blender may use (0 leaves it to Blender). |
| `RENDER_DRAFT_DAILY_CAP` / `RENDER_FINAL_DAILY_CAP` | `60` / `20` | A workspace's renders a day. The API reads these. |
| `WORKER_QUEUES` | `default,render` | Which queues a worker takes from. A worker without Blender must not take `render`. |

The API and the worker read the same `RENDER_PROVIDER`: the API to know whether to accept a request, the worker to
know whether it can make the picture.

## On the development Mac

Blender 5.2.2 LTS is installed from Homebrew (`brew install --cask blender`). Before starting the app:

```
export RENDER_PROVIDER=blender
export BLENDER_BIN=/Applications/Blender.app/Contents/MacOS/Blender
bash infra/scripts/dev-run.sh
```

Without these two lines the development stack uses the stand-in, and a "render" is a grey picture of one pixel.

Measured on this Mac (Apple silicon, 4 threads, a furnished bedroom): a quick draft (1280 by 960, 32 samples)
takes about 35 seconds, of which Blender's own start is a few. A final picture (1920 by 1440, 128 samples) has
not been timed yet; expect a few minutes.

To prove that Blender itself works with the worker's code:

```
BLENDER_BIN=/Applications/Blender.app/Contents/MacOS/Blender \
  pnpm --filter @designos/worker exec vitest run --config vitest.int.config.ts test-int/design-render.test.ts
```

## On Node A

Not set up yet. It needs a container of its own (the worker's code with Blender beside it, taking the `render`
queue only, capped in processor and memory), and the ordinary worker there must be told `WORKER_QUEUES=default`.
Until that container exists, leave `RENDER_PROVIDER` unset on Node A: rendering is then off on the live site.
Node A's processor is slower per render than the Mac; times are to be measured there (PV-Q1).

## When a render fails

The design's 3D page lists every render with what became of it.

| It says | What happened | What to do |
| --- | --- | --- |
| it took too long and was stopped | Over `RENDER_TIMEOUT_SECONDS`. | Try the quick draft; a very large flat may need a longer limit. |
| the renderer gave up | Blender ended with an error. The worker's log has Blender's last lines. | Read the log; try the test above. |
| the renderer stopped before it was done | The worker was restarted while rendering. | Ask for the render again. |
| the design went to review before the picture was ready | Pictures change only while a design is a draft. | Open the design again as its next version, then render. |
| Today's renders for this workspace are used up | The daily allowance. | Tomorrow, or raise the cap in the settings. |
