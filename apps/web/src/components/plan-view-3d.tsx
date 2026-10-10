"use client";

import { extrudeLevel, FloorPlanError, readFloorPlan, type FloorPlan } from "@designos/floorplan";
import { buttonClass } from "@designos/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

const HEIGHT = 480;
/** A module whose line gives no height is drawn as high as a base unit. */
const MODULE_HEIGHT_UM = 900_000;
/** The scene is in metres; the plan is in micrometres. */
const m = (um: number): number => um / 1_000_000;
const colour = (name: string, fallback: string): string =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;

/**
 * A floor plan in 3D (PRD M4; Phase 3 S5): the walls raised from the plan and cut around doors and windows
 * (`extrudeLevel`), each room's floor, and a camera that goes round. It is a picture of the plan, not another
 * way to change it; the buttons do with the keyboard what a mouse does by dragging. Without WebGL the page
 * says so and shows nothing. A design adds its modules: each a box on its outline on the floor, as high as its
 * line says.
 */
export interface Module3d {
  points: readonly { x: number; y: number }[];
  heightUm: number | null;
}
const NO_MODULES: readonly Module3d[] = [];

export default function PlanView3d({
  data,
  modules = NO_MODULES,
  labels,
}: {
  /** The plan's document as the API gave it. */
  data: unknown;
  /** What stands in the rooms: each outline on the floor in the plan's own micrometres, and how high it is. */
  modules?: readonly Module3d[];
  labels: {
    canvas: string;
    corner: string;
    top: string;
    left: string;
    right: string;
    closer: string;
    farther: string;
    noWebgl: string;
  };
}) {
  const holder = useRef<HTMLDivElement>(null);
  const act = useRef<(what: "corner" | "top" | "left" | "right" | "closer" | "farther") => void>(
    () => undefined,
  );
  const [view, setView] = useState<"corner" | "top">("corner");
  const [failed, setFailed] = useState(false);
  const plan = useMemo((): FloorPlan | null => {
    try {
      return readFloorPlan(data);
    } catch (err) {
      if (err instanceof FloorPlanError) return null;
      throw err;
    }
  }, [data]);
  const level = plan?.levels[0];
  const boxes = useMemo(() => (level ? extrudeLevel(level) : []), [level]);

  useEffect(() => {
    const el = holder.current;
    if (!el || !level) return;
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

    const made: { dispose: () => void }[] = [];
    const wall = new THREE.MeshLambertMaterial({
      color: new THREE.Color(colour("--color-line-strong", "#cfcabf")),
    });
    const floor = new THREE.MeshLambertMaterial({
      color: new THREE.Color(colour("--color-tint", "#efebe3")),
      side: THREE.DoubleSide,
    });
    const unit = new THREE.MeshLambertMaterial({
      color: new THREE.Color(colour("--color-accent", "#1f5c4d")),
    });
    made.push(wall, floor, unit);
    const all = new THREE.Box3();
    for (const room of level.rooms) {
      const shape = new THREE.Shape(room.polygon.map((p) => new THREE.Vector2(m(p.x), m(p.y))));
      const geometry = new THREE.ShapeGeometry(shape);
      // The plan lies flat: across stays across, down the picture goes away from the eye.
      geometry.rotateX(Math.PI / 2);
      const mesh = new THREE.Mesh(geometry, floor);
      scene.add(mesh);
      all.expandByObject(mesh);
      made.push(geometry);
    }
    for (const box of boxes) {
      const geometry = new THREE.BoxGeometry(m(box.size.length), m(box.size.height), m(box.size.thickness));
      const mesh = new THREE.Mesh(geometry, wall);
      mesh.position.set(m(box.centre.x), m(box.centre.z), m(box.centre.y));
      mesh.rotation.y = (-box.angleDeg * Math.PI) / 180;
      scene.add(mesh);
      all.expandByObject(mesh);
      made.push(geometry);
    }
    for (const module of modules) {
      if (module.points.length < 3) continue;
      const high = m(module.heightUm ?? MODULE_HEIGHT_UM);
      const shape = new THREE.Shape(module.points.map((p) => new THREE.Vector2(m(p.x), m(p.y))));
      const geometry = new THREE.ExtrudeGeometry(shape, { depth: high, bevelEnabled: false });
      // Laid flat like the floors, the box hangs below the floor; lifted by its height it stands on it.
      geometry.rotateX(Math.PI / 2);
      geometry.translate(0, high, 0);
      const mesh = new THREE.Mesh(geometry, unit);
      scene.add(mesh);
      all.expandByObject(mesh);
      made.push(geometry);
    }
    const middle = all.isEmpty() ? new THREE.Vector3() : all.getCenter(new THREE.Vector3());
    const size = all.isEmpty() ? 6 : Math.max(all.getSize(new THREE.Vector3()).length(), 2);

    const camera = new THREE.PerspectiveCamera(45, 1, 0.05, 1000);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(middle);
    controls.maxPolarAngle = Math.PI / 2 - 0.02;
    const draw = (): void => {
      renderer.render(scene, camera);
    };
    controls.addEventListener("change", draw);
    const place = (which: "corner" | "top"): void => {
      if (which === "top") camera.position.set(middle.x, middle.y + size * 1.15, middle.z + 0.001);
      else camera.position.set(middle.x + size * 0.55, middle.y + size * 0.6, middle.z + size * 0.75);
      controls.update();
      draw();
    };
    const turn = (by: number): void => {
      const from = camera.position.clone().sub(controls.target);
      from.applyAxisAngle(new THREE.Vector3(0, 1, 0), by);
      camera.position.copy(controls.target).add(from);
      controls.update();
      draw();
    };
    const dolly = (by: number): void => {
      const from = camera.position.clone().sub(controls.target).multiplyScalar(by);
      camera.position.copy(controls.target).add(from);
      controls.update();
      draw();
    };
    act.current = (what) => {
      if (what === "corner" || what === "top") {
        place(what);
        setView(what);
      } else if (what === "left") turn(-Math.PI / 8);
      else if (what === "right") turn(Math.PI / 8);
      else dolly(what === "closer" ? 0.8 : 1.25);
    };

    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    const canvas = renderer.domElement;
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
    place("corner");
    const watcher = new ResizeObserver(measure);
    watcher.observe(el);
    return () => {
      watcher.disconnect();
      controls.removeEventListener("change", draw);
      controls.dispose();
      for (const thing of made) thing.dispose();
      renderer.dispose();
      canvas.remove();
      act.current = () => undefined;
    };
  }, [level, boxes, modules]);

  if (!plan || !level) return null;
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
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        {button("corner", labels.corner, view === "corner")}
        {button("top", labels.top, view === "top")}
        {button("left", labels.left)}
        {button("right", labels.right)}
        {button("closer", labels.closer)}
        {button("farther", labels.farther)}
      </div>
      <div
        ref={holder}
        role="img"
        aria-label={labels.canvas}
        data-testid="plan-3d"
        data-boxes={boxes.length}
        data-rooms={level.rooms.length}
        data-modules={modules.filter((module) => module.points.length >= 3).length}
        data-view={view}
        className="overflow-hidden rounded-xl border border-line bg-surface"
        style={{ height: HEIGHT, touchAction: "none" }}
      />
    </div>
  );
}
