"use client";

import { buttonClass, inputClass } from "@designos/ui";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { MapView, roundCoordinate, type MapPoint, type MapSettings } from "./map-view";

export interface MapPickerProps {
  settings: MapSettings;
  /** Where the map opens when there is no pin yet. */
  start: MapPoint & { zoom: number };
  initial: { latitude: string; longitude: string };
  error?: string | undefined;
}

const LAST_SPOT = "designos:map:last-spot";
const NUMBER = /^-?\d{1,3}(\.\d+)?$/;

const parse = (latitude: string, longitude: string): MapPoint | null => {
  if (!NUMBER.test(latitude) || !NUMBER.test(longitude)) return null;
  const point = { latitude: Number(latitude), longitude: Number(longitude) };
  return Math.abs(point.latitude) <= 90 && Math.abs(point.longitude) <= 180 ? point : null;
};

/**
 * Marks where a site visit or meeting takes place. The two coordinate fields are the form's values: clicking the map
 * or "Use my location" fills them, and they can be typed or pasted, so the map is never the only way to give a place.
 * The map itself appears on request, which keeps tile use low.
 */
export function MapPicker({ settings, start, initial, error }: MapPickerProps) {
  const t = useTranslations("activities.map");
  const [latitude, setLatitude] = useState(initial.latitude);
  const [longitude, setLongitude] = useState(initial.longitude);
  const [open, setOpen] = useState(initial.latitude !== "");
  const [view, setView] = useState<MapPoint & { zoom: number }>(() => {
    const marked = parse(initial.latitude, initial.longitude);
    return marked ? { ...marked, zoom: 16 } : start;
  });
  const [notice, setNotice] = useState<"location" | "tiles" | null>(null);
  const marker = parse(latitude, longitude);

  // Open near the last spot marked in this browser, when there is one and nothing is marked yet.
  useEffect(() => {
    if (initial.latitude !== "") return;
    try {
      const [lat, lng] = (window.localStorage.getItem(LAST_SPOT) ?? "").split(",");
      const last = parse(lat ?? "", lng ?? "");
      if (last) setView({ ...last, zoom: 13 });
    } catch {
      // storage is blocked: start from the workspace's country
    }
  }, [initial.latitude]);

  const place = (point: MapPoint, recentre: boolean): void => {
    setLatitude(String(point.latitude));
    setLongitude(String(point.longitude));
    setNotice(null);
    if (recentre) setView({ ...point, zoom: 16 });
    try {
      window.localStorage.setItem(LAST_SPOT, `${String(point.latitude)},${String(point.longitude)}`);
    } catch {
      // not remembered
    }
  };

  const locate = (): void => {
    setOpen(true);
    if (!("geolocation" in navigator)) {
      setNotice("location");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        place(
          {
            latitude: roundCoordinate(position.coords.latitude),
            longitude: roundCoordinate(position.coords.longitude),
          },
          true,
        );
      },
      () => {
        setNotice("location");
      },
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  };

  const field = (name: "latitude" | "longitude", value: string, set: (v: string) => void) => (
    <div className="flex flex-col gap-1">
      <label htmlFor={`activity-${name}`} className="text-sm font-semibold text-ink">
        {t(name)}
      </label>
      <input
        id={`activity-${name}`}
        name={name}
        type="text"
        inputMode="decimal"
        dir="ltr"
        maxLength={14}
        autoComplete="off"
        value={value}
        onChange={(event) => {
          set(event.target.value.trim());
        }}
        aria-describedby={error ? "activity-coordinates-error" : undefined}
        aria-invalid={error ? true : undefined}
        className={inputClass}
      />
    </div>
  );

  return (
    <fieldset className="flex flex-col gap-3 rounded-lg border border-line p-4">
      <legend className="px-1 text-sm font-semibold text-ink">{t("title")}</legend>
      <p className="text-sm text-muted">{t("hint")}</p>
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => {
            setOpen(!open);
          }}
          className={buttonClass("secondary")}
        >
          {t(open ? "hide" : "show")}
        </button>
        <button type="button" onClick={locate} className={buttonClass("secondary")}>
          {t("useMyLocation")}
        </button>
        {marker ? (
          <button
            type="button"
            onClick={() => {
              setLatitude("");
              setLongitude("");
            }}
            className={buttonClass("ghost")}
          >
            {t("clear")}
          </button>
        ) : null}
      </div>
      {notice ? (
        <p role="status" className="rounded-lg bg-warn-tint p-3 text-sm font-semibold text-warn">
          {t(notice === "location" ? "locationFailed" : "unavailable")}
        </p>
      ) : null}
      {open ? (
        <MapView
          settings={settings}
          view={view}
          zoom={view.zoom}
          marker={marker}
          onPick={(point) => {
            place(point, false);
          }}
          onTileError={() => {
            setNotice("tiles");
          }}
          labels={{ map: t("label"), zoomIn: t("zoomIn"), zoomOut: t("zoomOut") }}
        />
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        {field("latitude", latitude, setLatitude)}
        {field("longitude", longitude, setLongitude)}
      </div>
      {error ? (
        <p id="activity-coordinates-error" className="text-sm font-semibold text-bad">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
