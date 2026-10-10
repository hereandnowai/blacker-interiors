"use client";

import type { Scene } from "@designos/floorplan";
import { buttonClass, inputClass } from "@designos/ui";
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { addDesignPicture } from "@/lib/design-actions";

const HEIGHT = 480;
/** A picture taken from the view: four to three, as a sheet of the deck is. */
const PICTURE_WIDTH = 1600;
const PICTURE_HEIGHT = 1200;
const colour = (name: string, fallback: string): string =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;

/** What each part of a module is drawn in when its line has no colour of its own, and what never takes one. */
const WOOD = "#d8c3a5";
const FIXED: Partial<Record<string, string>> = {
  handle: "#4a4a4a",
  skirting: "#5a5046",
  countertop: "#3b3b3b",
  mattress: "#f2f0ea",
  leg: "#4a4034",
};

/**
 * A plan, or a design on its plan, in 3D (PRD M4; Phase 3 S5 and V2): one scene (`sceneOf`) drawn as it is, the
 * walls cut around doors and windows, each room's floor, every module from its parts in its colour, and a
 * camera that goes round. It is a picture, not another way to change the plan; the buttons do with the keyboard
 * what a mouse does by dragging. Without WebGL the page says so and shows nothing.
 */
export default function PlanView3d({
  scene: shown,
  labels,
  picture,
  onFloor,
  picking = false,
  onEye,
}: {
  /** The scene as `sceneOf` made it: metres, x right, y down the plan, z up. */
  scene: Scene;
  labels: {
    canvas: string;
    corner: string;
    top: string;
    left: string;
    right: string;
    closer: string;
    farther: string;
    noWebgl: string;
    /** Looking at one room from inside it: the chooser, its first entry, and the places to stand ("{n}" is the corner's number). */
    lookAt: string;
    whole: string;
    fromDoor: string;
    fromCorner: string;
    fromAbove: string;
  };
  /**
   * On a draft design, for whoever may change it: the view as it is shown is kept as one of the design's
   * pictures, called after the room that is looked at.
   */
  picture?: {
    slug: string;
    projectId: string;
    designId: string;
    take: string;
    taking: string;
    /** "{title}" is what the picture is called. */
    taken: string;
    failed: string;
  };
  /** Told where on the floor a click fell, in the plan's own metres; `picking` shows that one is waited for. */
  onFloor?: (at: { x: number; y: number }) => void;
  picking?: boolean;
  /**
   * Handed, once the view is there, a way to ask where the eye is now: for a render of what is looked at. The
   * eye's place and what it looks at are in the scene's own metres.
   */
  onEye?: (
    ask: () => {
      from: { x: number; y: number; z: number };
      to: { x: number; y: number; z: number };
      fovDeg: number;
      roomId: string;
    },
  ) => void;
}) {
  const holder = useRef<HTMLDivElement>(null);
  const act = useRef<(what: "corner" | "top" | "left" | "right" | "closer" | "farther") => void>(
    () => undefined,
  );
  const look = useRef<(key: string) => void>(() => undefined);
  const shoot = useRef<() => Promise<Blob | null>>(() => Promise.resolve(null));
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  const [taking, setTaking] = useState(false);
  const [view, setView] = useState<"corner" | "top">("corner");
  // The room that is looked at from inside ("" is the whole flat from outside), and where the eye stands in it.
  const [room, setRoom] = useState("");
  const [spot, setSpot] = useState("");
  const [failed, setFailed] = useState(false);
  const parts = shown.modules.reduce((sum, module) => sum + module.parts.length, 0);

  // What the view is drawn with is made once; the scene's own shapes are put in and taken out as it changes, so
  // that moving a module does not throw the eye back to where it started.
  const stage = useRef<{ content: THREE.Group; fit: () => void } | null>(null);
  const cameras = useRef(shown.cameras);
  const floorClick = useRef(onFloor);
  useEffect(() => {
    floorClick.current = onFloor;
  }, [onFloor]);
  const lookedAt = useRef("");
  useEffect(() => {
    lookedAt.current = room;
  }, [room]);
  const eye = useRef(onEye);
  useEffect(() => {
    eye.current = onEye;
  }, [onEye]);

  useEffect(() => {
    const el = holder.current;
    if (!el) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch {
      setFailed(true);
      return;
    }
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(colour("--color-surface", "#ffffff"));
    scene.add(new THREE.AmbientLight(0xffffff, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    sun.position.set(6, 12, 8);
    scene.add(sun);
    const content = new THREE.Group();
    scene.add(content);
    const middle = new THREE.Vector3();
    let size = 6;

    const camera = new THREE.PerspectiveCamera(45, 1, 0.05, 1000);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.maxPolarAngle = Math.PI / 2 - 0.02;
    const draw = (): void => {
      renderer.render(scene, camera);
    };
    controls.addEventListener("change", draw);
    // Inside a room the eye turns where it stands; outside, it goes round the flat.
    let inside = false;
    const place = (which: "corner" | "top"): void => {
      inside = false;
      camera.fov = 45;
      camera.updateProjectionMatrix();
      controls.target.copy(middle);
      if (which === "top") camera.position.set(middle.x, middle.y + size * 1.15, middle.z + 0.001);
      else camera.position.set(middle.x + size * 0.55, middle.y + size * 0.6, middle.z + size * 0.75);
      controls.update();
      draw();
    };
    const turn = (by: number): void => {
      if (inside) {
        const gaze = controls.target.clone().sub(camera.position);
        gaze.applyAxisAngle(new THREE.Vector3(0, 1, 0), -by);
        controls.target.copy(camera.position).add(gaze);
      } else {
        const from = camera.position.clone().sub(controls.target);
        from.applyAxisAngle(new THREE.Vector3(0, 1, 0), by);
        camera.position.copy(controls.target).add(from);
      }
      controls.update();
      draw();
    };
    const dolly = (by: number): void => {
      const from = camera.position.clone().sub(controls.target).multiplyScalar(by);
      camera.position.copy(controls.target).add(from);
      controls.update();
      draw();
    };
    look.current = (key) => {
      const at = cameras.current.find((one) => one.key === key);
      if (!at) return;
      inside = at.kind !== "top";
      camera.fov = at.fovDeg;
      camera.updateProjectionMatrix();
      controls.target.set(at.to.x, at.to.z, at.to.y);
      // Straight above its target a camera has no "up" to turn about: a hair to one side gives it one.
      camera.position.set(at.from.x, at.from.z, at.from.y + (at.kind === "top" ? 0.001 : 0));
      controls.update();
      draw();
    };
    act.current = (what) => {
      if (what === "corner" || what === "top") {
        place(what);
        setView(what);
        setRoom("");
        setSpot("");
      } else if (what === "left") turn(-Math.PI / 8);
      else if (what === "right") turn(Math.PI / 8);
      else dolly(what === "closer" ? 0.8 : 1.25);
    };
    // The view lies the plan flat: what is up in the scene is the view's second number, and down the plan its third.
    const metres = (n: number): number => Math.round(n * 1000) / 1000;
    eye.current?.(() => ({
      from: { x: metres(camera.position.x), y: metres(camera.position.z), z: metres(camera.position.y) },
      to: { x: metres(controls.target.x), y: metres(controls.target.z), z: metres(controls.target.y) },
      fovDeg: camera.fov,
      roomId: lookedAt.current,
    }));
    // The first scene is looked at from the corner; a later one is drawn where the eye already is.
    let placed = false;
    stage.current = {
      content,
      fit: () => {
        const all = new THREE.Box3().setFromObject(content);
        if (all.isEmpty()) {
          middle.set(0, 0, 0);
          size = 6;
        } else {
          all.getCenter(middle);
          size = Math.max(all.getSize(new THREE.Vector3()).length(), 2);
        }
        if (placed) draw();
        else place("corner");
        placed = true;
      },
    };

    const canvas = renderer.domElement;
    // The view as a picture for the deck: drawn once at four to three, larger than the page shows it, and the
    // page's own size put back.
    shoot.current = () =>
      new Promise((resolve) => {
        const ratio = renderer.getPixelRatio();
        const width = Math.max(1, Math.floor(el.clientWidth));
        renderer.setPixelRatio(1);
        renderer.setSize(PICTURE_WIDTH, PICTURE_HEIGHT, false);
        camera.aspect = PICTURE_WIDTH / PICTURE_HEIGHT;
        camera.updateProjectionMatrix();
        draw();
        // Read in the same turn as it was drawn, before the browser clears what was drawn.
        canvas.toBlob((blob) => {
          renderer.setPixelRatio(ratio);
          renderer.setSize(width, HEIGHT);
          camera.aspect = width / HEIGHT;
          camera.updateProjectionMatrix();
          draw();
          resolve(blob);
        }, "image/png");
      });
    // A click that is not the end of a drag says where on the floor it fell, in the plan's own metres.
    let down: { x: number; y: number } | null = null;
    const pressed = (event: PointerEvent): void => {
      down = { x: event.clientX, y: event.clientY };
    };
    const released = (event: PointerEvent): void => {
      const from = down;
      down = null;
      if (!from || !floorClick.current) return;
      if (Math.hypot(event.clientX - from.x, event.clientY - from.y) > 5) return;
      const box = canvas.getBoundingClientRect();
      const ray = new THREE.Raycaster();
      ray.setFromCamera(
        new THREE.Vector2(
          ((event.clientX - box.left) / box.width) * 2 - 1,
          -((event.clientY - box.top) / box.height) * 2 + 1,
        ),
        camera,
      );
      const at = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3());
      if (at) floorClick.current({ x: at.x, y: at.z });
    };
    canvas.addEventListener("pointerdown", pressed);
    canvas.addEventListener("pointerup", released);

    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    canvas.setAttribute("aria-hidden", "true");
    el.appendChild(canvas);
    const measure = (): void => {
      const width = Math.max(1, Math.floor(el.clientWidth));
      renderer.setSize(width, HEIGHT);
      camera.aspect = width / HEIGHT;
      camera.updateProjectionMatrix();
      draw();
    };
    measure();
    const watcher = new ResizeObserver(measure);
    watcher.observe(el);
    return () => {
      watcher.disconnect();
      canvas.removeEventListener("pointerdown", pressed);
      canvas.removeEventListener("pointerup", released);
      controls.removeEventListener("change", draw);
      controls.dispose();
      renderer.dispose();
      canvas.remove();
      stage.current = null;
      act.current = () => undefined;
      look.current = () => undefined;
      shoot.current = () => Promise.resolve(null);
    };
  }, []);

  useEffect(() => {
    const on = stage.current;
    if (!on) return;
    cameras.current = shown.cameras;
    const made: { dispose: () => void }[] = [];
    const wall = new THREE.MeshLambertMaterial({
      color: new THREE.Color(colour("--color-line-strong", "#cfcabf")),
    });
    const floor = new THREE.MeshLambertMaterial({
      color: new THREE.Color(colour("--color-tint", "#efebe3")),
      side: THREE.DoubleSide,
    });
    made.push(wall, floor);
    // One material a colour, however many parts wear it.
    const paints = new Map<string, THREE.MeshLambertMaterial>();
    const paint = (hex: string): THREE.MeshLambertMaterial => {
      let material = paints.get(hex);
      if (!material) {
        material = new THREE.MeshLambertMaterial({ color: new THREE.Color(hex) });
        paints.set(hex, material);
        made.push(material);
      }
      return material;
    };
    // A box of the scene: its length along its angle on the plan, which lies flat under the eye.
    const stand = (
      box: {
        centre: { x: number; y: number; z: number };
        size: { length: number; thickness: number; height: number };
        angleDeg: number;
      },
      material: THREE.Material,
    ): void => {
      const geometry = new THREE.BoxGeometry(box.size.length, box.size.height, box.size.thickness);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(box.centre.x, box.centre.z, box.centre.y);
      mesh.rotation.y = (-box.angleDeg * Math.PI) / 180;
      on.content.add(mesh);
      made.push(geometry);
    };
    for (const room of shown.floors) {
      if (room.points.length < 3) continue;
      const shape = new THREE.Shape(room.points.map(([x, y]) => new THREE.Vector2(x, y)));
      const geometry = new THREE.ShapeGeometry(shape);
      // The plan lies flat: across stays across, down the picture goes away from the eye.
      geometry.rotateX(Math.PI / 2);
      on.content.add(new THREE.Mesh(geometry, floor));
      made.push(geometry);
    }
    for (const box of shown.walls) stand(box, wall);
    for (const module of shown.modules) {
      const own = module.finish && /^#[0-9a-f]{6}$/i.test(module.finish) ? module.finish : WOOD;
      for (const part of module.parts) stand(part, paint(FIXED[part.role] ?? own));
    }
    on.fit();
    return () => {
      on.content.clear();
      for (const thing of made) thing.dispose();
    };
  }, [shown]);

  if (failed) return <p className="text-ink-soft">{labels.noWebgl}</p>;
  const button = (what: Parameters<typeof act.current>[0], text: string, pressed?: boolean) => (
    <button
      type="button"
      {...(pressed === undefined ? {} : { "aria-pressed": pressed })}
      onClick={() => {
        act.current(what);
      }}
      className={buttonClass(pressed ? "primary" : "secondary")}
    >
      {text}
    </button>
  );
  const takePicture = async (): Promise<void> => {
    if (!picture) return;
    setTaking(true);
    setNote({ text: picture.taking, bad: false });
    const title = shown.floors.find((floor) => floor.roomId === room)?.name ?? labels.whole;
    const blob = await shoot.current();
    let ok = false;
    if (blob) {
      const form = new FormData();
      form.set("slug", picture.slug);
      form.set("projectId", picture.projectId);
      form.set("designId", picture.designId);
      form.set("title", title);
      form.set("source", "view");
      form.set("picture", new File([blob], "view.png", { type: "image/png" }));
      const result = await addDesignPicture(form);
      if (result.signIn) {
        window.location.assign(`/auth/login?returnTo=${encodeURIComponent(window.location.pathname)}`);
        return;
      }
      ok = result.ok;
    }
    setTaking(false);
    setNote(
      ok
        ? { text: picture.taken.replace("{title}", title), bad: false }
        : { text: picture.failed, bad: true },
    );
  };
  const spots = shown.cameras.filter((one) => one.roomId === room);
  const spotName = (one: Scene["cameras"][number]): string =>
    one.kind === "door"
      ? labels.fromDoor
      : one.kind === "top"
        ? labels.fromAbove
        : labels.fromCorner.replace("{n}", one.key.slice(one.key.lastIndexOf("corner") + 6));
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        {button("corner", labels.corner, room === "" && view === "corner")}
        {button("top", labels.top, room === "" && view === "top")}
        {button("left", labels.left)}
        {button("right", labels.right)}
        {button("closer", labels.closer)}
        {button("farther", labels.farther)}
      </div>
      {shown.floors.length > 0 && shown.cameras.length > 0 ? (
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex flex-col gap-1">
            <label htmlFor="plan-3d-room" className="text-sm font-semibold text-ink">
              {labels.lookAt}
            </label>
            <select
              id="plan-3d-room"
              value={room}
              onChange={(event) => {
                const next = event.target.value;
                setRoom(next);
                // A room is first seen from its door, or from its first corner when it has none.
                const first = shown.cameras.find((one) => one.roomId === next);
                if (first) {
                  setSpot(first.key);
                  look.current(first.key);
                } else {
                  setSpot("");
                  act.current(view);
                }
              }}
              className={inputClass}
            >
              <option value="">{labels.whole}</option>
              {shown.floors.map((floor) => (
                <option key={floor.roomId} value={floor.roomId}>
                  {floor.name}
                </option>
              ))}
            </select>
          </div>
          {spots.map((one) => (
            <button
              key={one.key}
              type="button"
              aria-pressed={spot === one.key}
              onClick={() => {
                setSpot(one.key);
                look.current(one.key);
              }}
              className={buttonClass(spot === one.key ? "primary" : "secondary")}
            >
              {spotName(one)}
            </button>
          ))}
        </div>
      ) : null}
      {picture ? (
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={taking}
            onClick={() => {
              void takePicture();
            }}
            className={buttonClass("secondary")}
          >
            {picture.take}
          </button>
          <span
            role="status"
            className={note?.bad ? "text-sm font-semibold text-bad" : "text-sm text-ink-soft"}
          >
            {note?.text ?? ""}
          </span>
        </div>
      ) : null}
      <div
        ref={holder}
        role="img"
        aria-label={labels.canvas}
        data-testid="plan-3d"
        data-boxes={shown.walls.length}
        data-rooms={shown.floors.length}
        data-modules={shown.modules.length}
        data-parts={parts}
        data-view={view}
        data-look={spot}
        className="overflow-hidden rounded-xl border border-line bg-surface"
        style={{ height: HEIGHT, touchAction: "none", cursor: picking ? "crosshair" : "grab" }}
      />
    </div>
  );
}
