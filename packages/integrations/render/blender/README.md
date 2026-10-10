# The script that runs inside Blender

`render_scene.py` draws one view of a furnished flat with Blender's Cycles engine (ADR-0013). The worker starts
Blender with it and a job file, and reads the picture back:

```
blender --background --factory-startup --python-exit-code 1 \
  --python tools/blender/render_scene.py -- job.json out.png
```

## Licence of this folder

Blender is released under the GNU General Public License, and a script that uses its Python interface (`bpy`)
falls under that licence too. The files in this folder are therefore licensed under the **GNU General Public
License, version 3 or later** (`SPDX-License-Identifier: GPL-3.0-or-later`):
<https://www.gnu.org/licenses/gpl-3.0.html>.

This applies to this folder only. The rest of the repository is not under the GPL: it does not link to Blender
and does not import this script. It starts Blender as a separate program, hands it a file and reads a file back.
The script is not given to anyone outside the firm; if it ever is, it goes with this licence.

Pictures made with Blender belong to whoever made them: Blender's licence says so.

## Trying it by hand

Set `BLENDER_BIN` to the Blender to use (on the Mac: `/Applications/Blender.app/Contents/MacOS/Blender`), then
see `packages/integrations/render` for how the worker calls it, or run the command above with a job file like:

```json
{
  "scene": { "version": 1, "height": 3, "floors": [], "walls": [], "modules": [], "cameras": [] },
  "camera": { "from": { "x": 0, "y": 0, "z": 1.5 }, "to": { "x": 2, "y": 2, "z": 1 }, "fovDeg": 70 },
  "width": 640,
  "height": 480,
  "samples": 16
}
```
