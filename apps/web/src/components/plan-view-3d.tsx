"use client";

import type { Scene } from "@designos/floorplan";
import { buttonClass } from "@designos/ui";
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

const HEIGHT = 480;
const colour = (name: string, fallback: string): string =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;

/** What each part of a module is drawn in when its line has no colour of its own, and what never takes one. */
const WOOD = "#d8c3a5";
const FIXED: Partial<Record<string, string>> = {
  handle: "#4a4a4a",
  skirting: "#5a5046",
  countertop: "#3b3b3b",
  mattress: "#f2f0ea",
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
  };
}) {
  const holder = useRef<HTMLDivElement>(null);
  const act = useRef<(what: "corner" | "top" | "left" | "right" | "closer" | "farther") => void>(
    () => undefined,
  );
  const [view, setView] = useState<"corner" | "top">("corner");
  const [failed, setFailed] = useState(false);
  const parts = shown.modules.reduce((sum, module) => sum + module.parts.length, 0);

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
    const all = new THREE.Box3();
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
      scene.add(mesh);
      all.expandByObject(mesh);
      made.push(geometry);
    };
    for (const room of shown.floors) {
      if (room.points.length < 3) continue;
      const shape = new THREE.Shape(room.points.map(([x, y]) => new THREE.Vector2(x, y)));
      const geometry = new THREE.ShapeGeometry(shape);
      // The plan lies flat: across stays across, down the picture goes away from the eye.
      geometry.rotateX(Math.PI / 2);
      const mesh = new THREE.Mesh(geometry, floor);
      scene.add(mesh);
      all.expandByObject(mesh);
      made.push(geometry);
    }
    for (const box of shown.walls) stand(box, wall);
    for (const module of shown.modules) {
      const own = module.finish && /^#[0-9a-f]{6}$/i.test(module.finish) ? module.finish : WOOD;
      for (const part of module.parts) stand(part, paint(FIXED[part.role] ?? own));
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
        data-boxes={shown.walls.length}
        data-rooms={shown.floors.length}
        data-modules={shown.modules.length}
        data-parts={parts}
        data-view={view}
        className="overflow-hidden rounded-xl border border-line bg-surface"
        style={{ height: HEIGHT, touchAction: "none" }}
      />
    </div>
  );
}
