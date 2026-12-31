import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useVirtualizer } from "@tanstack/react-virtual";
import { open as openFileDialog } from "@tauri-apps/plugin-dialog";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { api, errorMessage } from "@/ipc";
import { imageUrls } from "@/ipc/images";
import { keys } from "@/ipc/keys";
import { saveSettings, useImportFolders, useJobs, useSettings } from "@/ipc/queries";
import type { CardInfo, CardPhotoInfo, Domain } from "@/ipc/types";
import { between, byDay, selectable, toggleAll, toRows, type Day } from "@/lib/importing";
import { isTauri } from "@/lib/platform";
import { useScope } from "@/lib/scope";
import { typing } from "@/lib/shortcuts";
import { titleCase } from "@/lib/titleCase";
import { cn, formatBytes } from "@/lib/utils";
import { useUiStore } from "@/state/ui";
import { strings } from "@/strings";
import { DomainChoice } from "@/components/edit/ArtFields";
import { Thumb } from "@/components/grid/Thumb";
import { Button } from "@/components/ui/button";
import { Checkbox, Segmented } from "@/components/ui/controls";
import { Count } from "@/components/ui/count";
import { Skeleton, useSkeleton } from "@/components/ui/skeleton";
import { EmptyState } from "./BrowseScreen";

const s = strings.importing;
/** How often to look for a card that was put in or taken out. */
const LOOK_EVERY = 3000;
const TILE = 164;
const GAP = 12;
const CAPTION = 26;
const NONE: CardPhotoInfo[] = [];

/** "E:\" → "E:". */
const drive = (path: string) => path.replace(/[\\/]+$/, "");
const lastPart = (path: string) => drive(path).split(/[\\/]/).pop() ?? path;

export async function chooseFolder(title: string, defaultPath?: string): Promise<string | null> {
  if (!isTauri()) return null;
  const picked = await openFileDialog({ directory: true, multiple: false, title, defaultPath });
  return typeof picked === "string" ? picked : null;
}

/**
 * Photos on a memory card, or in any folder: pick some, say whether they are art or
 * architecture, and move or copy them into the import folder (D-173).
 */
export function ImportScreen() {
  const cards = useQuery({ queryKey: keys.memoryCards, queryFn: api.listCards, refetchInterval: LOOK_EVERY, staleTime: 0 });
  const [folder, setFolder] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const places = (cards.data ?? []).map((c) => c.path);
  // A card that was taken out is not a place any more.
  const place = picked && (picked === folder || places.includes(picked)) ? picked : (places[0] ?? folder);

  const choose = async () => {
    const path = await chooseFolder(s.chooseSource);
    if (path) {
      setFolder(path);
      setPicked(path);
    }
  };
  const chooseButton = (
    <Button size="sm" onClick={() => void choose()} disabled={!isTauri()}>
      {s.chooseFolder}
    </Button>
  );
  if (!place)
    return (
      <div className="flex h-full flex-col">
        <h1 className="display px-6 pt-7 text-3xl font-bold">{titleCase(s.title)}</h1>
        {!cards.isPending && (
          <div className="min-h-0 flex-1">
            <EmptyState title={s.noCard} hint={s.noCardHint} action={chooseButton} />
          </div>
        )}
      </div>
    );
  return (
    <Photos key={place} place={place}>
      <Sources cards={cards.data ?? []} folder={folder} value={place} onChange={setPicked} />
      {chooseButton}
    </Photos>
  );
}

function Sources({ cards, folder, value, onChange }: { cards: CardInfo[]; folder: string | null; value: string; onChange: (path: string) => void }) {
  const options = cards.map((c) => ({ value: c.path, label: s.card(c.label, drive(c.path)) }));
  if (folder && !cards.some((c) => c.path === folder)) options.push({ value: folder, label: lastPart(folder) });
  return <Segmented label={s.source} value={value} onChange={onChange} options={options} />;
}

