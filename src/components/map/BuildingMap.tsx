// MapLibre over the offline Protomaps basemap, with the buildings as red pins.
// Loaded only on the map screen (it is the heaviest dependency in the app).
import { useEffect, useRef, useState } from "react";
import { AttributionControl, Map as MlMap, NavigationControl, addProtocol, setWorkerUrl, type GeoJSONSource, type LngLatLike } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
// MapLibre's worker, bundled by Vite as its own script (served from the app, CSP worker-src 'self').
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import { Protocol } from "pmtiles";
import type { ProjectInfo } from "@/ipc/types";
import { useReduceMotion } from "@/lib/motion";
import { strings } from "@/strings";
import { BASEMAP, BUILDINGS, MAX_ZOOM, buildStyle, buildingFeatures, buildingLayers, isDark } from "./style";

let protocolReady = false;
function ensureProtocol() {
  if (protocolReady) return;
  setWorkerUrl(workerUrl);
  addProtocol("pmtiles", new Protocol().tile);
  protocolReady = true;
}

/** The camera survives leaving and coming back to the map. */
let camera: { center: LngLatLike; zoom: number } = { center: [12, 30], zoom: 1.3 };

export type MapHandle = { flyTo: (lon: number, lat: number, zoom?: number) => void; findPlace: (name: string) => [number, number] | null };

export function BuildingMap({
  buildings,
  selectedId,
  placing,
  onSelect,
  onPlace,
  onReady,
  insetLeft = 0,
}: {
  buildings: ProjectInfo[];
  selectedId: string | null;
  placing: boolean;
  onSelect: (id: string | null) => void;
  onPlace: (lon: number, lat: number) => void;
  onReady?: (handle: MapHandle) => void;
  /** Width covered by a floating panel: the camera centers in the rest. */
  insetLeft?: number;
}) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const reduce = useReduceMotion();
  const [dark, setDark] = useState(isDark);
  const [failed, setFailed] = useState(false);
  // Latest values for the map's own event handlers.
  const latest = useRef({ buildings, selectedId, placing, onSelect, onPlace, reduce });
  useEffect(() => {
    latest.current = { buildings, selectedId, placing, onSelect, onPlace, reduce };
  });

  // Follow the app theme.
  useEffect(() => {
    const obs = new MutationObserver(() => setDark(isDark()));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    if (!el.current) return;
    ensureProtocol();
    let m: MlMap;
    try {
      m = new MlMap({
        container: el.current,
        style: buildStyle(dark),
        center: camera.center,
        zoom: camera.zoom,
        minZoom: 0.6,
        maxZoom: MAX_ZOOM,
        attributionControl: false,
        dragRotate: false,
        pitchWithRotate: false,
        touchPitch: false,
        fadeDuration: latest.current.reduce ? 0 : 200,
      });
    } catch {
      // No WebGL (or it was lost): say so instead of a blank panel.
      queueMicrotask(() => setFailed(true));
      return;
    }
    map.current = m;
    m.setPadding({ left: insetLeft, top: 0, right: 0, bottom: 0 });
    m.touchZoomRotate.disableRotation();
    m.keyboard.disableRotation();
    m.addControl(new AttributionControl({ compact: false }), "bottom-right");
    m.addControl(new NavigationControl({ showCompass: false }), "bottom-right");

    m.on("load", () => {
      m.addSource(BUILDINGS, { type: "geojson", data: buildingFeatures(latest.current.buildings), cluster: true, clusterRadius: 36, clusterMaxZoom: 9 });
      for (const layer of buildingLayers()) m.addLayer(layer);
      m.setFilter("selected", ["==", ["get", "id"], latest.current.selectedId ?? ""]);
      onReady?.({
        flyTo: (lon, lat, zoom) => {
          const to = { center: [lon, lat] as LngLatLike, zoom: Math.max(m.getZoom(), zoom ?? 8) };
          if (latest.current.reduce) m.jumpTo(to);
          else m.flyTo({ ...to, duration: 900, essential: false });
        },
        // City labels in the tiles already loaded: enough to fly to a building's city.
        findPlace: (name) => {
          const want = name.trim().toLowerCase();
          if (!want) return null;
          const hit = m.querySourceFeatures(BASEMAP, { sourceLayer: "places" }).find((f) => [f.properties?.name, f.properties?.["name:en"]].some((n) => typeof n === "string" && n.toLowerCase() === want));
          return hit?.geometry.type === "Point" ? (hit.geometry.coordinates as [number, number]) : null;
        },
      });
    });
    m.on("error", (e) => {
      // A missing tile or glyph range is not fatal; a style that fails to parse is.
      console.warn("[map]", e.error?.message ?? e.error);
      if (!m.isStyleLoaded() && String(e.error?.message ?? "").includes("style")) setFailed(true);
    });
    m.on("moveend", () => {
      camera = { center: m.getCenter(), zoom: m.getZoom() };
    });

    const pointer = () => {
      m.getCanvas().style.cursor = latest.current.placing ? "crosshair" : "pointer";
    };
    const reset = () => {
      m.getCanvas().style.cursor = latest.current.placing ? "crosshair" : "";
    };
    for (const id of ["points", "clusters"]) {
      m.on("mouseenter", id, pointer);
      m.on("mouseleave", id, reset);
    }
    m.on("click", (e) => {
      const { placing: isPlacing, onPlace: place, onSelect: select, reduce: still } = latest.current;
      if (isPlacing) {
        place(e.lngLat.lng, e.lngLat.lat);
        return;
      }
      const hit = m.queryRenderedFeatures(e.point, { layers: ["clusters", "points"] })[0];
      if (!hit) return select(null);
      if (hit.layer.id === "points") return select(String(hit.properties?.id));
      const src = m.getSource<GeoJSONSource>(BUILDINGS);
      const clusterId = Number(hit.properties?.cluster_id);
      void src?.getClusterExpansionZoom(clusterId).then((zoom) => {
        const to = { center: (hit.geometry as { coordinates: [number, number] }).coordinates as LngLatLike, zoom };
        if (still) m.jumpTo(to);
        else m.easeTo({ ...to, duration: 500 });
      });
    });

    return () => {
      map.current = null;
      m.remove();
    };
    // The map is rebuilt only for a theme change; data and selection update in place below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dark]);

  // Data, selection, and the placing cursor update without rebuilding.
  useEffect(() => {
    const m = map.current;
    const src = m?.getSource<GeoJSONSource>(BUILDINGS);
    src?.setData(buildingFeatures(buildings));
  }, [buildings]);
  useEffect(() => {
    const m = map.current;
    if (m?.getLayer("selected")) m.setFilter("selected", ["==", ["get", "id"], selectedId ?? ""]);
  }, [selectedId]);
  useEffect(() => {
    const m = map.current;
    if (m) m.getCanvas().style.cursor = placing ? "crosshair" : "";
  }, [placing]);

  if (failed) {
    return (
      <div className="flex h-full items-center justify-center bg-surface text-base text-ink-3" role="status">
        {strings.map.failed}
      </div>
    );
  }
  return <div ref={el} className="al-map h-full w-full" />;
}
