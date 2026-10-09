"use client";

import { focusRing } from "@designos/ui";
import { useState } from "react";
import { MapView, type MapLabels, type MapPoint, type MapSettings } from "./map-view";

/** "Show on map" under a timeline entry. The map, and with it the tiles, is loaded only when someone opens it. */
export function MapDisclosure({
  settings,
  point,
  summary,
  unavailable,
  labels,
}: {
  settings: MapSettings;
  point: MapPoint;
  summary: string;
  unavailable: string;
  labels: MapLabels;
}) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <details
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
      }}
      className="text-sm"
    >
      <summary
        className={`inline-flex min-h-11 cursor-pointer items-center rounded px-1 font-semibold text-ink-soft ${focusRing}`}
      >
        {summary}
      </summary>
      {failed ? (
        <p role="status" className="mb-2 rounded-lg bg-warn-tint p-3 font-semibold text-warn">
          {unavailable}
        </p>
      ) : null}
      {open ? (
        <MapView
          settings={settings}
          view={point}
          zoom={16}
          marker={point}
          onTileError={() => {
            setFailed(true);
          }}
          labels={labels}
          className="h-56 w-full rounded-lg border border-line"
        />
      ) : null}
    </details>
  );
}