function Photos({ place, children }: { place: string; children: React.ReactNode }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const listing = useQuery({ queryKey: keys.cardPhotos(place), queryFn: () => api.cardPhotos(place), staleTime: 0 });
  const photos = listing.data?.photos ?? NONE;
  const other = listing.data?.other ?? 0;
  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const [job, setJob] = useState<{ id: string; photos: ReadonlySet<string> } | null>(null);
  const progress = useJobs().data?.find((j) => j.id === job?.id);
  const skeleton = useSkeleton(listing.isPending);

  // Photos that are gone, or on their way, can't be selected any more.
  const free = useMemo(() => photos.filter((p) => !job?.photos.has(p.id)), [photos, job]);
  const chosen = useMemo(() => free.filter((p) => selection.has(p.id)), [free, selection]);

  // Not in the list any more: it ended while another screen was open.
  const over = !!job && (!progress || ["done", "failed", "cancelled"].includes(progress.status));
  useEffect(() => {
    if (!over) return;
    void client.invalidateQueries({ queryKey: ["cardPhotos"] }).then(() => setJob(null));
    if (progress?.status === "failed") toast.error(progress.message);
    else if (progress)
      toast(progress.message, {
        action: {
          label: s.show,
          onClick: () => {
            useUiStore.getState().set({ sort: "added" });
            void navigate({ to: "/browse", search: { q: "", title: undefined } });
          },
        },
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the job ends
  }, [over]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const st = useUiStore.getState();
      if (typing(e) || st.viewer || st.paletteOpen || st.shortcutsOpen || st.add || (e.target as Element | null)?.closest?.('[role="dialog"], [role="menu"]')) return;
      if (e.key === "a" && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        setSelection(new Set(selectable(free).map((p) => p.id)));
      } else if (e.key === "Escape" && !st.indexOpen) setSelection(new Set());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [free]);

  const press = (id: string, range: boolean) => {
    const next = new Set(selection);
    if (range && anchor) for (const x of between(free, anchor, id)) next.add(x);
    else if (!next.delete(id)) next.add(id);
    setSelection(next);
    setAnchor(id);
  };
  const fresh = selectable(free);
  const all = fresh.length > 0 && fresh.every((p) => selection.has(p.id));

  return (
    <div className="flex h-full flex-col">
      <header className="shrink-0 px-6 pt-7">
        <div className="flex items-baseline text-3xl">
          <h1 className="display font-bold">{titleCase(s.title)}</h1>
          {listing.data && <Count value={photos.length} />}
        </div>
        <div className="mt-5 flex min-h-10 flex-wrap items-center gap-x-5 gap-y-2 border-b border-line pb-2">
          {children}
          <div className="flex-1" />
          {other > 0 && photos.length > 0 && <span className="text-xs text-ink-3">{s.other(other)}</span>}
          {chosen.length > 0 && !all && (
            <Button variant="ghost" size="sm" onClick={() => setSelection(new Set())}>
              {s.clear}
            </Button>
          )}
          {free.length > 0 && (
            <Button variant="ghost" size="sm" onClick={() => setSelection(all ? new Set() : new Set(fresh.map((p) => p.id)))}>
              {all ? s.clear : fresh.length < free.length ? s.selectNew : s.selectAll}
            </Button>
          )}
        </div>
      </header>
      <div className="min-h-0 flex-1">
        {listing.isError ? (
          <EmptyState title={errorMessage(listing.error)} action={<Button onClick={() => void listing.refetch()}>{strings.errors.tryAgain}</Button>} />
        ) : listing.isPending ? (
          skeleton && <Waiting />
        ) : photos.length === 0 ? (
          <EmptyState title={s.none} hint={other > 0 ? s.noneOther(other) : undefined} />
        ) : (
          <PhotoGrid photos={photos} selection={selection} away={job?.photos ?? null} onPress={press} onDay={(day) => setSelection(toggleAll(selection, day.photos.filter((p) => !job?.photos.has(p.id))))} />
        )}
      </div>
      {photos.length > 0 && (
        <Bar
          chosen={chosen}
          progress={job ? { done: progress?.done ?? 0, total: progress?.total || job.photos.size } : null}
          onStarted={async (id) => {
            // The job is in the list from here on, so "not in the list" means that it is over.
            await client.refetchQueries({ queryKey: keys.jobs });
            setJob({ id, photos: new Set(chosen.map((p) => p.id)) });
            setSelection(new Set());
            setAnchor(null);
          }}
        />
      )}
    </div>
  );
}

function Waiting() {
  return (
    <div className="flex flex-wrap px-6 pt-14" style={{ gap: GAP }} aria-busy>
      {Array.from({ length: 12 }, (_, i) => (
        <Skeleton key={i} className="rounded-md" style={{ width: TILE, height: TILE }} />
      ))}
    </div>
  );
}

function PhotoGrid({ photos, selection, away, onPress, onDay }: { photos: CardPhotoInfo[]; selection: ReadonlySet<string>; away: ReadonlySet<string> | null; onPress: (id: string, range: boolean) => void; onDay: (day: Day) => void }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth - 48);
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  const columns = Math.max(1, Math.floor((width + GAP) / (TILE + GAP)));
  const days = useMemo(() => byDay(photos), [photos]);
  const rows = useMemo(() => toRows(days, columns), [days, columns]);
  const tile = (width + GAP) / columns - GAP;
  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual manages its own state
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => (rows[i]?.kind === "day" ? 52 : tile + CAPTION + GAP),
    getItemKey: (i) => (rows[i]?.kind === "day" ? rows[i].day.key : (rows[i]?.key ?? i)),
    overscan: 3,
    paddingEnd: 24,
  });
  // The rows change height with the window.
  useLayoutEffect(() => virtual.measure(), [tile, virtual]);

  return (
    <div ref={scrollRef} className="al-scroll h-full px-6">
      <div className="relative" style={{ height: virtual.getTotalSize() }}>
        {width > 0 &&
          virtual.getVirtualItems().map((v) => {
            const row = rows[v.index]!;
            return (
              <div key={v.key} className="absolute inset-x-0" style={{ transform: `translateY(${v.start}px)`, height: v.size }}>
                {row.kind === "day" ? (
                  <DayTitle day={row.day} selection={selection} onChange={() => onDay(row.day)} />
                ) : (
                  <div className="grid" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gap: GAP }}>
                    {row.photos.map((p) => (
                      <Tile key={p.id} photo={p} size={tile} selected={selection.has(p.id) && !away?.has(p.id)} away={away?.has(p.id) ?? false} moving={virtual.isScrolling} onPress={onPress} />
                    ))}
                  </div>
                )}
              </div>
            );
          })}
      </div>
    </div>
  );
}

