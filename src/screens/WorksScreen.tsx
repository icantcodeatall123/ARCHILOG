import { useQuery } from "@tanstack/react-query";
import { titleCase } from "@/lib/titleCase";
import { usePlaceText } from "@/lib/useCityLabel";
import { Count } from "@/components/ui/count";
import { PersonLink, PlaceLink } from "@/components/Links";
import { useNavigate } from "@tanstack/react-router";
import { useMemo } from "react";
import { api } from "@/ipc";
import { imageUrls } from "@/ipc/images";
import { keys } from "@/ipc/keys";
import { useProjects, useSearch } from "@/ipc/queries";
import { authors, foldKind, kindPlural } from "@/lib/works";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/state/ui";
import { strings } from "@/strings";
import { Thumb } from "@/components/grid/Thumb";
import { EmptyState } from "./BrowseScreen";

const s = strings.works;

/**
 * The works of one kind (every building, every sculpture), with a cover for each. It is where a
 * kind in the facet list leads, and a cover opens its work. With a search behind it (`within`),
 * only the works that have images in that search are shown.
 */
export function WorksScreen({ kind, within }: { kind: string; within: string }) {
  const navigate = useNavigate();
  const placeText = usePlaceText();
  const sort = useUiStore((st) => st.sort);
  const reverse = useUiStore((st) => st.reverse);
  const seed = useUiStore((st) => st.randomSeed);
  const projects = useProjects();
  // One search grouped by work: a group is a work, and its first image is the cover.
  const req = useMemo(
    () => ({ query: [`kind:"${kind}"`, within].filter(Boolean).join(" "), mode: "fullImages" as const, sort, reverse, group: "building" as const, seed, padding: 0 }),
    [kind, within, sort, reverse, seed],
  );
  const search = useSearch(req);
  const works = useMemo(() => {
    const d = search.data;
    return d ? d.groups.filter((g) => g.label).map((g) => ({ name: g.label, count: g.count, cover: d.ids[g.start]! })) : [];
  }, [search.data]);
  const coverIds = useMemo(() => works.map((w) => w.cover), [works]);
  const coverKinds = "a".repeat(coverIds.length);
  const covers = useQuery({ queryKey: keys.cards(coverKinds, coverIds), queryFn: () => api.cards(coverKinds, coverIds), enabled: coverIds.length > 0, staleTime: Infinity });
  const cardOf = useMemo(() => new Map((covers.data ?? []).map((c) => [c.id, c])), [covers.data]);
  // The other kinds that have images, to move between them.
  const kinds = useMemo(() => {
    const seen = new Set<string>();
    for (const p of projects.data ?? []) if (p.assetCount > 0) seen.add(foldKind(p.kind));
    seen.add(foldKind(kind));
    return [...seen].sort((a, b) => kindPlural(a).localeCompare(kindPlural(b)));
  }, [projects.data, kind]);
  const go = (k: string) => void navigate({ to: "/works/$kind", params: { kind: k }, search: { q: within || undefined } });
  const open = (name: string) => {
    const p = (projects.data ?? []).find((x) => x.name === name && foldKind(x.kind) === foldKind(kind)) ?? (projects.data ?? []).find((x) => x.name === name);
    if (p) void navigate({ to: "/building/$id", params: { id: p.id } });
    else void navigate({ to: "/browse", search: { q: `building:"${name}"`, title: name } });
  };

  return (
    <div className="al-scroll h-full">
      <header className="flex flex-wrap items-end justify-between gap-x-10 gap-y-4 px-6 pt-7 pb-6">
        <div className="min-w-0">
          <div className="flex items-start gap-1">
            <h1 className="display min-w-0 text-3xl font-bold" style={{ letterSpacing: "var(--al-tracking-display)" }}>
              {titleCase(kindPlural(kind))}
            </h1>
            {search.data && <Count size="lg" value={works.length} />}
          </div>
          {within && <p className="mt-2 text-xs text-ink-2">{s.within(within)}</p>}
        </div>
        {kinds.length > 1 && (
          <nav aria-label={s.kindsLabel} className="flex flex-wrap gap-x-5 gap-y-1">
            {kinds.map((k) => (
              <button
                key={k}
                type="button"
                aria-current={k === foldKind(kind) ? "page" : undefined}
                onClick={() => go(k)}
                className={cn("relative h-8 text-sm transition-colors duration-[var(--al-dur-fast)] hover:text-ink", k === foldKind(kind) ? "text-ink after:absolute after:right-0 after:bottom-0 after:left-0 after:h-0.5 after:bg-brand" : "text-ink-2")}
              >
                {kindPlural(k)}
              </button>
            ))}
          </nav>
        )}
      </header>
      {search.data && works.length === 0 ? (
        <div className="h-[60vh]">
          <EmptyState title={s.none} />
        </div>
      ) : (
        <ul aria-label={kindPlural(kind)} className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-x-6 gap-y-8 px-6 pb-12">
          {works.map((w) => {
            const card = cardOf.get(w.cover);
            const p = (projects.data ?? []).find((x) => x.name === w.name);
            const by = p
              ? authors(p.credits)
                  .map((c) => c.name)
                  .join(", ")
              : "";
            const place = p ? placeText(p.city, p.region, p.country) : "";
            return (
              <li key={w.name}>
                <button type="button" className="group al-tile block w-full text-left" onClick={() => open(w.name)}>
                  <div className="al-tile-frame aspect-[4/3] w-full overflow-hidden rounded-lg bg-skeleton">{card && card.width > 0 && <Thumb src={imageUrls.thumb(card.assetId, card.contentHash, 512)} alt="" className="h-full w-full" />}</div>
                  <div className="mt-2 flex items-baseline">
                    <span className="min-w-0 truncate font-display text-md font-bold text-ink group-hover:text-brand" title={w.name}>
                      {w.name}
                    </span>
                    <Count level value={w.count} label={strings.grid.count(w.count, 0)} />
                  </div>
                </button>
                {p && authors(p.credits).length > 0 && (
                  <div className="mt-0.5 truncate text-sm text-ink-3">
                    {authors(p.credits).map((c, i) => (
                      <span key={c.personId}>
                        {i > 0 && ", "}
                        <PersonLink id={c.personId} name={c.name} />
                      </span>
                    ))}
                  </div>
                )}
                {p && place && (
                  <div className={cn("truncate text-sm text-ink-3", !by && "mt-0.5")}>
                    <PlaceLink city={p.city} region={p.region} country={p.country} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
