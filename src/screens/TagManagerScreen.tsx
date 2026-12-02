import { useNavigate } from "@tanstack/react-router";
import { Count } from "@/components/ui/count";
import { titleCase } from "@/lib/titleCase";
import { useMemo, useState } from "react";
import { useExecute, useFacets, useIndexCounts, useTags } from "@/ipc/queries";
import type { FacetInfo, TagInfo } from "@/ipc/types";
import { scoreAll } from "@/lib/fuzzy";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/state/ui";
import { strings } from "@/strings";
import { Button } from "@/components/ui/button";
import { IconArrow, IconChevron } from "@/components/icons";
import { Input, Select, Switch } from "@/components/ui/controls";
import { Dialog } from "@/components/ui/dialog";

const GROUP_COLORS = ["structure", "roof", "envelope", "openings", "circulation", "outdoor", "interior", "light", "furniture", "details"];

/** Tag manager: a tree per facet with counts; rename, merge, move, aliases, hide, color, delete. Facet manager on the left. */
export function TagManagerScreen() {
  const facets = useFacets();
  const tags = useTags();
  const counts = useIndexCounts();
  // Kept in the UI store so Settings can open the manager on a facet.
  const facetId = useUiStore((st) => st.tagFacet);
  const setFacetId = (id: string | null) => useUiStore.getState().set({ tagFacet: id });
  const navigate = useNavigate();
  const [tagId, setTagId] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const facet = facets.data?.find((f) => f.id === (facetId ?? facets.data?.[0]?.id));
  const countOf = useMemo(() => {
    const m = new Map<string, number>();
    for (const f of counts.data ?? []) for (const v of f.values) m.set(v.id, v.count);
    return m;
  }, [counts.data]);
  const facetTags = (tags.data ?? []).filter((t) => t.facetId === facet?.id);
  const tree = useMemo(() => {
    const out: { tag: TagInfo; depth: number }[] = [];
    const walk = (parent: string | null, depth: number) => {
      for (const t of facetTags.filter((x) => x.parentId === parent).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))) {
        out.push({ tag: t, depth });
        walk(t.id, depth + 1);
      }
    };
    walk(null, 0);
    return filter ? out.filter((r) => scoreAll(filter, r.tag.name, r.tag.aliases) > 0) : out;
  }, [facetTags, filter]);
  const tag = (tags.data ?? []).find((t) => t.id === tagId);
  const s = strings.tagManager;

  return (
    <div className="flex h-full flex-col">
      <header className="shrink-0 border-b border-line px-6 pt-5 pb-5">
        <Button variant="plain" className="h-auto rounded-xs px-0 text-2xs" onClick={() => void navigate({ to: "/settings" })}>
          <IconChevron dir="left" />
          {s.back}
        </Button>
        <h1 className="display mt-2 text-3xl font-bold" style={{ letterSpacing: "var(--al-tracking-display)" }}>
          {titleCase(s.title)}
        </h1>
        <p className="mt-2 max-w-2xl text-md text-ink-2">{s.intro}</p>
      </header>
      <div className="flex min-h-0 flex-1">
      <FacetList facets={facets.data ?? []} active={facet?.id ?? null} onPick={(id) => { setFacetId(id); setTagId(null); }} />
      <div className="flex min-w-0 flex-1 flex-col border-r border-line">
        <div className="flex min-h-14 shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-6 py-2.5">
          <h2 className="mr-auto font-display text-md font-bold text-ink">{titleCase(facet?.name)}</h2>
          <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={s.filter} aria-label={s.filter} className="w-44" />
          {facet && <NewTag facet={facet} parentId={tag?.facetId === facet.id ? tag.id : null} />}
        </div>
        {facet && <FacetSettings key={facet.id} facet={facet} />}
        <ul role="tree" aria-label={facet?.name} className="al-scroll flex-1 py-2">
          {tree.map(({ tag: t, depth }) => (
            <li key={t.id} role="treeitem" aria-selected={t.id === tagId} aria-level={depth + 1}>
              <button
                type="button"
                onClick={() => setTagId(t.id)}
                className={cn("flex h-8 w-full items-center justify-between gap-3 pr-6 text-left text-base", t.id === tagId ? "bg-brand-tint" : "hover:bg-hover", t.hidden && "text-ink-4")}
                style={{ paddingLeft: 24 + depth * 20 }}
              >
                <span className="flex min-w-0 items-center gap-2">
                  {t.color && <span aria-hidden className="block size-2.5 shrink-0" style={{ backgroundColor: `var(--al-group-${t.color})` }} />}
                  <span className="flex min-w-0 items-start">
                    <span className="truncate">{t.name}</span>
                    {(countOf.get(t.id) ?? 0) > 0 && <Count size="sm" value={countOf.get(t.id)!} />}
                  </span>
                  {t.aliases.length > 0 && <span className="truncate text-xs text-ink-3">{t.aliases.join(", ")}</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div className="al-scroll w-[380px] shrink-0 px-6 py-5">{tag ? <TagEditor key={tag.id} tag={tag} all={tags.data ?? []} count={countOf.get(tag.id) ?? 0} onGone={() => setTagId(null)} /> : <p className="text-sm text-ink-3">{s.pick}</p>}</div>
      </div>
    </div>
  );
}

function FacetList({ facets, active, onPick }: { facets: FacetInfo[]; active: string | null; onPick: (id: string) => void }) {
  const execute = useExecute();
  const [name, setName] = useState("");
  const s = strings.tagManager;
  const move = (i: number, d: number) => {
    const ids = facets.map((f) => f.id);
    const j = i + d;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    execute.mutate({ type: "reorderFacets", facetIds: ids });
  };
  return (
    <aside className="al-scroll flex w-[260px] shrink-0 flex-col border-r border-line bg-surface">
      <h2 className="px-6 pt-6 pb-2 text-2xs font-medium text-ink-3">{titleCase(s.facets)}</h2>
      <ul className="flex-1">
        {facets.map((f, i) => (
          <li key={f.id} className={cn("group flex items-center gap-2 px-6", f.id === active ? "bg-canvas" : "hover:bg-hover")}>
            <button type="button" className={cn("h-10 flex-1 truncate text-left text-xs", f.id === active ? "text-ink" : "text-ink-2")} onClick={() => onPick(f.id)}>
              {titleCase(f.name)}
            </button>
            <span className="hidden gap-1 group-hover:flex">
              <button type="button" aria-label={s.up} className="text-ink-3 hover:text-ink" onClick={() => move(i, -1)}>
                <IconArrow dir="up" />
              </button>
              <button type="button" aria-label={s.down} className="text-ink-3 hover:text-ink" onClick={() => move(i, 1)}>
                <IconArrow dir="down" />
              </button>
            </span>
            <Switch checked={f.showInIndex} onChange={(v) => execute.mutate({ type: "updateFacet", facetId: f.id, patch: { showInIndex: v } })} label={s.showInIndex} />
          </li>
        ))}
      </ul>
      <form
        className="border-t border-line px-6 py-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) execute.mutate({ type: "createFacet", name: name.trim(), hierarchical: false, appliesTo: "any" }, { onSuccess: () => setName("") });
        }}
      >
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={s.newFacet} aria-label={s.newFacet} />
      </form>
    </aside>
  );
}

function FacetSettings({ facet }: { facet: FacetInfo }) {
  const execute = useExecute();
  const [name, setName] = useState(facet.name);
  const s = strings.tagManager;
  return (
    <div className="flex flex-wrap items-center gap-4 border-b border-line px-6 py-2 text-sm">
      <Input className="w-48" value={name} aria-label={s.facetName} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name !== facet.name && execute.mutate({ type: "updateFacet", facetId: facet.id, patch: { name: name.trim() } })} />
      <label className="flex items-center gap-2">
        <span className="text-2xs text-ink-3">{s.appliesTo}</span>
        <Select value={facet.appliesTo} onChange={(e) => execute.mutate({ type: "updateFacet", facetId: facet.id, patch: { appliesTo: e.target.value as "asset" | "region" | "project" | "any" } })}>
          {(["any", "asset", "region", "project"] as const).map((a) => (
            <option key={a} value={a}>
              {s.applies[a]}
            </option>
          ))}
        </Select>
      </label>
      <span className="text-2xs text-ink-3">{facet.hierarchical ? s.hierarchical : s.flat}</span>
      {!facet.isSystem && (
        <Button size="sm" variant="dangerQuiet" className="ml-auto" onClick={() => execute.mutate({ type: "deleteFacet", facetId: facet.id })}>
          {s.deleteFacet}
        </Button>
      )}
    </div>
  );
}

