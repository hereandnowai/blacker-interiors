# SPDX-License-Identifier: GPL-3.0-or-later
#
# This file runs inside Blender and uses Blender's Python interface (bpy). It is therefore kept under the GNU
# General Public License, version 3 or later, in this folder of its own (ADR-0013); see README.md beside it.
# Nothing else in the repository is under that licence, and nothing here is copied from Blender.
"""Draws one view of a furnished flat with Cycles.

Started by the worker, never by a person in a request:

    blender --background --factory-startup --python-exit-code 1 \
        --python tools/blender/render_scene.py -- job.json out.png

`job.json` holds the scene as `sceneOf` of `packages/floorplan` made it (metres; x right and y down the plan,
z up; an angle turns about the upright axis, 0 pointing right and 90 down the plan), the place to look from, the
size of the picture and how carefully to draw it:

    { "scene": {...}, "camera": {"from": {x, y, z}, "to": {x, y, z}, "fovDeg": 70},
      "width": 1280, "height": 960, "samples": 32, "threads": 4 }

The plan's y runs down the page and Blender's Y runs up it, so every y is taken with its sign turned and every
angle likewise: the flat is then the same way round in the picture as in the browser's view.
"""

import json
import math
import sys

import bpy
from mathutils import Vector

WALL = "#f1ede4"
FLOOR = "#d9d2c5"
CEILING = "#ffffff"
WOOD = "#d8c3a5"
# What a part is drawn in whatever its module's colour: (colour, roughness, metallic).
FIXED = {
    "handle": ("#4a4a4a", 0.3, 1.0),
    "skirting": ("#5a5046", 0.6, 0.0),
    "countertop": ("#3b3b3b", 0.25, 0.0),
    "mattress": ("#f2f0ea", 0.9, 0.0),
    "leg": ("#4a4034", 0.5, 0.0),
}
ROUGH = {"cushion": 0.95, "rug": 1.0, "shutter": 0.45, "top": 0.4}


def linear(hex_colour):
    """A colour as it is written on the web, as the light it stands for."""
    text = hex_colour.lstrip("#")
    if len(text) != 6:
        text = "d8c3a5"
    out = []
    for i in (0, 2, 4):
        c = int(text[i : i + 2], 16) / 255
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return (out[0], out[1], out[2], 1.0)


_materials = {}


def material(hex_colour, roughness=0.6, metallic=0.0):
    key = (hex_colour.lower(), roughness, metallic)
    if key in _materials:
        return _materials[key]
    made = bpy.data.materials.new(name=f"m{len(_materials)}")
    made.use_nodes = True
    # The surface is built here, node by node: what a new material starts with differs between Blender versions.
    tree = made.node_tree
    tree.nodes.clear()
    shader = tree.nodes.new("ShaderNodeBsdfPrincipled")
    shader.inputs["Base Color"].default_value = linear(hex_colour)
    shader.inputs["Roughness"].default_value = roughness
    shader.inputs["Metallic"].default_value = metallic
    surface = tree.nodes.new("ShaderNodeOutputMaterial")
    tree.links.new(shader.outputs["BSDF"], surface.inputs["Surface"])
    _materials[key] = made
    return made


def unit_cube():
    """A cube one metre along each side about its middle: every box of the scene is this cube, stretched."""
    h = 0.5
    corners = [(x, y, z) for x in (-h, h) for y in (-h, h) for z in (-h, h)]
    faces = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    mesh = bpy.data.meshes.new("box")
    mesh.from_pydata(corners, [], faces)
    mesh.update()
    # One empty place for a material: each box fills it for itself (see `stand`).
    mesh.materials.append(None)
    return mesh


def stand(collection, cube, box, paint):
    """A box of the scene: its length along its angle on the plan."""
    piece = bpy.data.objects.new("box", cube)
    piece.location = (box["centre"]["x"], -box["centre"]["y"], box["centre"]["z"])
    piece.scale = (box["size"]["length"], box["size"]["thickness"], box["size"]["height"])
    piece.rotation_euler = (0.0, 0.0, -math.radians(box["angleDeg"]))
    # Every box shares the one cube, so its material belongs to the box and not to the cube: set on the cube,
    # the last material given would paint them all.
    piece.material_slots[0].link = "OBJECT"
    piece.material_slots[0].material = paint
    collection.objects.link(piece)


def lie(collection, points, height, paint, name):
    """A room's floor, or its ceiling: its outline lying flat at a height."""
    if len(points) < 3:
        return None
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([(x, -y, height) for x, y in points], [], [tuple(range(len(points)))])
    mesh.update()
    flat = bpy.data.objects.new(name, mesh)
    flat.active_material = paint
    collection.objects.link(flat)
    return flat


