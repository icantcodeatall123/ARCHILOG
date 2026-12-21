import { useMemo, useState } from "react";
import { useExecute, useFacets, useSettings, useTags } from "@/ipc/queries";
import type { TagInfo } from "@/ipc/types";
import { scoreAll } from "@/lib/fuzzy";
import { cn } from "@/lib/utils";
import { useRecent } from "@/state/recent";
import { strings } from "@/strings";
import { Checkbox, Input, Select } from "@/components/ui/controls";

export type TagTarget = { kind: "asset"; id: string } | { kind: "region"; id: string } | { kind: "project"; id: string };

type Row = { tag: TagInfo; path: string; state: "all" | "some" | "none" };

/**
 * Type-ahead tag picker. Shows the selection's tri-state per tag. Enter adds the top match or
 * creates the typed tag (asking for the facet and parent in the same panel when unclear).
 */
export function TagPicker({
  targets,
  counts,
  appliesTo,
  onDone,
  initialFacet,
  preselect,
  onPicked,
  only,
  onApply,
  placeholder,
}: {
  targets: TagTarget[];
  /** tag id → how many of the targets carry it (direct). */
  counts: Map<string, number>;
  appliesTo: "asset" | "region" | "project";
  onDone?: () => void;
  initialFacet?: string;
  /** Shown first and active when nothing is typed (Enter applies it). */
  preselect?: string | null;
  /** Called after a tag is added (the box flow closes the popover). */
  onPicked?: () => void;
  /** Offer this facet alone, and list its tags before anything is typed. */
  only?: string;
  /** Takes the picked or created tag instead of it being put on the targets here. */
  onApply?: (tagId: string) => void;
  placeholder?: string;
}) {
  const tags = useTags();
  const facets = useFacets();
  const settings = useSettings();
  const execute = useExecute();
  const recent = useRecent();
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const [creating, setCreating] = useState<{ name: string; facetId: string; parentId: string | null } | null>(null);
  const s = strings.tagging;

  const byId = useMemo(() => new Map((tags.data ?? []).map((t) => [t.id, t])), [tags.data]);
  const allowedFacets = useMemo(
    () => new Set((facets.data ?? []).filter((f) => !only || f.key === only).filter((f) => f.appliesTo === "any" || f.appliesTo === appliesTo || (appliesTo === "asset" && f.appliesTo === "region")).map((f) => f.id)),
    [facets.data, appliesTo, only],
  );
  const pathOf = (t: TagInfo) => {
    const parts = [t.name];
    let p = t.parentId ? byId.get(t.parentId) : undefined;
    while (p) {
      parts.unshift(p.name);
      p = p.parentId ? byId.get(p.parentId) : undefined;
    }
    const f = facets.data?.find((x) => x.id === t.facetId);
    return [f?.name, ...parts.slice(0, -1)].filter(Boolean).join(" › ");
  };
  const stateOf = (id: string): Row["state"] => {
    const n = counts.get(id) ?? 0;
    return n === 0 ? "none" : n >= targets.length ? "all" : "some";
  };

  const rows: Row[] = useMemo(() => {
    const all = (tags.data ?? []).filter((t) => !t.hidden && allowedFacets.has(t.facetId) && (!initialFacet || t.facetKey === initialFacet || q));
    if (!q.trim()) {
      const ids = [...new Set([...(preselect ? [preselect] : []), ...(settings.data?.pinnedTags ?? []), ...recent.tags, ...[...counts.keys()], ...(only ? all.map((t) => t.id) : [])])];
      return ids
        .map((id) => byId.get(id))
        .filter((t): t is TagInfo => !!t && allowedFacets.has(t.facetId))
        .slice(0, only ? undefined : 30)
        .map((tag) => ({ tag, path: pathOf(tag), state: stateOf(tag.id) }));
    }
    return all
      .map((tag) => ({ tag, sc: scoreAll(q, tag.name, tag.aliases) }))
      .filter((x) => x.sc > 0)
      .sort((a, b) => b.sc - a.sc || a.tag.name.localeCompare(b.tag.name))
      .slice(0, 40)
      .map(({ tag }) => ({ tag, path: pathOf(tag), state: stateOf(tag.id) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, tags.data, allowedFacets, counts, recent.tags, settings.data, initialFacet, preselect, only]);

  const exact = rows.some((r) => r.tag.name.toLowerCase() === q.trim().toLowerCase());
  const canCreate = q.trim().length > 0 && !exact;
  const total = rows.length + (canCreate ? 1 : 0);

  const toggle = (row: Row) => {
    const add = !!onApply || row.state !== "all";
    if (onApply) onApply(row.tag.id);
    else execute.mutate({ type: add ? "addTags" : "removeTags", targets, tagIds: [row.tag.id] });
    if (add) {
      recent.useTag(row.tag.id);
      if (row.tag.facetKey === "elements") recent.useElement(row.tag.id);
      onPicked?.();
    }
  };

  const startCreate = () => {
    const name = q.trim();
    // Guess the facet from the best partial match, else Ideas for free words.
    const guess = rows[0]?.tag;
    const fallback = facets.data?.find((f) => allowedFacets.has(f.id) && f.key === (only ?? initialFacet ?? "ideas")) ?? facets.data?.find((f) => allowedFacets.has(f.id));
    setCreating({ name, facetId: guess?.facetId ?? fallback?.id ?? "", parentId: guess?.parentId ?? null });
  };

  const create = () => {
    if (!creating) return;
    execute.mutate(
      { type: "createTag", facetId: creating.facetId, parentId: creating.parentId, name: creating.name },
      {
        onSuccess: (r) => {
          const id = r.created[0];
          if (id) {
            if (onApply) onApply(id);
            else execute.mutate({ type: "addTags", targets, tagIds: [id] });
            recent.useTag(id);
            if (facets.data?.find((f) => f.id === creating.facetId)?.key === "elements") recent.useElement(id);
            onPicked?.();
          }
          setCreating(null);
          setQ("");
        },
      },
    );
  };

  if (creating) {
    const facetTags = (tags.data ?? []).filter((t) => t.facetId === creating.facetId && !t.parentId);
    const hier = facets.data?.find((f) => f.id === creating.facetId)?.hierarchical;
    return (
      <div className="p-5">
        <p className="text-base">{s.createAsk(creating.name)}</p>
        <label className="mt-4 block text-2xs text-ink-3">{s.facet}</label>
        <Select
          wrapperClassName="mt-1.5 w-full"
          aria-label={s.facet}
          value={creating.facetId}
          onChange={(e) => setCreating({ ...creating, facetId: e.target.value, parentId: null })}
        >
          {(facets.data ?? []).filter((f) => allowedFacets.has(f.id)).map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </Select>
        {hier && (
          <>
            <label className="mt-4 block text-2xs text-ink-3">{s.parent}</label>
            <Select wrapperClassName="mt-1.5 w-full" aria-label={s.parent} value={creating.parentId ?? ""} onChange={(e) => setCreating({ ...creating, parentId: e.target.value || null })}>
              <option value="">{s.noParent}</option>
              {facetTags.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </Select>
          </>
        )}
        <div className="mt-6 flex justify-end gap-4">
          <button type="button" className="text-xs text-ink-2 hover:text-ink" onClick={() => setCreating(null)}>
            {s.cancel}
          </button>
          <button type="button" autoFocus className="text-xs font-medium text-brand hover:text-brand-hover" onClick={create}>
            {s.create}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-col">
      <div className="px-4 pt-3 pb-2">
        <Input
          autoFocus
          value={q}
          placeholder={placeholder ?? s.placeholder}
          aria-label={placeholder ?? s.placeholder}
          role="combobox"
          aria-expanded
          aria-controls="tag-results"
          onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((a) => Math.min(total - 1, a + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(0, a - 1));
            } else if (e.key === "Enter") {
              e.preventDefault();
              if (active < rows.length && rows[active]) {
                toggle(rows[active]!);
                setQ("");
              } else if (canCreate) startCreate();
            } else if (e.key === "Escape") {
              if (q) {
                e.stopPropagation();
                setQ("");
              } else onDone?.();
            }
          }}
        />
      </div>
      <ul id="tag-results" role="listbox" aria-multiselectable className="al-scroll max-h-[380px] px-inset-list pb-inset-list">
        {!q && rows.length === 0 && <li className="px-3 py-4 text-sm text-ink-3">{s.empty}</li>}
        {rows.map((r, i) => (
          <li
            key={r.tag.id}
            role="option"
            aria-selected={r.state === "all"}
            className={cn("flex cursor-default items-start gap-3 rounded-sm px-2.5 py-1.5", i === active && "bg-hover")}
            onPointerEnter={() => setActive(i)}
            onClick={() => toggle(r)}
          >
            <span className="flex h-[1lh] shrink-0 items-center text-base">
              <Checkbox checked={r.state === "all"} indeterminate={r.state === "some"} onChange={() => toggle(r)} label={r.tag.name} />
            </span>
            {/* Where it sits goes under the name, so neither is cut short in the narrow side panel. */}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-base">{r.tag.name}</span>
              {r.path && <span className="block truncate text-2xs text-ink-3">{r.path}</span>}
            </span>
          </li>
        ))}
        {canCreate && (
          <li
            role="option"
            aria-selected={false}
            className={cn("flex h-9 cursor-default items-center gap-3 rounded-sm px-2.5 text-base", active === rows.length && "bg-hover")}
            onPointerEnter={() => setActive(rows.length)}
            onClick={startCreate}
          >
            <span className="text-brand">+</span>
            {s.createNamed(q.trim())}
          </li>
        )}
      </ul>
    </div>
  );
}
