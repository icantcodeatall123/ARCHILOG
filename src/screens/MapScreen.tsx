// Map of buildings: every building with coordinates as a pin on the offline basemap, and a
// panel to find buildings, pin the ones not placed yet, move a pin, or open a building.
import { useNavigate } from "@tanstack/react-router";
import { workQuery } from "@/components/Links";
import { usePlaceText } from "@/lib/useCityLabel";
import { titleCase } from "@/lib/titleCase";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import type { ProjectInfo, ProjectInput } from "@/ipc/types";
import { useExecute, useProjects, useSearch } from "@/ipc/queries";
import { imageUrls } from "@/ipc/images";
import { useCards } from "@/components/grid/useCards";
import { scoreAll } from "@/lib/fuzzy";
import { workInput, workPlace } from "@/lib/works";
import { useScope } from "@/lib/scope";
import { cn } from "@/lib/utils";
import { strings } from "@/strings";
import { Button } from "@/components/ui/button";
import { Input, Segmented } from "@/components/ui/controls";
import { Tooltip } from "@/components/ui/tooltip";
import { IconClose } from "@/components/icons";
import { leadArchitects } from "@/components/team/TeamEditor";
import { BuildingMap, type Area, type MapHandle } from "@/components/map/BuildingMap";

const s = strings.map;
const round = (v: number) => Math.round(v * 1e6) / 1e6;

/** The library filter for a box drawn on the map: south west north east, to about 10 m. */
export const areaQuery = (a: Area) => `area:"${[a.south, a.west, a.north, a.east].map((v) => v.toFixed(4)).join(" ")}"`;

/** The full input for updateProject (it replaces every field), with new coordinates. */
export function withCoordinates(p: ProjectInfo, lat: number | null, lon: number | null): ProjectInput {
  return workInput(p, { lat, lon });
}

/** The line under a work's name: who it is by, its year, its place. */
function useFacts() {
  const place = usePlaceText();
  return (p: ProjectInfo) => [leadArchitects(p.credits)[0]?.name, p.yearEnd ?? p.yearStart, workPlace(p, place)].filter(Boolean).join(" / ");
}
const onMap = (p: ProjectInfo) => p.lat != null && p.lon != null;

