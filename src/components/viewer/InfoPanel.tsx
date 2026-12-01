import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import type { RegionView, TagRef, ViewerItem } from "@/ipc/types";
import { copyImage, exportSnip, revealInExplorer } from "@/lib/actions";
import { useExecute } from "@/ipc/queries";
import { generatedName, itemName } from "@/lib/names";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/state/ui";
import { strings } from "@/strings";
import { IconEdit, IconFolder } from "@/components/icons";
import { Tooltip } from "@/components/ui/tooltip";
import { groupColor } from "./BoxOverlay";

const bytes = (n: number) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round(n / 1e3)} KB`);

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[96px_1fr] gap-3 py-1.5 text-sm">
      <dt className="caps pt-px text-2xs text-viewer-ink-2">{label}</dt>
      <dd className="min-w-0 break-words text-viewer-ink">{children}</dd>
    </div>
  );
}

/**
 * The image's name, with a way to give it a title. Without one it is named after what it shows
 * (its main tags) and its building; the file name only appears under Locations.
 */
function ItemTitle({ item }: { item: ViewerItem }) {
  const execute = useExecute();
  const [text, setText] = useState<string | null>(null);
  const n = strings.names;
  const save = () => {
    const title = (text ?? "").trim();
    if (text !== null && title !== (item.title ?? "")) execute.mutate({ type: "updateAsset", assetId: item.id, patch: { title: title || null } });
    setText(null);
  };
  if (text !== null) {
    return (
      <div>
        <input
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            if (e.key === "Enter") save();
            else if (e.key === "Escape") {
              // Cancels the rename; the viewer stays open.
              e.stopPropagation();
              setText(null);
            }
          }}
          aria-label={n.title}
          placeholder={generatedName(item.subjects, item.buildings[0]?.name)}
          spellCheck={false}
          className="h-8 w-full rounded-md border border-viewer-line bg-transparent px-2.5 text-md text-viewer-ink placeholder:text-viewer-ink-2 focus:border-[var(--al-focus)] focus:outline-none"
        />
        <p className="mt-1.5 text-xs text-viewer-ink-2">{n.titleHint}</p>
      </div>
    );
  }
  return (
    <div className="flex items-start justify-between gap-3">
      <h2 className="min-w-0 text-md [overflow-wrap:anywhere] text-viewer-ink">{itemName(item)}</h2>
      <Tooltip label={n.rename}>
        <button type="button" aria-label={n.rename} className="-mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md text-viewer-ink-2 hover:bg-viewer-hover hover:text-viewer-ink" onClick={() => setText(item.title ?? "")}>
          <IconEdit />
        </button>
      </Tooltip>
    </div>
  );
}

const FACET_LIMIT = 20;

function TagList({ tags, inherited }: { tags: TagRef[]; inherited?: boolean }) {
  const navigate = useNavigate();
  const set = useUiStore((s) => s.set);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const byFacet = new Map<string, TagRef[]>();
  for (const t of tags) byFacet.set(t.facetName, [...(byFacet.get(t.facetName) ?? []), t]);
  return (
    <>
      {[...byFacet].map(([facet, ts]) => (
        <div key={facet} className="mb-2">
          <div className="caps mb-1 text-2xs text-viewer-ink-2">{facet}</div>
          <div className="flex flex-wrap gap-1.5">
            {(expanded.has(facet) ? ts : ts.slice(0, FACET_LIMIT)).map((t) => (
              <button
                key={t.id}
                type="button"
                title={t.source ? strings.viewer.inheritedFrom(t.source.name) : undefined}
                onClick={() => {
                  set({ viewer: null });
                  void navigate({ to: "/browse", search: { q: `tag:"${t.name}"`, title: t.name } });
                }}
                className={cn("min-h-6 rounded-sm px-2.5 py-0.5 text-left text-sm [overflow-wrap:anywhere]", inherited ? "border border-dashed border-viewer-line text-viewer-ink-2 hover:text-viewer-ink" : "bg-viewer-press text-viewer-ink hover:bg-viewer-hover")}
              >
                {t.name}
                {t.source && <span className="ml-1.5 text-2xs text-viewer-ink-2">{strings.viewer.inheritedFrom(t.source.name)}</span>}
              </button>
            ))}
            {ts.length > FACET_LIMIT && !expanded.has(facet) && (
              <button type="button" className="min-h-6 rounded-sm px-2.5 text-sm text-viewer-ink-2 hover:text-viewer-ink" onClick={() => setExpanded((s) => new Set(s).add(facet))}>
                {strings.viewer.more(ts.length - FACET_LIMIT)}
              </button>
            )}
          </div>
        </div>
      ))}
    </>
  );
}

export function InfoPanel({ item, hoveredBox, selectedBox, onHoverBox, onSelectBox }: { item: ViewerItem; hoveredBox: string | null; selectedBox: string | null; onHoverBox: (id: string | null) => void; onSelectBox: (r: RegionView) => void }) {
  const navigate = useNavigate();
  const set = useUiStore((s) => s.set);
  const v = strings.viewer;
  const architects = item.buildings.flatMap((b) => b.credits.filter((c) => c.role.includes("architect")));
  const photographer = item.credits.filter((c) => c.role === "photographer");
  const selected = item.regions.find((r) => r.id === selectedBox);
  const go = (q: string, title: string) => {
    set({ viewer: null });
    void navigate({ to: "/browse", search: { q, title } });
  };
  return (
    <div className="al-scroll h-full px-6 py-6">
      <ItemTitle key={item.id} item={item} />
      {selected && (
        <section className="mt-5 rounded-lg border border-viewer-line p-4">
          <div className="caps mb-2 text-2xs text-viewer-ink-2">{v.boxes}</div>
          <TagList tags={selected.tags} />
          {selected.tags.find((t) => t.facetKey === "elements") && (
            <button type="button" className="caps mt-1 text-xs text-[var(--al-accent)] hover:underline" onClick={() => {
              const el = selected.tags.find((t) => t.facetKey === "elements")!;
              go(`element:"${el.name}"`, el.name);
            }}>
              {v.allOf(selected.tags.find((t) => t.facetKey === "elements")!.name)}
            </button>
          )}
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1">
            <button type="button" className="caps text-xs text-viewer-ink-2 hover:text-viewer-ink" onClick={() => void copyImage(item.id, selected.id, useUiStore.getState().cropPadding)}>
              {strings.menu.copyImage}
            </button>
            <button
              type="button"
              className="caps text-xs text-viewer-ink-2 hover:text-viewer-ink"
              onClick={() => void exportSnip(selected.id, useUiStore.getState().cropPadding, selected.tags.find((t) => t.facetKey === "elements")?.name ?? selected.label ?? null)}
            >
              {strings.menu.exportSnip}
            </button>
          </div>
        </section>
      )}
      <dl className="mt-4">
        <Row label={v.locations}>
          <ul className="space-y-1.5">
            {item.locations.map((l) => (
              <li key={l.fileId} className="flex items-start gap-2">
                <span className={cn("min-w-0 flex-1 text-xs [overflow-wrap:anywhere]", l.status === "missing" ? "text-[var(--al-danger)] line-through" : "text-viewer-ink")}>{l.path}</span>
                <Tooltip label={strings.grid.showInExplorer}>
                  <button type="button" aria-label={strings.grid.showInExplorer} className="shrink-0 text-viewer-ink-2 hover:text-viewer-ink" onClick={() => void revealInExplorer(item.id, l.fileId)}>
                    <IconFolder />
                  </button>
                </Tooltip>
              </li>
            ))}
          </ul>
        </Row>
        {item.locations[0] && <Row label={v.size}>{bytes(item.locations[0].size ?? 0)}</Row>}
        <Row label={v.dimensions}>
          <span className="tabular">{item.width} × {item.height}</span>
        </Row>
        {item.takenAt && <Row label={v.taken}>{item.takenAt.replace("T", " ")}</Row>}
        {item.camera && <Row label={v.camera}>{[item.camera, item.lens].filter(Boolean).join(", ")}</Row>}
        {item.buildings.map((b) => (
          <Row key={b.id} label={v.building}>
            <button type="button" className="text-left hover:underline" onClick={() => { set({ viewer: null }); void navigate({ to: "/building/$id", params: { id: b.id } }); }}>
              {b.name}
            </button>
            <span className="caps ml-2 text-2xs text-viewer-ink-2">{[b.yearEnd ?? b.yearStart, b.city, b.country].filter(Boolean).join(" / ")}</span>
          </Row>
        ))}
        {architects.length > 0 && (
          <Row label={v.architect}>
            {architects.map((a) => (
              <button key={a.personId} type="button" className="mr-2 hover:underline" onClick={() => { set({ viewer: null }); void navigate({ to: "/person/$id", params: { id: a.personId } }); }}>
                {a.name}
              </button>
            ))}
          </Row>
        )}
        {photographer.length > 0 && <Row label={v.photographer}>{photographer.map((p) => p.name).join(", ")}</Row>}
        {item.sourceUrl && <Row label={v.source}>{item.sourceUrl}</Row>}
      </dl>
      <section className="mt-5">
        <h3 className="caps mb-2 text-2xs font-semibold text-viewer-ink-2">{v.tags}</h3>
        {item.directTags.length + item.inheritedTags.length === 0 ? <p className="text-sm text-viewer-ink-2">{v.noTags}</p> : null}
        <TagList tags={item.directTags} />
        <TagList tags={item.inheritedTags} inherited />
      </section>
      <section className="mt-5">
        <h3 className="caps mb-2 text-2xs font-semibold text-viewer-ink-2">{v.boxes}</h3>
        {item.regions.length === 0 ? (
          <p className="text-sm text-viewer-ink-2">{v.noBoxes}</p>
        ) : (
          <ul>
            {item.regions.map((r) => {
              const label = r.tags.map((t) => t.name).join(", ") || r.label || v.untaggedBox;
              return (
                <li key={r.id}>
                  <button
                    type="button"
                    onPointerEnter={() => onHoverBox(r.id)}
                    onPointerLeave={() => onHoverBox(null)}
                    onClick={() => onSelectBox(r)}
                    className={cn("-mx-2 flex w-[calc(100%+16px)] items-center gap-2.5 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-viewer-hover", r.id === hoveredBox || r.id === selectedBox ? "text-viewer-ink" : "text-viewer-ink-2 hover:text-viewer-ink")}
                  >
                    <span aria-hidden className="block size-2.5 shrink-0 rounded-xs border-2" style={{ borderColor: groupColor(r.color) }} />
                    <span className="truncate">{label}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {item.collections.length > 0 && (
        <section className="mt-5">
          <h3 className="caps mb-2 text-2xs font-semibold text-viewer-ink-2">{v.collections}</h3>
          {item.collections.map((c) => (
            <div key={c.id} className="text-sm text-viewer-ink">
              {c.name}
            </div>
          ))}
        </section>
      )}
      {item.note && (
        <section className="mt-5">
          <h3 className="caps mb-2 text-2xs font-semibold text-viewer-ink-2">{v.note}</h3>
          <p className="text-sm whitespace-pre-wrap text-viewer-ink">{item.note}</p>
        </section>
      )}
    </div>
  );
}