def build(job):
    scene_in = job["scene"]
    camera_in = job["camera"]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    everything = scene.collection
    cube = unit_cube()

    wall = material(WALL, 0.9)
    floor = material(FLOOR, 0.5)
    ceiling = material(CEILING, 0.95)
    height = float(scene_in["height"])
    # Looked at from above its ceiling a room is shown open, as in the browser's view.
    roofed = camera_in["from"]["z"] < height

    for room in scene_in["floors"]:
        points = [(p[0], p[1]) for p in room["points"]]
        lie(everything, points, 0.0, floor, "floor")
        if roofed:
            lie(everything, points, height, ceiling, "ceiling")
        if len(points) >= 3:
            # A lamp at the ceiling of every room, as strong as the room is large.
            xs = [p[0] for p in points]
            ys = [p[1] for p in points]
            across = max(xs) - min(xs)
            down = max(ys) - min(ys)
            lamp_data = bpy.data.lights.new(name="lamp", type="AREA")
            lamp_data.shape = "RECTANGLE"
            lamp_data.size = max(0.3, across * 0.4)
            lamp_data.size_y = max(0.3, down * 0.4)
            lamp_data.energy = 7.0 * max(1.0, across * down)
            lamp_data.color = (1.0, 0.95, 0.88)
            lamp = bpy.data.objects.new("lamp", lamp_data)
            lamp.location = ((min(xs) + max(xs)) / 2, -(min(ys) + max(ys)) / 2, height - 0.05)
            everything.objects.link(lamp)

    for box in scene_in["walls"]:
        stand(everything, cube, box, wall)

    for module in scene_in["modules"]:
        own = module.get("finish") or WOOD
        for part in module["parts"]:
            role = part.get("role", "carcass")
            if role in FIXED:
                colour, roughness, metallic = FIXED[role]
                paint = material(colour, roughness, metallic)
            else:
                paint = material(own, ROUGH.get(role, 0.55))
            stand(everything, cube, part, paint)

    # Daylight: a plain bright sky that comes in through the windows, and a sun for shadows with an edge.
    world = bpy.data.worlds.new("sky")
    world.use_nodes = True
    sky = world.node_tree
    sky.nodes.clear()
    background = sky.nodes.new("ShaderNodeBackground")
    background.inputs["Color"].default_value = (0.72, 0.84, 1.0, 1.0)
    background.inputs["Strength"].default_value = 0.8
    sky_out = sky.nodes.new("ShaderNodeOutputWorld")
    sky.links.new(background.outputs["Background"], sky_out.inputs["Surface"])
    scene.world = world
    sun_data = bpy.data.lights.new(name="sun", type="SUN")
    sun_data.energy = 2.0
    sun_data.angle = math.radians(2.0)
    sun = bpy.data.objects.new("sun", sun_data)
    sun.rotation_euler = (math.radians(50.0), 0.0, math.radians(35.0))
    everything.objects.link(sun)

    eye_data = bpy.data.cameras.new("eye")
    eye_data.sensor_fit = "VERTICAL"
    eye_data.angle_y = math.radians(float(camera_in["fovDeg"]))
    eye_data.clip_start = 0.05
    eye_data.clip_end = 500.0
    eye = bpy.data.objects.new("eye", eye_data)
    start = Vector((camera_in["from"]["x"], -camera_in["from"]["y"], camera_in["from"]["z"]))
    aim = Vector((camera_in["to"]["x"], -camera_in["to"]["y"], camera_in["to"]["z"]))
    gaze = aim - start
    if gaze.length < 1e-6:
        gaze = Vector((0.0, 0.0, -1.0))
    eye.location = start
    eye.rotation_euler = gaze.to_track_quat("-Z", "Y").to_euler()
    everything.objects.link(eye)
    scene.camera = eye

    render = scene.render
    render.engine = "CYCLES"
    render.resolution_x = int(job["width"])
    render.resolution_y = int(job["height"])
    render.resolution_percentage = 100
    render.image_settings.file_format = "PNG"
    render.image_settings.color_mode = "RGB"
    render.film_transparent = False
    # Colours are shown as they were chosen: a finish picked as a colour should come out as that colour in
    # ordinary light, not washed towards white.
    try:
        scene.view_settings.view_transform = "Standard"
        scene.view_settings.look = "None"
    except TypeError:
        pass
    threads = int(job.get("threads", 0))
    if threads > 0:
        render.threads_mode = "FIXED"
        render.threads = threads
    scene.cycles.device = "CPU"
    scene.cycles.samples = int(job["samples"])
    scene.cycles.use_adaptive_sampling = True
    # The noise that few samples leave is taken out, where this build of Blender can.
    try:
        scene.cycles.use_denoising = True
    except (AttributeError, TypeError):
        pass
    return scene


def main():
    if "--" not in sys.argv:
        raise SystemExit("usage: blender ... --python render_scene.py -- job.json out.png")
    job_path, out_path = sys.argv[sys.argv.index("--") + 1 :][:2]
    with open(job_path, encoding="utf-8") as handle:
        job = json.load(handle)
    scene = build(job)
    scene.render.filepath = out_path
    bpy.ops.render.render(write_still=True)


main()