/** `workId`: open on that work, selected (the On the map link of a filtered library, D-137). */
export default function MapScreen({ workId }: { workId?: string }) {
  const projects = useProjects();
  const facts = useFacts();
  const execute = useExecute();
  const [selectedId, setSelectedId] = useState<string | null>(workId ?? null);
  // Asked again for another work (the screen stays mounted): that one is selected (derived state).
  const [askedFor, setAskedFor] = useState(workId);
  if (workId !== askedFor) {
    setAskedFor(workId);
    if (workId) setSelectedId(workId);
  }
  const [placing, setPlacing] = useState<ProjectInfo | null>(null);
  const [drawing, setDrawing] = useState(false);
  const navigate = useNavigate();
  const [tab, setTab] = useState<"on" | "off" | null>(null);
  const [q, setQ] = useState("");
  const handle = useRef<MapHandle | null>(null);

  const scope = useScope();
  // The half of the library that shows (D-168), and always the work the map was opened on.
  const all = useMemo(() => (projects.data ?? []).filter((p) => !scope || p.domain === scope || p.id === workId), [projects.data, scope, workId]);
  const placed = useMemo(() => all.filter(onMap), [all]);
  const unplaced = useMemo(() => all.filter((p) => !onMap(p)), [all]);
  // Start on the list that has something in it.
  const list = tab ?? (placed.length === 0 && unplaced.length > 0 ? "off" : "on");
  const rows = useMemo(() => {
    const src = list === "on" ? placed : unplaced;
    if (!q.trim()) return [...src].sort((a, b) => a.name.localeCompare(b.name));
    return src
      .map((p) => ({ p, sc: Math.max(scoreAll(q, p.name, p.aliases), scoreAll(q, [p.city, p.country, ...p.credits.map((c) => c.name)].filter(Boolean).join(" ")) - 20) }))
      .filter((x) => x.sc > 0)
      .sort((a, b) => b.sc - a.sc)
      .map((x) => x.p);
  }, [list, placed, unplaced, q]);
  const selected = all.find((p) => p.id === selectedId) ?? null;

  // A photo for each work on the map, for its clusters: its chosen image, else its first.
  const firsts = useSearch({ query: "has:building", mode: "fullImages", group: "building", sort: "buildingName", reverse: false, seed: 0, padding: 0 }, placed.length > 0);
  const coverIds = useMemo(() => {
    const byName = new Map(placed.map((p) => [p.name, p]));
    const out: { workId: string; assetId: string }[] = [];
    for (const g of firsts.data?.groups ?? []) {
      const p = byName.get(g.label);
      const id = p?.heroAssetId ?? firsts.data!.ids[g.start];
      if (p && id) out.push({ workId: p.id, assetId: id });
    }
    return out;
  }, [placed, firsts.data]);
  const covers = useCards("a".repeat(coverIds.length), coverIds.map((c) => c.assetId));
  const thumbFor = useMemo(() => {
    const byAsset = new Map(covers.filter((c) => c.width > 0).map((c) => [c.assetId, imageUrls.thumb(c.assetId, c.contentHash, 256)]));
    const byWork = new Map(coverIds.map((c) => [c.workId, byAsset.get(c.assetId) ?? null]));
    return byAsset.size ? (workId: string) => byWork.get(workId) ?? null : undefined;
  }, [covers, coverIds]);

  const searchArea = (a: Area) => {
    setDrawing(false);
    void navigate({ to: "/browse", search: { q: areaQuery(a), title: s.areaTitle } });
  };

  const select = (p: ProjectInfo | null) => {
    setSelectedId(p?.id ?? null);
    if (p && onMap(p)) handle.current?.flyTo(p.lon!, p.lat!, 9);
  };

  // Asked to open on a work: go there once the works are loaded and the map has drawn.
  const flown = useRef<string | null>(null);
  useEffect(() => {
    const p = workId ? all.find((x) => x.id === workId) : undefined;
    if (!p || flown.current === p.id || !onMap(p)) return;
    const t = setTimeout(() => {
      flown.current = p.id;
      handle.current?.flyTo(p.lon!, p.lat!, 9);
    }, 300);
    return () => clearTimeout(t);
  }, [workId, all]);

  const startPlacing = (p: ProjectInfo) => {
    setPlacing(p);
    // Fly to the building's city when the map already knows it.
    const at = p.city ? handle.current?.findPlace(p.city) : null;
    if (at) handle.current?.flyTo(at[0], at[1], 9);
    else if (onMap(p)) handle.current?.flyTo(p.lon!, p.lat!, 9);
  };

  const place = (lon: number, lat: number) => {
    const p = placing;
    if (!p) return;
    setPlacing(null);
    execute.mutate(
      { type: "updateProject", projectId: p.id, input: withCoordinates(p, round(lat), round(lon)) },
      {
        onSuccess: () => {
          setSelectedId(p.id);
          setTab("on");
          toast(s.placedToast(p.name), { duration: 2500 });
        },
      },
    );
  };

  const removePin = (p: ProjectInfo) => {
    execute.mutate({ type: "updateProject", projectId: p.id, input: withCoordinates(p, null, null) }, { onSuccess: () => setSelectedId(null) });
  };

  // Esc leaves placing or drawing before anything else sees it.
  useEffect(() => {
    if (!placing && !drawing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setPlacing(null);
      setDrawing(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [placing, drawing]);

  return (
    <div className="relative h-full overflow-hidden bg-surface">
      <BuildingMap
        buildings={placed}
        selectedId={selectedId}
        placing={!!placing}
        onSelect={(id) => select(id ? (all.find((p) => p.id === id) ?? null) : null)}
        onPlace={place}
        onReady={(h) => (handle.current = h)}
        insetLeft={336}
        areaMode={drawing}
        onArea={searchArea}
        thumbFor={thumbFor}
      />

      <aside aria-label={s.title} className="absolute top-4 bottom-4 left-4 flex w-[320px] flex-col overflow-hidden rounded-xl border border-line bg-raised shadow-popover">
        <header className="px-5 pt-5 pb-4">
          <h1 className="display text-3xl font-bold">{titleCase(s.title)}</h1>
          <p className="mt-1.5 text-2xs text-ink-3">{s.placed(placed.length, all.length)}</p>
        </header>

        {selected && <SelectedBuilding p={selected} onClose={() => setSelectedId(null)} onMove={() => startPlacing(selected)} onRemove={() => removePin(selected)} />}

        {all.length === 0 && projects.isSuccess ? (
          <div className="px-5 pb-5">
            <p className="text-base text-ink">{s.noBuildings}</p>
            <p className="mt-1.5 text-sm text-ink-3">{s.noBuildingsHint}</p>
          </div>
        ) : (
          <>
            <div className="px-5 pb-3">
              <Input value={q} placeholder={s.filter} aria-label={s.filter} onChange={(e) => setQ(e.target.value)} />
              <div className="mt-3.5">
                <Segmented<"on" | "off">
                  label={s.lists}
                  value={list}
                  onChange={setTab}
                  options={[
                    { value: "on", label: `${s.onMap} ${placed.length.toLocaleString()}` },
                    { value: "off", label: `${s.notPlaced} ${unplaced.length.toLocaleString()}` },
                  ]}
                />
              </div>
            </div>
            <ul className="al-scroll min-h-0 flex-1 px-inset-list pb-inset-list" aria-label={list === "on" ? s.onMap : s.notPlaced}>
              {rows.length === 0 && <li className="px-3.5 py-3 text-sm text-ink-3">{q.trim() ? s.noMatch : list === "on" ? s.emptyOnMap : s.emptyNotPlaced}</li>}
              {rows.map((p) =>
                list === "on" ? (
                  <li key={p.id}>
                    <button
                      type="button"
                      aria-current={p.id === selectedId || undefined}
                      onClick={() => select(p)}
                      className={cn("flex w-full flex-col rounded-md px-3.5 py-2 text-left hover:bg-hover", p.id === selectedId && "bg-hover")}
                    >
                      <span className="truncate text-base text-ink">{p.name}</span>
                      <span className="truncate text-2xs text-ink-3">{facts(p)}</span>
                    </button>
                  </li>
                ) : (
                  <li key={p.id} className={cn("flex items-center gap-3 rounded-md px-3.5 py-2 hover:bg-hover", placing?.id === p.id && "bg-hover")}>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-base text-ink">{p.name}</span>
                      <span className="truncate text-2xs text-ink-3">{facts(p)}</span>
                    </span>
                    <Button size="sm" variant={placing?.id === p.id ? "primary" : "secondary"} onClick={() => (placing?.id === p.id ? setPlacing(null) : startPlacing(p))}>
                      {placing?.id === p.id ? s.cancel : s.place}
                    </Button>
                  </li>
                ),
              )}
            </ul>
          </>
        )}
        <p className="border-t border-line px-5 py-3 text-xs leading-[var(--al-leading-normal)] text-ink-3">{s.detail}</p>
      </aside>

      {!placing && placed.length > 0 && (
        <div className="pointer-events-none absolute top-4 right-4 left-[352px] flex justify-center">
          {drawing ? (
            <div role="status" className="pointer-events-auto flex items-center gap-4 rounded-full bg-ink py-1.5 pr-1.5 pl-5 text-sm text-ink-inverse shadow-popover">
              <span className="truncate">{s.areaHint}</span>
              <Tooltip label={s.cancel} shortcut="Esc">
                <button type="button" aria-keyshortcuts="Escape" onClick={() => setDrawing(false)} className="flex h-7 shrink-0 items-center rounded-full px-3 text-ink-inverse hover:bg-viewer-hover">
                  {s.cancel}
                </button>
              </Tooltip>
            </div>
          ) : (
            <Button className="pointer-events-auto shadow-popover" onClick={() => setDrawing(true)}>
              {s.area}
            </Button>
          )}
        </div>
      )}

      {placing && (
        <div className="pointer-events-none absolute top-4 right-4 left-[352px] flex justify-center">
          <div role="status" className="pointer-events-auto flex items-center gap-4 rounded-full bg-ink py-1.5 pr-1.5 pl-5 text-sm text-ink-inverse shadow-popover">
            <span className="truncate">{s.placeOn(placing.name)}</span>
            <Tooltip label={s.cancel} shortcut="Esc">
              <button type="button" aria-keyshortcuts="Escape" onClick={() => setPlacing(null)} className="flex h-7 shrink-0 items-center rounded-full px-3 text-ink-inverse hover:bg-viewer-hover">
                {s.cancel}
              </button>
            </Tooltip>
          </div>
        </div>
      )}
    </div>
  );
}

function SelectedBuilding({ p, onClose, onMove, onRemove }: { p: ProjectInfo; onClose: () => void; onMove: () => void; onRemove: () => void }) {
  const navigate = useNavigate();
  const facts = useFacts();
  const first = useSearch({ query: `building:${p.id}`, mode: "fullImages", domain: null }, !p.heroAssetId);
  const assetId = p.heroAssetId ?? first.data?.assetIds[0] ?? null;
  const card = useCards(assetId ? "a" : "", assetId ? [assetId] : [])[0];
  return (
    <section aria-label={p.name} className="mx-4 mb-4 overflow-hidden rounded-lg border border-line bg-canvas">
      {card && <img src={imageUrls.thumb(card.assetId, card.contentHash, 512).split("#")[0]} alt="" className="aspect-[2/1] w-full bg-skeleton object-cover" />}
      <div className="p-4">
        <div className="flex items-start justify-between gap-3">
          <h2 className="font-display text-md leading-[var(--al-leading-snug)] font-bold text-ink">{p.name}</h2>
          <Tooltip label={strings.map.deselect} shortcut="Esc">
            <Button variant="ghost" size="iconSm" className="-mt-1 -mr-1.5 shrink-0" aria-label={strings.map.deselect} onClick={onClose}>
              <IconClose />
            </Button>
          </Tooltip>
        </div>
        <p className="mt-1 text-2xs text-ink-3">{facts(p)}</p>
        <div className="mt-3.5 flex items-center gap-2">
          <Button size="sm" variant="primary" onClick={() => void navigate({ to: "/browse", search: { q: workQuery(p.name), title: p.name } })}>
            {strings.map.open}
          </Button>
          <Button size="sm" onClick={onMove}>
            {onMap(p) ? strings.map.move : strings.map.place}
          </Button>
        </div>
        {onMap(p) && (
          <Button variant="plain" className="mt-3 h-auto rounded-xs px-0 text-2xs" onClick={onRemove}>
            {strings.map.removePin}
          </Button>
        )}
      </div>
    </section>
  );
}
