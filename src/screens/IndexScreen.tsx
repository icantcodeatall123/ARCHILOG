// The full Index (D-135): every facet on one page, grouped by the question it answers, values side
// by side in columns. The Index menu is the quick way in; this is for browsing.
import { useNavigate } from "@tanstack/react-router";
import { useMemo } from "react";
import type { FacetCounts, FacetValueCount } from "@/ipc/types";
import { useIndexCounts } from "@/ipc/queries";
import { Swatch } from "@/components/ui/swatch";
import { GROUPED_FACETS, HIDDEN_FACETS, LINK_NEEDS, ORDERED_FACETS, SWATCH_FACETS, TREE_FACETS, blocksOf, byLetter, indexGroups, treeRows, type TreeRow } from "@/lib/indexShape";
import { titleCase } from "@/lib/titleCase";
import { useCityLabel } from "@/lib/useCityLabel";
import { cn } from "@/lib/utils";
import { useRecent } from "@/state/recent";
import { strings } from "@/strings";
import { Count } from "@/components/ui/count";
import { DecadeStrip } from "@/components/shell/IndexMenu";

const s = strings.index;
/** About this many values to a column before a facet takes another. */
const PER_COLUMN = 36;

export default function IndexScreen() {
  const counts = useIndexCounts();
  const navigate = useNavigate();
  const recent = useRecent();
  const cityLabel = useCityLabel();
  const byKey = useMemo(() => new Map((counts.data ?? []).map((f) => [f.key, f])), [counts.data]);
  const groups = useMemo(() => {
    const out = indexGroups()
      .map((g) => ({ ...g, links: g.links?.filter((l) => !LINK_NEEDS[l.key] || byKey.has(LINK_NEEDS[l.key]!)), facets: g.facets.map((k) => byKey.get(k)).filter((f): f is FacetCounts => !!f && f.values.some((v) => v.count > 0)) }))
      .filter((g) => g.facets.length > 0 || g.links?.length);
    const more = (counts.data ?? []).filter((f) => !GROUPED_FACETS.has(f.key) && !HIDDEN_FACETS.has(f.key) && f.values.some((v) => v.count > 0));
    if (more.length) out.push({ key: "more", label: s.groups.more, links: undefined, facets: more });
    return out;
  }, [byKey, counts.data]);

  const open = (facet: string, v: FacetValueCount) => {
    recent.useIndexValue({ facet, id: v.id, label: v.label, clause: v.clause });
    if (facet === "collections") void navigate({ to: "/collection/$id", params: { id: v.id } });
    else void navigate({ to: "/browse", search: { q: v.clause, title: v.label } });
  };

  return (
    <div className="al-scroll h-full">
      <header className="mx-6 border-b border-line pt-7 pb-5">
        <h1 className="display text-3xl font-bold">{titleCase(s.pageTitle)}</h1>
        <nav aria-label={s.pageTitle} className="mt-4 flex flex-wrap gap-x-5 gap-y-1">
          {groups.map((g) => (
            <a key={g.key} href={`#index-${g.key}`} onClick={(e) => {
              e.preventDefault();
              document.getElementById(`index-${g.key}`)?.scrollIntoView({ block: "start" });
            }} className="text-sm text-ink-2 hover:text-brand">
              {g.label}
            </a>
          ))}
        </nav>
      </header>
      <div className="space-y-14 px-6 pt-8 pb-16">
        {groups.map((g) => (
          <section key={g.key} id={`index-${g.key}`} aria-label={g.label} className="scroll-mt-4">
            <div className="flex items-baseline justify-between gap-6 border-b border-line pb-2">
              <h2 className="display text-xl font-bold">{titleCase(g.label)}</h2>
              {g.links && g.links.length > 0 && (
                <ul className="flex flex-wrap justify-end gap-x-5">
                  {g.links.map((l) => (
                    <li key={l.key}>
                      <button type="button" onClick={() => (l.query ? void navigate({ to: l.to, search: { q: l.query, title: l.label } }) : void navigate({ to: l.to }))} className="rounded-xs text-sm text-ink-2 hover:text-brand">
                        {l.label}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="mt-6 grid grid-flow-row-dense grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-x-10 gap-y-10">
              {g.facets.map((f) => {
                if (f.key === "decade") {
                  return (
                    <div key={f.key} className="col-span-full">
                      <FacetHead facet={f} />
                      <div className="mt-3">
                        <DecadeStrip facet={f} onOpen={(v) => open(f.key, v)} />
                      </div>
                    </div>
                  );
                }
                const live = f.values.filter((v) => v.count > 0);
                const rows: TreeRow[] = TREE_FACETS.has(f.key) ? treeRows(f.values, (v) => v.count > 0) : (ORDERED_FACETS.has(f.key) ? live : byLetter(live)).map((v) => ({ ...v, depth: 1 }));
                const tree = TREE_FACETS.has(f.key);
                const cols = Math.min(4, Math.max(1, Math.ceil(rows.length / PER_COLUMN)));
                return (
                  <div key={f.key} style={{ gridColumn: `span ${cols}` }} className="min-w-0">
                    <FacetHead facet={f} />
                    <ul className="mt-3" style={{ columnCount: cols, columnGap: 40 }} aria-label={f.name}>
                      {blocksOf(rows, tree).map((block) => {
                        const items = block.map((v) => {
                          const top = tree && v.depth === 0;
                          return (
                            <li key={v.id} className={cn("break-inside-avoid", top && "break-after-avoid")}>
                              <button
                                type="button"
                                onClick={() => open(f.key, v)}
                                className={cn("flex w-full items-baseline text-left transition-colors duration-[var(--al-dur-fast)] hover:text-brand", top ? "text-xs font-medium text-ink-2" : "text-base text-ink")}
                                style={{ lineHeight: "var(--al-leading-index)", paddingLeft: v.depth > 1 ? (v.depth - 1) * 14 : undefined }}
                              >
                                {SWATCH_FACETS.has(f.key) && <Swatch word={v.id} className="mr-2.5 self-center" />}
                                <span className="min-w-0">{top ? titleCase(v.label) : f.key === "cities" ? cityLabel(v.label) : v.label}</span>
                                <Count value={v.count} />
                              </button>
                            </li>
                          );
                        });
                        // A group stays whole in its column; the last one closes without a gap.
                        return tree ? (
                          <li key={`block-${block[0]!.id}`} className="break-inside-avoid pb-3 last:pb-0">
                            <ul>{items}</ul>
                          </li>
                        ) : (
                          items
                        );
                      })}
                    </ul>
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

function FacetHead({ facet }: { facet: FacetCounts }) {
  return (
    <h3 className="font-display text-md font-bold text-ink">{titleCase(facet.name)}</h3>
  );
}
