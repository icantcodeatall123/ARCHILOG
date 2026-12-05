// The details atlas (D-138): every snip, grouped by the element it shows, each tile the same size,
// so one architect's door sits next to another's. A group of elements narrows it.
import { useMemo, useState } from "react";
import { useIndexCounts, useSearch } from "@/ipc/queries";
import { quoteValue } from "@/lib/queryText";
import { titleCase } from "@/lib/titleCase";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/state/ui";
import { strings } from "@/strings";
import { Count } from "@/components/ui/count";
import { Grid } from "@/components/grid/Grid";
import { EmptyState } from "./BrowseScreen";

const s = strings.atlas;

export function AtlasScreen() {
  const counts = useIndexCounts();
  const set = useUiStore((st) => st.set);
  const padding = useUiStore((st) => st.snipContext);
  // The element groups (Structure, Roof, …) that have images.
  const groups = useMemo(() => (counts.data?.find((f) => f.key === "elements")?.values ?? []).filter((v) => !v.parentId && v.count > 0), [counts.data]);
  const [group, setGroup] = useState<string | null>(null);
  // Every group when none is picked: a tag query is what makes a search return snips.
  const query = group ? `element:${quoteValue(group)}` : groups.length ? `element:${groups.map((g) => quoteValue(g.label)).join(",")}` : "";
  const search = useSearch({ query, mode: "snipsOnly", group: "element", sort: "added", reverse: false, seed: 0, padding }, !!query);
  const result = search.data;
  const snips = result?.snipCount ?? 0;

  return (
    <div className="flex h-full flex-col">
      <header className="shrink-0 px-6 pt-7 pb-4">
        <div className="flex items-start gap-1">
          <h1 className="display text-3xl font-bold">{titleCase(s.title)}</h1>
          {result && <Count size="lg" value={snips} />}
        </div>
        <p className="mt-2 max-w-2xl text-md text-ink-2">{s.intro}</p>
        {groups.length > 0 && (
          <nav aria-label={s.groups} className="mt-4 flex flex-wrap gap-x-5 gap-y-1 border-b border-line pb-3">
            {[{ label: s.all, value: null as string | null }, ...groups.map((g) => ({ label: g.label, value: g.label }))].map((g) => (
              <button
                key={g.label}
                type="button"
                aria-pressed={group === g.value}
                onClick={() => setGroup(g.value)}
                className={cn("relative h-7 text-sm transition-colors duration-[var(--al-dur-fast)] hover:text-ink", group === g.value ? "text-ink after:absolute after:inset-x-0 after:-bottom-3 after:h-(--al-accent-line) after:bg-brand" : "text-ink-2")}
              >
                {g.label}
              </button>
            ))}
          </nav>
        )}
      </header>
      <div className="relative min-h-0 flex-1">
        {!counts.isPending && (!query || (result && snips === 0)) ? (
          <EmptyState title={s.empty} hint={s.emptyHint} />
        ) : result ? (
          <Grid
            result={result}
            padding={padding}
            view="uniform"
            label={s.title}
            onOpen={(i) => set({ viewer: { assetId: result.assetIds[i]!, regionId: result.kinds[i] === "r" ? result.ids[i]! : null, from: "snip" } })}
          />
        ) : null}
      </div>
    </div>
  );
}
