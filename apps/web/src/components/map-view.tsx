"use client";

import "leaflet/dist/leaflet.css";
import type { Map as LeafletMap, Marker } from "leaflet";
import { useEffect, useRef, useState } from "react";

export interface MapSettings {
  /** Same-origin tile address with `{z}`, `{x}` and `{y}`; the API behind it fetches, caches and meters the tiles. */
  tileUrl: string;
  attribution: string;
  maxZoom: number;
}

export interface MapPoint {
  latitude: number;
  longitude: number;
}

export interface MapLabels {
  map: string;
  zoomIn: string;
  zoomOut: string;
}

/** Six decimals is about ten centimetres, and what the database keeps. */
export const roundCoordinate = (value: number): number => Math.round(value * 1e6) / 1e6;

const PIN =
  '<svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true"><path fill="currentColor" stroke="#fff" stroke-width="1.5" d="M12 1.5a7.4 7.4 0 0 0-7.5 7.3C4.5 14.1 12 22.5 12 22.5s7.5-8.4 7.5-13.7A7.4 7.4 0 0 0 12 1.500z"/><circle cx="12" cy="9" r="2.6" fill="#fff"/></svg>';

/**
 * A Leaflet map with at most one pin. Leaflet needs the browser, so it is loaded after the page is interactive; until
 * then (and without JavaScript) there is an empty box, and the place stays readable as text next to it. `view` moves
 * the map when it changes; `onPick` makes a click place the pin.
 */
export function MapView({
  settings,
  view,
  zoom,
  marker,
  onPick,
  onTileError,
  labels,
  className,
}: {
  settings: MapSettings;
  view: MapPoint;
  zoom: number;
  marker: MapPoint | null;
  onPick?: (point: MapPoint) => void;
  /** A tile could not be loaded: the map is switched off, over today's quota, or the tile server is down. */
  onTileError?: () => void;
  labels: MapLabels;
  className?: string;
}) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const pin = useRef<Marker | null>(null);
  const handlers = useRef({ onPick, onTileError });
  const [leaflet, setLeaflet] = useState<typeof import("leaflet") | null>(null);

  useEffect(() => {
    handlers.current = { onPick, onTileError };
  }, [onPick, onTileError]);

  // Create the map once. The first view and the settings are read at that moment; later changes go through the
  // effects below.
  useEffect(() => {
    let cancelled = false;
    let created: LeafletMap | null = null;
    void import("leaflet").then((L) => {
      const element = container.current;
      if (cancelled || !element) return;
      created = L.map(element, {
        center: [view.latitude, view.longitude],
        zoom,
        maxZoom: settings.maxZoom,
        zoomControl: false,
      });
      created.attributionControl.setPrefix(false);
      L.control.zoom({ zoomInTitle: labels.zoomIn, zoomOutTitle: labels.zoomOut }).addTo(created);
      const tiles = L.tileLayer(settings.tileUrl, {
        attribution: settings.attribution,
        maxZoom: settings.maxZoom,
      });
      tiles.on("tileerror", () => handlers.current.onTileError?.());
      tiles.addTo(created);
      created.on("click", (event) => {
        handlers.current.onPick?.({
          latitude: roundCoordinate(event.latlng.lat),
          longitude: roundCoordinate(event.latlng.lng),
        });
      });
      map.current = created;
      setLeaflet(L);
    });
    return () => {
      cancelled = true;
      created?.remove();
      map.current = null;
      pin.current = null;
    };
  }, []);

  useEffect(() => {
    if (leaflet) map.current?.setView([view.latitude, view.longitude], zoom);
  }, [leaflet, view.latitude, view.longitude, zoom]);

  useEffect(() => {
    if (!leaflet || !map.current) return;
    pin.current?.remove();
    pin.current = marker
      ? leaflet
          .marker([marker.latitude, marker.longitude], {
            // The pin only shows a place: it is not a control, so it takes no focus and no clicks.
            keyboard: false,
            interactive: false,
            icon: leaflet.divIcon({
              className: "designos-map-pin",
              html: PIN,
              iconSize: [28, 28],
              iconAnchor: [14, 27],
            }),
          })
          .addTo(map.current)
      : null;
  }, [leaflet, marker?.latitude, marker?.longitude]);

  return (
    <div
      ref={container}
      role="application"
      aria-label={labels.map}
      // Leaflet positions its tiles from the left edge; inside a right-to-left page it must keep doing so.
      dir="ltr"
      className={className ?? "h-64 w-full rounded-lg border border-line"}
    />
  );
}
