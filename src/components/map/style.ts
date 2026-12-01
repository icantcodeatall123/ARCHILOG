// The offline basemap: a Protomaps world extract (zoom 0 to 5) and Latin label glyphs, bundled
// with the app and served by the archilog:// scheme (Vite's /__map in browser mode). No network.
import type { FilterSpecification, LayerSpecification, StyleSpecification } from "maplibre-gl";
import { layers, namedFlavor } from "@protomaps/basemaps";
import type { ProjectInfo } from "@/ipc/types";
import { strings } from "@/strings";
import { mapBase, pmtilesUrl } from "./urls";

export { mapBase, pmtilesUrl };

export const BASEMAP = "protomaps";
export const BUILDINGS = "buildings";
/** Vector data stops at zoom 5; past city level it would only magnify. */
export const MAX_ZOOM = 12;

function token(name: string, fallback: string): string {
  if (typeof window === "undefined") return fallback;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

/** Marker colors from the design tokens (read at style time, so the theme applies). */
export function markerColors() {
  return {
    accent: token("--al-accent", "red"),
    canvas: token("--al-canvas", "white"),
    ink: token("--al-ink", "black"),
    onAccent: token("--al-on-accent", "white"),
  };
}

export const isDark = () => document.documentElement.dataset.theme === "dark";

/** Basemap layers in the quiet white (or black) flavor. No sprite ships, so icon layers go. */
export function basemapLayers(dark: boolean): LayerSpecification[] {
  return layers(BASEMAP, namedFlavor(dark ? "black" : "white"), { lang: "en" }).filter((l) => !("layout" in l && l.layout && "icon-image" in l.layout));
}

export function buildStyle(dark: boolean): StyleSpecification {
  return {
    version: 8,
    glyphs: `${mapBase()}/fonts/{fontstack}/{range}.pbf`,
    sources: {
      [BASEMAP]: { type: "vector", url: `pmtiles://${pmtilesUrl()}`, attribution: strings.map.attribution },
    },
    layers: basemapLayers(dark),
  };
}

export type BuildingPoint = { type: "Feature"; geometry: { type: "Point"; coordinates: [number, number] }; properties: { id: string; name: string } };
export type BuildingPoints = { type: "FeatureCollection"; features: BuildingPoint[] };

/** Buildings with coordinates as points (lon, lat), carrying what the labels need. */
export function buildingFeatures(projects: ProjectInfo[]): BuildingPoints {
  return {
    type: "FeatureCollection",
    features: projects
      .filter((p) => p.lat != null && p.lon != null)
      .map((p) => ({ type: "Feature", geometry: { type: "Point", coordinates: [p.lon!, p.lat!] }, properties: { id: p.id, name: p.name } })),
  };
}

/** Building markers: clusters (with counts), points, the selected point, and name labels. */
export function buildingLayers(): LayerSpecification[] {
  const c = markerColors();
  const isCluster: FilterSpecification = ["has", "point_count"];
  const isPoint: FilterSpecification = ["!", ["has", "point_count"]];
  return [
    {
      id: "clusters",
      type: "circle",
      source: BUILDINGS,
      filter: isCluster,
      paint: { "circle-color": c.accent, "circle-radius": ["step", ["get", "point_count"], 13, 10, 16, 50, 20], "circle-stroke-width": 2, "circle-stroke-color": c.canvas },
    },
    {
      id: "cluster-count",
      type: "symbol",
      source: BUILDINGS,
      filter: isCluster,
      layout: { "text-field": ["get", "point_count_abbreviated"], "text-font": ["Noto Sans Medium"], "text-size": 11, "text-allow-overlap": true },
      paint: { "text-color": c.onAccent },
    },
    {
      id: "points",
      type: "circle",
      source: BUILDINGS,
      filter: isPoint,
      paint: { "circle-color": c.accent, "circle-radius": 5.5, "circle-stroke-width": 2, "circle-stroke-color": c.canvas },
    },
    {
      id: "selected",
      type: "circle",
      source: BUILDINGS,
      filter: ["==", ["get", "id"], ""],
      paint: { "circle-color": c.accent, "circle-radius": 8, "circle-stroke-width": 3, "circle-stroke-color": c.canvas },
    },
    {
      id: "point-labels",
      type: "symbol",
      source: BUILDINGS,
      filter: isPoint,
      minzoom: 4,
      layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Medium"], "text-size": 12, "text-anchor": "left", "text-offset": [0.9, 0], "text-optional": true, "text-max-width": 12 },
      paint: { "text-color": c.ink, "text-halo-color": c.canvas, "text-halo-width": 1.5 },
    },
  ];
}