function NewTag({ facet, parentId }: { facet: FacetInfo; parentId: string | null }) {
  const execute = useExecute();
  const [name, setName] = useState("");
  return (
    <form
      className="ml-auto"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) execute.mutate({ type: "createTag", facetId: facet.id, parentId: facet.hierarchical ? parentId : null, name: name.trim() }, { onSuccess: () => setName("") });
      }}
    >
      <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={strings.tagManager.newTag} aria-label={strings.tagManager.newTag} className="w-56" />
    </form>
  );
}

function TagEditor({ tag, all, count, onGone }: { tag: TagInfo; all: TagInfo[]; count: number; onGone: () => void }) {
  const execute = useExecute();
  const navigate = useNavigate();
  const [name, setName] = useState(tag.name);
  const [aliases, setAliases] = useState(tag.aliases.join(", "));
  const [description, setDescription] = useState(tag.description ?? "");
  const [merge, setMerge] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [replaceWith, setReplaceWith] = useState("");
  const s = strings.tagManager;
  const siblings = all.filter((t) => t.facetId === tag.facetId && t.id !== tag.id);
  const descendants = new Set<string>();
  const collect = (id: string) => all.filter((t) => t.parentId === id).forEach((c) => { descendants.add(c.id); collect(c.id); });
  collect(tag.id);
  const parents = siblings.filter((t) => !descendants.has(t.id));
  const mergeHits = merge ? siblings.filter((t) => scoreAll(merge, t.name, t.aliases) > 0).slice(0, 6) : [];
  const save = () =>
    execute.mutate({
      type: "updateTag",
      tagId: tag.id,
      patch: {
        name: name.trim() !== tag.name ? name.trim() : null,
        aliases: aliases.split(",").map((a) => a.trim()).filter(Boolean),
        description: description.trim() || null,
      },
    });
  return (
    <div className="space-y-5">
      <div>
        <button type="button" className="text-2xs text-brand hover:text-brand-hover" onClick={() => void navigate({ to: "/tag/$id", params: { id: tag.id } })}>
          {s.open(count)}
        </button>
      </div>
      <label className="block">
        <span className="text-2xs text-ink-3">{s.name}</span>
        <Input className="mt-1" value={name} onChange={(e) => setName(e.target.value)} onBlur={save} />
      </label>
      <label className="block">
        <span className="text-2xs text-ink-3">{s.aliases}</span>
        <Input className="mt-1" value={aliases} onChange={(e) => setAliases(e.target.value)} onBlur={save} />
      </label>
      <label className="block">
        <span className="text-2xs text-ink-3">{s.description}</span>
        <textarea className="mt-1 h-20 w-full rounded-md border border-line-strong bg-canvas px-3 py-2 text-base focus-visible:border-[var(--al-focus)] focus-visible:outline-none" value={description} onChange={(e) => setDescription(e.target.value)} onBlur={save} />
      </label>
      <label className="flex items-center gap-3 text-base">
        <Switch checked={tag.hidden} onChange={(v) => execute.mutate({ type: "updateTag", tagId: tag.id, patch: { hidden: v } })} label={s.hidden} />
        {s.hidden}
      </label>
      <label className="block">
        <span className="text-2xs text-ink-3">{s.parent}</span>
        <Select wrapperClassName="mt-1 w-full" value={tag.parentId ?? ""} onChange={(e) => execute.mutate({ type: "moveTag", tagId: tag.id, parentId: e.target.value || null })}>
          <option value="">{strings.tagging.noParent}</option>
          {parents.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
      </label>
      <div>
        <span className="text-2xs text-ink-3">{s.color}</span>
        <div className="mt-1 flex flex-wrap gap-1.5">
          <button type="button" aria-label={s.noColor} className={cn("size-6 rounded-full border border-line-strong", !tag.color && "ring-2 ring-brand ring-offset-1")} onClick={() => execute.mutate({ type: "updateTag", tagId: tag.id, patch: { color: null } })} />
          {GROUP_COLORS.map((c) => (
            <button key={c} type="button" aria-label={c} className={cn("size-6 rounded-full", tag.color === c && "ring-2 ring-brand ring-offset-1")} style={{ backgroundColor: `var(--al-group-${c})` }} onClick={() => execute.mutate({ type: "updateTag", tagId: tag.id, patch: { color: c } })} />
          ))}
        </div>
      </div>
      <div>
        <span className="text-2xs text-ink-3">{s.mergeInto}</span>
        <Input className="mt-1" value={merge} onChange={(e) => setMerge(e.target.value)} placeholder={s.mergePlaceholder} aria-label={s.mergeInto} />
        <ul>
          {mergeHits.map((t) => (
            <li key={t.id}>
              <button type="button" className="flex h-8 w-full items-center px-2 text-left text-base hover:bg-hover" onClick={() => execute.mutate({ type: "mergeTags", fromIds: [tag.id], intoId: t.id }, { onSuccess: onGone })}>
                {s.mergeAction(tag.name, t.name)}
              </button>
            </li>
          ))}
        </ul>
      </div>
      <Button variant="dangerQuiet" onClick={() => setDeleting(true)}>
        {s.delete}
      </Button>
      <Dialog open={deleting} onOpenChange={setDeleting} title={s.deleteTitle(tag.name)} description={s.deleteBody(count)}>
        <div className="space-y-3">
          <Button className="w-full" variant="danger" onClick={() => execute.mutate({ type: "deleteTag", tagId: tag.id, mode: { mode: "untag" } }, { onSuccess: () => { setDeleting(false); onGone(); } })}>
            {s.deleteUntag}
          </Button>
          <div className="flex gap-2">
            <Select wrapperClassName="flex-1" value={replaceWith} onChange={(e) => setReplaceWith(e.target.value)} aria-label={s.replaceWith}>
              <option value="">{s.replaceWith}</option>
              {siblings.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </Select>
            <Button disabled={!replaceWith} onClick={() => execute.mutate({ type: "deleteTag", tagId: tag.id, mode: { mode: "replaceWith", tagId: replaceWith } }, { onSuccess: () => { setDeleting(false); onGone(); } })}>
              {s.replace}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