function DayTitle({ day, selection, onChange }: { day: Day; selection: ReadonlySet<string>; onChange: () => void }) {
  const n = day.photos.filter((p) => selection.has(p.id)).length;
  const all = selectable(day.photos).every((p) => selection.has(p.id));
  return (
    <div className="flex h-full items-end gap-3 pb-3">
      <Checkbox checked={all} indeterminate={n > 0 && !all} onChange={onChange} label={s.day(day.label)} />
      <h2 className="flex min-w-0 items-baseline text-md">
        <span className="truncate font-display leading-tight font-bold text-ink">{day.label}</span>
        <Count value={day.photos.length} />
      </h2>
    </div>
  );
}

function Tile({ photo, size, selected, away, moving, onPress }: { photo: CardPhotoInfo; size: number; selected: boolean; away: boolean; moving: boolean; onPress: (id: string, range: boolean) => void }) {
  // A card is slow, and a request can't be taken back: photos that only pass by are not asked for.
  const [asked, setAsked] = useState(!moving);
  if (!asked && !moving) setAsked(true);
  const note = away ? s.onItsWay : photo.known ? s.inLibrary : null;
  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-label={[photo.name, note].filter(Boolean).join(", ")}
      disabled={away}
      onClick={(e) => onPress(photo.id, e.shiftKey)}
      className="group/tile min-w-0 text-left outline-none"
    >
      <span className={cn("relative block rounded-md bg-surface group-focus-visible/tile:ring-1 group-focus-visible/tile:ring-ink group-focus-visible/tile:ring-offset-1 group-focus-visible/tile:ring-offset-[var(--al-canvas)]", selected && "al-redring outline-offset-2")} style={{ height: size }}>
        <Thumb src={asked ? imageUrls.card(photo.id) : null} alt="" fit="contain" className={cn("h-full rounded-md bg-surface transition-opacity duration-[var(--al-dur-fast)]", note && !selected && "opacity-40")} />
        <span aria-hidden className={cn("absolute top-2 left-2 flex size-4 items-center justify-center rounded-xs border border-line-strong bg-canvas transition-opacity duration-[var(--al-dur-fast)]", selected ? "border-brand bg-brand text-on-brand opacity-100" : "opacity-0 group-hover/tile:opacity-100", away && "hidden")}>
          {selected && (
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.6">
              <path d="M2 5.2l2 2 4-4.4" />
            </svg>
          )}
        </span>
        {note && <span className="absolute bottom-2 left-2 rounded-xs bg-ink px-1.5 py-0.5 text-2xs text-ink-inverse">{note}</span>}
      </span>
      <span className="flex items-baseline gap-2 pt-1.5 text-2xs text-ink-3" style={{ height: CAPTION }}>
        <span className="min-w-0 truncate">{photo.name}</span>
        {photo.beside > 0 && (
          <span className="shrink-0 text-ink-4" title={s.withRaw(photo.beside)}>
            +{photo.beside}
          </span>
        )}
      </span>
    </button>
  );
}

