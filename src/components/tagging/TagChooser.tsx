import { useMemo, useState } from "react";
import { useFacets, useTags } from "@/ipc/queries";
import type { TagInfo } from "@/ipc/types";
import { scoreAll } from "@/lib/fuzzy";
import { cn } from "@/lib/utils";
import { strings } from "@/strings";
import { Input } from "@/components/ui/controls";

/**
 * Find a tag and choose it, without applying it to anything (a quick tag, D-152). Type to narrow;
 * Enter or a click chooses. Tags in \`exclude\` are not offered.
 */
export function TagChooser({ onChoose, exclude = [] }: { onChoose: (tag: TagInfo) => void; exclude?: string[] }) {
  const tags = useTags();
  const facets = useFacets();
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const s = strings.quick;
  const facetName = useMemo(() => new Map((facets.data ?? []).map((f) => [f.id, f.name])), [facets.data]);
  const rows = useMemo(() => {
    const out = new Set(exclude);
    const all = (tags.data ?? []).filter((t) => !t.hidden && !out.has(t.id));
    if (!q.trim()) return all.sort((a, b) => a.name.localeCompare(b.name)).slice(0, 12);
    return all
      .map((t) => ({ t, sc: scoreAll(q, t.name, t.aliases) }))
      .filter((x) => x.sc > 0)
      .sort((a, b) => b.sc - a.sc || a.t.name.localeCompare(b.t.name))
      .slice(0, 12)
      .map((x) => x.t);
  }, [tags.data, q, exclude]);
  return (
    <div className="w-72 p-2">
      <Input
        autoFocus
        value={q}
        placeholder={s.search}
        aria-label={s.search}
        onChange={(e) => {
          setQ(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((i) => Math.min(rows.length - 1, i + 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((i) => Math.max(0, i - 1));
          } else if (e.key === "Enter" && rows[active]) {
            e.preventDefault();
            onChoose(rows[active]!);
          }
        }}
      />
      <ul role="listbox" aria-label={s.search} className="al-scroll mt-1.5 max-h-72">
        {rows.length === 0 && <li className="px-2.5 py-2 text-sm text-ink-3">{s.noMatch}</li>}
        {rows.map((t, i) => (
          <li key={t.id} role="option" aria-selected={i === active}>
            <button
              type="button"
              onPointerEnter={() => setActive(i)}
              onClick={() => onChoose(t)}
              className={cn("flex w-full items-baseline justify-between gap-3 rounded-sm px-2.5 py-1.5 text-left text-sm", i === active ? "bg-hover text-ink" : "text-ink-2")}
            >
              <span className="min-w-0 truncate">{t.name}</span>
              <span className="shrink-0 text-2xs text-ink-3">{facetName.get(t.facetId)}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
