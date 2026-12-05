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
import { usePlaceText } from "@/lib/useCityLabel";
import { strings } from "@/strings";
import { Count } from "@/components/ui/count";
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
        <div className="flex items-start gap-1">
          <h1 className="display line-clamp-2 text-3xl font-bold">{q ? title : titleCase(title)}</h1>
          {search.data && <Count size="lg" value={total} />}
        </div>
        <p className="mt-2 text-md text-ink-2">{q ? s.introFor : s.intro}</p>
      </header>
      {search.data && total === 0 ? (
        <EmptyState title={s.empty} hint={s.emptyHint} />
      ) : (
        <div className="al-scroll min-h-0 flex-1 overflow-x-auto px-6 pb-10" aria-label={s.title}>
          <ol className="flex min-h-full items-stretch">
            {columns.map((c) => (
              <li key={c.key} className={c.entries.length ? "w-56 shrink-0 border-l border-line px-4" : "w-14 shrink-0 border-l border-line px-2"}>
                <div className="sticky top-0 z-10 bg-canvas pt-2 pb-3">
                  <span className="tabular display text-md font-bold text-ink">{c.label}</span>
                </div>
                <ul className="space-y-5">
                  {c.entries.map((e) => (
                    <li key={e.work.id}>
                      <button type="button" onClick={() => void navigate({ to: "/browse", search: { q: workQuery(e.work.name), title: e.work.name } })} className="al-tile group block w-full text-left">
                        <span className="al-tile-frame block aspect-[4/3] overflow-hidden rounded-md bg-skeleton">
                          {e.card && e.card.width > 0 && <img src={imageUrls.thumb(e.card.assetId, e.card.contentHash)} alt="" loading="lazy" className="h-full w-full object-cover" />}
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
