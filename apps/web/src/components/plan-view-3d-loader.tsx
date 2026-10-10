"use client";

import dynamic from "next/dynamic";
import type { ComponentProps } from "react";
import type PlanView3d from "./plan-view-3d";

// WebGL belongs to the browser: the view is drawn there, never on the server.
const Loaded = dynamic(() => import("./plan-view-3d"), { ssr: false });

export function PlanView3dLoader(props: ComponentProps<typeof PlanView3d>) {
  return <Loaded {...props} />;
}
