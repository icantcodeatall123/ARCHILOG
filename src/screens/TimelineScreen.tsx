// The timeline (D-139): works on a line of decades, each by its first image, to see a movement or
// one architect's career at a glance. A search narrows it (`/timeline?q=architect:"Peter Zumthor"`).
import { useNavigate } from "@tanstack/react-router";
import { useMemo } from "react";
import type { CardView, ProjectInfo } from "@/ipc/types";
import { useProjects, useSearch } from "@/ipc/queries";
import { imageUrls } from "@/ipc/images";
import { useCards } from "@/components/grid/useCards";
import { workQuery } from "@/components/Links";
import { titleOf } from "@/lib/queryText";
import { titleCase } from "@/lib/titleCase";
import { cn } from "@/lib/utils";
import { usePlaceText } from "@/lib/useCityLabel";
import { strings } from "@/strings";
import { Count } from "@/components/ui/count";
import { Medal } from "@/components/ui/medal";
import { EmptyState } from "./BrowseScreen";

const s = strings.timeline;

type Entry = { work: ProjectInfo; year: number | null; card: CardView | undefined };

export function TimelineScreen({ query }: { query: string }) {
  const projects = useProjects();
  const navigate = useNavigate();
  const place = usePlaceText();
  const q = query.trim();
  // One search for the works and their first images, in year order.
  const search = useSearch({ query: q ? `${q} has:building` : "has:building", mode: "fullImages", group: "building", sort: "buildingYear", reverse: false, seed: 0, padding: 0 });
  const groups = useMemo(() => search.data?.groups ?? [], [search.data]);
  const firstIds = useMemo(() => groups.map((g) => search.data!.ids[g.start]!), [groups, search.data]);
  const cards = useCards("a".repeat(firstIds.length), firstIds);

  const columns = useMemo(() => {
    const byName = new Map((projects.data ?? []).map((p) => [p.name, p]));
    const byId = new Map(cards.map((c) => [c.id, c]));
    const entries: Entry[] = [];
    groups.forEach((g, i) => {
      const work = byName.get(g.label);
      if (work) entries.push({ work, year: work.yearEnd ?? work.yearStart, card: byId.get(firstIds[i]!) });
    });
    const dated = entries.filter((e) => e.year != null);
    const undated = entries.filter((e) => e.year == null);
    const decades = dated.map((e) => Math.floor(e.year! / 10) * 10);
    const out: { key: string; label: string; entries: Entry[] }[] = [];
    if (dated.length) {
      for (let d = Math.min(...decades); d <= Math.max(...decades); d += 10) {
        out.push({ key: String(d), label: `${d}s`, entries: dated.filter((e) => Math.floor(e.year! / 10) * 10 === d).sort((a, b) => a.year! - b.year! || a.work.name.localeCompare(b.work.name)) });
      }
    }
    if (undated.length) out.push({ key: "undated", label: s.undated, entries: undated });
    return out;
  }, [groups, firstIds, cards, projects.data]);

  const total = columns.reduce((n, c) => n + c.entries.length, 0);
  const title = q ? titleOf(q, { or: strings.grid.or, not: strings.grid.not }) : s.title;

  return (
    <div className="flex h-full flex-col">
      <header className="shrink-0 px-6 pt-7 pb-4">
        <div className="flex items-baseline text-3xl">
          <h1 className="display line-clamp-2 font-bold">{q ? title : titleCase(title)}</h1>
          {search.data && <Count value={total} />}
        </div>
        <p className="mt-2 text-md text-ink-2">{q ? s.introFor : s.intro}</p>
      </header>
      {search.data && total === 0 ? (
        <EmptyState title={s.empty} hint={s.emptyHint} />
      ) : (
        <div className="al-scroll min-h-0 flex-1 overflow-x-auto px-6 pb-10" aria-label={s.title}>
          {/* One line of time: every decade stands on it with a tick, the empty ones narrow and
              quiet so a gap reads as a gap (D-143). */}
          <ol className="flex min-h-full items-stretch">
            {columns.map((c) => (
              <li key={c.key} className={cn("shrink-0", c.entries.length ? "w-56" : "w-16")}>
                <div className="sticky top-0 z-10 flex h-10 items-end border-b border-line-strong bg-canvas pb-2 before:absolute before:bottom-0 before:left-0 before:h-2 before:w-px before:bg-line-strong">
                  <span className={cn("tabular display pl-2.5 font-bold", c.entries.length ? "text-md text-ink" : "text-xs text-ink-4")}>{c.label}</span>
                </div>
                <ul className="space-y-6 pt-5 pr-6 pl-2.5">
                  {c.entries.map((e) => (
                    <li key={e.work.id}>
                      <button type="button" onClick={() => void navigate({ to: "/browse", search: { q: workQuery(e.work.name), title: e.work.name } })} className="al-tile group block w-full text-left">
                        <span className="al-tile-frame relative block aspect-[4/3] overflow-hidden rounded-md bg-skeleton">
                          {e.card && e.card.width > 0 && <img src={imageUrls.thumb(e.card.assetId, e.card.contentHash)} alt="" loading="lazy" className="h-full w-full object-cover" />}
                          {e.work.prominent && (
                            <span className="absolute top-1.5 right-1.5">
                              <Medal />
                            </span>
                          )}
                        </span>
                        <span className="mt-2 block font-display text-sm font-bold text-ink group-hover:text-brand">{e.work.name}</span>
                        <span className="block text-2xs text-ink-3">{[e.year, place(e.work.city, e.work.region, e.work.country)].filter(Boolean).join(" / ")}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
