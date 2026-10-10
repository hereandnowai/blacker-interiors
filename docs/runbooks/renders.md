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

Rendering is off on the live site until all three of these are done. Each is the owner's step, like a deploy.

1. **Build the render image** for the version that is deployed, next to the other three: the Dockerfile's target
   is `render` and the image is `designos-render:<sha>` (the worker's image with Blender 5.2.2 from the Blender
   Foundation's release beside it; the build checks the archive against its published checksum). It is about
   1.5 GB larger than the worker's image. `infra/scripts/images-smoke.sh` builds it and makes it render a small
   room under the restrictions it runs with; that proof has not run anywhere yet, because Docker does not stay
   up on the development Mac and GitHub starts no jobs until 1 November. **The first build on Node A is
   therefore the first real test of this image.**
2. **Say that rendering is on**: `RENDER_PROVIDER=blender` in the env file on Node A. The API reads it to accept
   requests; the ordinary worker is told `WORKER_QUEUES=default` by the compose file and makes no renders.
3. **Start the `render` service** of `infra/compose/node-a/app.yml`. It is in a profile of its own (`render`), so
   an ordinary deploy does not start it. It takes one render at a time and is held to four processor cores and
   4 GB, because Node A is shared with other applications.

The exact commands are not written here on purpose: `deploy.sh` and `dc.sh` live on Node A, not in this
repository, and `deploy.sh` builds and starts three images today. Ask for the steps once the link to Node A works.

To switch rendering off again: stop the `render` service and set `RENDER_PROVIDER=off`. Requests that were
waiting stay waiting until it is started again.

Node A's processor is slower per render than the Mac's; times are to be measured there with the first renders
(PV-Q1). Using its graphics card would need NVIDIA's container toolkit on a shared machine: not done, and the
owner's call.

## When a render fails

The design's 3D page lists every render with what became of it.

| It says | What happened | What to do |
| --- | --- | --- |
| it took too long and was stopped | Over `RENDER_TIMEOUT_SECONDS`. | Try the quick draft; a very large flat may need a longer limit. |
| the renderer gave up | Blender ended with an error. The worker's log has Blender's last lines. | Read the log; try the test above. |
| the renderer stopped before it was done | The worker was restarted while rendering. | Ask for the render again. |
| the design went to review before the picture was ready | Pictures change only while a design is a draft. | Open the design again as its next version, then render. |
| Today's renders for this workspace are used up | The daily allowance. | Tomorrow, or raise the cap in the settings. |
