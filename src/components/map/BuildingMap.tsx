// Loaded only on the map screen (it is the heaviest dependency in the app).
import { useEffect, useRef, useState } from "react";
import { AttributionControl, Map as MlMap, Marker, NavigationControl, Point, addProtocol, setWorkerUrl, type GeoJSONSource, type LngLatLike, type MapMouseEvent } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
// MapLibre's worker, bundled by Vite as its own script (served from the app, CSP worker-src 'self').
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import { Protocol } from "pmtiles";
import type { ProjectInfo } from "@/ipc/types";
import { useReduceMotion } from "@/lib/motion";
import { onPinch } from "@/lib/pinch";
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

/** A box drawn on the map, in degrees. */
export type Area = { south: number; west: number; north: number; east: number };

export function BuildingMap({
  buildings,
  selectedId,
  placing,
  onSelect,
  onPlace,
  onReady,
  insetLeft = 0,
  areaMode = false,
  onArea,
  thumbFor,
}: {
  buildings: ProjectInfo[];
  selectedId: string | null;
  placing: boolean;
  onSelect: (id: string | null) => void;
  onPlace: (lon: number, lat: number) => void;
  onReady?: (handle: MapHandle) => void;
  /** Width covered by a floating panel: the camera centers in the rest. */
  insetLeft?: number;
  /** Dragging draws a box instead of moving the map; letting go hands the box over. */
  areaMode?: boolean;
  onArea?: (area: Area) => void;
  /** A thumbnail for a work, shown on a cluster that holds it. */
  thumbFor?: (workId: string) => string | null;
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

    const unpinch = onPinch(m.getContainer(), (factor, at) => m.easeTo({ zoom: m.getZoom() + Math.log2(factor), around: m.unproject([at.x, at.y]), duration: 0 }));
    return () => {
      map.current = null;
      unpinch();
      m.remove();
    };
    // The map is rebuilt only for a theme change; data and selection update in place below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dark]);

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

  // Drawing a box: the map stops panning; the box follows the pointer; letting go searches it.
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const area = useRef(onArea);
  useEffect(() => {
    area.current = onArea;
  });
  useEffect(() => {
    const m = map.current;
    if (!m || !areaMode) return;
    m.dragPan.disable();
    m.boxZoom.disable();
    m.getCanvas().style.cursor = "crosshair";
    // The press starts on the map; moving and letting go are followed anywhere, held to the map's edge.
    let start: Point | null = null;
    const at = (e: MouseEvent): Point => {
      const r = m.getCanvas().getBoundingClientRect();
      return new Point(Math.min(Math.max(e.clientX - r.left, 0), r.width), Math.min(Math.max(e.clientY - r.top, 0), r.height));
    };
    const down = (e: MapMouseEvent) => {
      if (e.originalEvent.button !== 0) return;
      start = e.point;
      setBox({ x0: e.point.x, y0: e.point.y, x1: e.point.x, y1: e.point.y });
    };
    const move = (e: MouseEvent) => {
      if (!start) return;
      const p = at(e);
      setBox({ x0: start.x, y0: start.y, x1: p.x, y1: p.y });
    };
    const up = (e: MouseEvent) => {
      const from = start;
      start = null;
      setBox(null);
      const to = at(e);
      // A click, not a drag: nothing to search.
      if (!from || Math.abs(to.x - from.x) < 8 || Math.abs(to.y - from.y) < 8) return;
      const a = m.unproject(from);
      const b = m.unproject(to);
      // Longitudes past a world copy wrap back; a box wider than the world is the whole world.
      const wrap = (v: number) => ((((v + 180) % 360) + 360) % 360) - 180;
      const [w, east] = [Math.min(a.lng, b.lng), Math.max(a.lng, b.lng)];
      const whole = east - w >= 360;
      area.current?.({ south: Math.min(a.lat, b.lat), north: Math.max(a.lat, b.lat), west: whole ? -180 : wrap(w), east: whole ? 180 : wrap(east) });
    };
    m.on("mousedown", down);
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
    return () => {
      m.off("mousedown", down);
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      setBox(null);
      m.dragPan.enable();
      m.boxZoom.enable();
      m.getCanvas().style.cursor = "";
    };
  }, [areaMode, dark]);

  // A photo on each cluster: the first work in it with an image. Markers follow the clusters drawn.
  const thumbs = useRef(thumbFor);
  useEffect(() => {
    thumbs.current = thumbFor;
  });
  const markers = useRef(new Map<number, Marker>());
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    let alive = true;
    const refresh = () => {
      const src = m.getSource<GeoJSONSource>(BUILDINGS);
      if (!src || !thumbs.current) return;
      const seen = new Set<number>();
      for (const f of m.querySourceFeatures(BUILDINGS)) {
        const id = Number(f.properties?.cluster_id);
        if (!f.properties?.cluster || seen.has(id)) continue;
        seen.add(id);
        if (markers.current.has(id)) continue;
        const at = (f.geometry as { coordinates: [number, number] }).coordinates;
        const count = Number(f.properties?.point_count ?? 0);
        void src.getClusterLeaves(id, 12, 0).then((leaves) => {
          if (!alive || markers.current.has(id)) return;
          const url = leaves.map((l) => thumbs.current?.(String(l.properties?.id)) ?? null).find(Boolean);
          if (!url) return;
          const el = document.createElement("button");
          el.type = "button";
          el.className = "al-map-thumb";
          el.setAttribute("aria-label", strings.map.cluster(count));
          const img = document.createElement("img");
          img.src = url;
          img.alt = "";
          const n = document.createElement("span");
          n.textContent = count.toLocaleString();
          el.append(img, n);
          el.addEventListener("click", (ev) => {
            ev.stopPropagation();
            void src.getClusterExpansionZoom(id).then((zoom) => {
              const to = { center: at as LngLatLike, zoom };
              if (latest.current.reduce) m.jumpTo(to);
              else m.easeTo({ ...to, duration: 500 });
            });
          });
          markers.current.set(id, new Marker({ element: el }).setLngLat(at).addTo(m));
        });
      }
      for (const [id, mk] of markers.current) {
        if (!seen.has(id)) {
          mk.remove();
          markers.current.delete(id);
        }
      }
    };
    const onData = (e: { sourceId?: string; isSourceLoaded?: boolean }) => {
      if (e.sourceId === BUILDINGS && e.isSourceLoaded) refresh();
    };
    m.on("moveend", refresh);
    m.on("sourcedata", onData);
    refresh();
    const all = markers.current;
    return () => {
      alive = false;
      m.off("moveend", refresh);
      m.off("sourcedata", onData);
      for (const mk of all.values()) mk.remove();
      all.clear();
    };
  }, [thumbFor, dark, buildings]);

  if (failed) {
    return (
      <div className="flex h-full items-center justify-center bg-surface text-base text-ink-3" role="status">
        {strings.map.failed}
      </div>
    );
  }
  return (
    <div className="relative h-full w-full">
      <div ref={el} className="al-map h-full w-full" />
      {box && (
        <div
          aria-hidden
          className="al-redline pointer-events-none absolute bg-brand-tint"
          style={{ left: Math.min(box.x0, box.x1), top: Math.min(box.y0, box.y1), width: Math.abs(box.x1 - box.x0), height: Math.abs(box.y1 - box.y0) }}
        />
      )}
    </div>
  );
}