/** What is selected, and where it goes. */
function Bar({ chosen, progress, onStarted }: { chosen: CardPhotoInfo[]; progress: { done: number; total: number } | null; onStarted: (jobId: string) => Promise<void> }) {
  const client = useQueryClient();
  const settings = useSettings().data;
  const folders = useImportFolders().data;
  const scope = useScope();
  const [asked, setDomain] = useState<Domain | null>(null);
  // What is on screen is most likely what is being added.
  const domain = asked ?? scope ?? "architecture";
  const [busy, setBusy] = useState(false);
  const move = settings?.importMoves ?? true;
  const save = (patch: Parameters<typeof saveSettings>[1]) => void saveSettings(client, patch).catch((e) => toast.error(errorMessage(e)));
  const change = async () => {
    const path = await chooseFolder(s.changeTo[domain], folders?.[domain]);
    if (path) save(domain === "art" ? { artFolder: path } : { architectureFolder: path });
  };
  const start = async () => {
    setBusy(true);
    try {
      await onStarted(
        await api.importPhotos(
          chosen.map((p) => p.id),
          domain,
          move,
        ),
      );
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const size = chosen.reduce((a, p) => a + p.size, 0);
  const bar = useRef<HTMLElement>(null);
  // Toasts come up above the bar, which is two lines high in a narrow window.
  useLayoutEffect(() => {
    const el = bar.current;
    if (!el) return;
    const root = document.documentElement.style;
    const seen = new ResizeObserver(() => root.setProperty("--al-bar-height", `${el.offsetHeight}px`));
    seen.observe(el);
    return () => {
      seen.disconnect();
      root.removeProperty("--al-bar-height");
    };
  }, []);
  return (
    <footer ref={bar} className="flex shrink-0 flex-wrap items-center gap-x-7 gap-y-2 border-t border-line bg-canvas px-6 py-3">
      <DomainChoice value={domain} onChange={setDomain} />
      <div className="flex min-w-[220px] flex-1 items-center gap-2 text-sm">
        <span className="shrink-0 text-ink-3">{s.to}</span>
        {/* The end of a path says most, so it is the start that is cut. */}
        <span className="min-w-0 truncate text-ink [direction:rtl]" title={folders?.[domain]}>
          <bdi dir="ltr">{folders?.[domain]}</bdi>
        </span>
        <Button variant="ghost" size="sm" className="shrink-0" onClick={() => void change()} disabled={!isTauri()}>
          {s.change}
        </Button>
      </div>
      <div className="flex items-center gap-3">
        <span className="hidden text-xs text-ink-3 min-[1240px]:inline">{move ? s.moveHint : s.copyHint}</span>
        <Segmented<"move" | "copy">
          label={s.how}
          value={move ? "move" : "copy"}
          onChange={(v) => save({ importMoves: v === "move" })}
          options={[
            { value: "move", label: s.move },
            { value: "copy", label: s.copy },
          ]}
        />
      </div>
      <div className="flex items-center gap-4">
        <span className="tabular text-sm text-ink-3" role="status">
          {progress ? s.running(progress.done, progress.total) : chosen.length ? formatBytes(size) : s.nothing}
        </span>
        <Button variant="primary" disabled={chosen.length === 0 || busy || !folders} onClick={() => void start()}>
          {s.go(chosen.length, move)}
        </Button>
      </div>
    </footer>
  );
}
