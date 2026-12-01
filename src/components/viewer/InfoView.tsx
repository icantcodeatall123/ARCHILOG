import type { RegionView, TagRef, ViewerItem } from "@/ipc/types";
import { copyImage, exportSnip } from "@/lib/actions";
import { itemName } from "@/lib/names";
import { placeLine } from "@/lib/places";
import { cn } from "@/lib/utils";
import { authors, kindLabel } from "@/lib/works";
import { useUiStore } from "@/state/ui";
import { strings } from "@/strings";
import { FileSection } from "@/components/edit/EditPanel";
import { Chip, usePanelGo } from "@/components/edit/shared";
import { roleLabel } from "@/components/team/TeamEditor";
import { groupColor } from "./BoxOverlay";

const v = strings.info;

/** A part of the view: a small heading over its content, set off by a hairline. */
function Part({ title, children, className }: { title?: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("border-t border-line px-5 py-4", className)}>
      {title && <h3 className="caps mb-2.5 text-2xs font-semibold text-ink-2">{title}</h3>}
      {children}
    </section>
  );
}

/** Tags in their facets; each opens every image with it. */
function TagGroups({ tags, onOpen, dashed }: { tags: TagRef[]; onOpen: (t: TagRef) => void; dashed?: boolean }) {
  const byFacet = new Map<string, TagRef[]>();
  for (const t of tags) byFacet.set(t.facetName, [...(byFacet.get(t.facetName) ?? []), t]);
  return (
    <div className="space-y-2.5">
      {[...byFacet].map(([facet, ts]) => (
        <div key={facet}>
          <div className="caps mb-1 text-2xs text-ink-3">{facet}</div>
          <div className="flex flex-wrap gap-1.5">
            {ts.map((t) => (
              <Chip key={t.id} label={t.name} partial={dashed} title={t.source ? strings.viewer.inheritedFrom(t.source.name) : undefined} onClick={() => onOpen(t)} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** The work the image shows, written out: its name, what it is and when, who it is by, where. */
function WorkPart({ item }: { item: ViewerItem }) {
  const go = usePanelGo();
  const work = item.buildings[0];
  if (!work) {
    return (
      <Part title={v.work}>
        <p className="text-sm text-ink-3">{v.noWork}</p>
      </Part>
    );
  }
  const meta = [kindLabel(work.kind), work.yearStart && work.yearEnd && work.yearStart !== work.yearEnd ? `${work.yearStart}–${work.yearEnd}` : (work.yearEnd ?? work.yearStart)].filter(Boolean).join(" / ");
  const by = authors(work.credits);
  const place = placeLine(work);
  return (
    <Part title={v.work}>
      <button type="button" className="block max-w-full text-left text-lg leading-[var(--al-leading-snug)] font-medium [overflow-wrap:anywhere] hover:text-brand" title={strings.edit.openWork(work.name)} onClick={() => go.work(work.id)}>
        {work.name}
      </button>
      {meta && <div className="caps mt-1 text-2xs text-ink-3">{meta}</div>}
      {by.length > 0 && (
        <ul className="mt-3 space-y-0.5">
          {by.map((c) => (
            <li key={`${c.personId}:${c.role}`} className="flex items-baseline gap-2 text-sm">
              <button type="button" className="min-w-0 text-left [overflow-wrap:anywhere] hover:text-brand" onClick={() => go.person(c.personId)}>
                {c.name}
              </button>
              <span className="caps shrink-0 text-2xs text-ink-3">{roleLabel(c.role)}</span>
            </li>
          ))}
        </ul>
      )}
      {place && (
        <button
          type="button"
          className="mt-3 block max-w-full text-left text-sm text-ink-2 [overflow-wrap:anywhere] hover:text-brand"
          onClick={() => (work.city ? go.browse(`city:"${work.city}"`, work.city) : work.country ? go.browse(`country:"${work.country}"`, work.country) : undefined)}
        >
          {place}
        </button>
      )}
    </Part>
  );
}

/** The snip in focus, read only: what it marks, and the way to every other one like it. */
function SnipPart({ item, snip }: { item: ViewerItem; snip: RegionView }) {
  const go = usePanelGo();
  const element = snip.tags.find((t) => t.facetKey === "elements");
  const padding = () => useUiStore.getState().cropPadding;
  const link = "h-7 text-sm text-ink-2 hover:text-ink";
  return (
    <Part title={strings.edit.snip}>
      {snip.tags.length ? (
        <div className="flex flex-wrap gap-1.5">
          {snip.tags.map((t) => (
            <Chip key={t.id} label={t.name} onClick={() => go.browse(`tag:"${t.name}"`, t.name)} />
          ))}
        </div>
      ) : (
        <p className="text-sm text-ink-3">{strings.viewer.untaggedBox}</p>
      )}
      <div className="mt-2 flex flex-wrap gap-x-4">
        {element && (
          <button type="button" className="h-7 text-sm text-brand hover:underline" onClick={() => go.browse(`element:"${element.name}"`, element.name)}>
            {strings.viewer.allOf(element.name)}
          </button>
        )}
        <button type="button" className={link} onClick={() => void copyImage(item.id, snip.id, padding())}>
          {strings.menu.copyImage}
        </button>
        <button type="button" className={link} onClick={() => void exportSnip(snip.id, padding(), element?.name ?? snip.label ?? null)}>
          {strings.menu.exportSnip}
        </button>
      </div>
    </Part>
  );
}

/**
 * The details of an open image, to read: what it shows, who made it, where it is, its tags and
 * snips, and the file. Every name is a way to everything else with it. Nothing here changes the
 * image; the pencil at the bottom of the panel opens the editor.
 */
export function InfoView({
  item,
  selected,
  hoveredBox,
  onHoverBox,
  onSelectBox,
}: {
  item: ViewerItem;
  selected: RegionView | null;
  hoveredBox: string | null;
  onHoverBox: (id: string | null) => void;
  onSelectBox: (r: RegionView) => void;
}) {
  const go = usePanelGo();
  const openTag = (t: TagRef) => go.browse(`tag:"${t.name}"`, t.name);
  const photographers = item.credits;
  const tagged = item.directTags.length + item.inheritedTags.length > 0;
  return (
    <div className="pb-20 text-ink">
      <div className="px-5 pt-5 pb-4">
        <h2 className="text-md [overflow-wrap:anywhere]">{itemName(item)}</h2>
      </div>
      {selected && <SnipPart key={selected.id} item={item} snip={selected} />}
      <WorkPart item={item} />
      <Part title={v.tags}>
        {!tagged && <p className="text-sm text-ink-3">{v.noTags}</p>}
        {item.directTags.length > 0 && <TagGroups tags={item.directTags} onOpen={openTag} />}
        {item.inheritedTags.length > 0 && (
          <div className={cn(item.directTags.length > 0 && "mt-3")}>
            <div className="caps mb-1 text-2xs text-ink-3">{v.fromWork}</div>
            <div className="flex flex-wrap gap-1.5">
              {item.inheritedTags.map((t) => (
                <Chip key={t.id} label={t.name} partial title={t.source ? strings.viewer.inheritedFrom(t.source.name) : undefined} onClick={() => openTag(t)} />
              ))}
            </div>
          </div>
        )}
      </Part>
      {photographers.length > 0 && (
        <Part title={v.credits}>
          <dl className="space-y-1">
            {photographers.map((c) => (
              <div key={`${c.personId}:${c.role}`} className="grid grid-cols-[88px_1fr] gap-3 text-sm">
                <dt className="caps pt-px text-2xs text-ink-3">{strings.tagging.roles[c.role as keyof typeof strings.tagging.roles] ?? c.role}</dt>
                <dd className="min-w-0">
                  <button type="button" className="text-left [overflow-wrap:anywhere] hover:text-brand" onClick={() => go.person(c.personId)}>
                    {c.name}
                  </button>
                </dd>
              </div>
            ))}
          </dl>
        </Part>
      )}
      {item.collections.length > 0 && (
        <Part title={v.collections}>
          <div className="flex flex-wrap gap-1.5">
            {item.collections.map((c) => (
              <Chip key={c.id} label={c.name} onClick={() => go.collection(c.id)} />
            ))}
          </div>
        </Part>
      )}
      {(item.note || item.sourceUrl) && (
        <Part title={item.note ? v.note : v.source}>
          {item.note && <p className="text-sm leading-[var(--al-leading-normal)] whitespace-pre-wrap">{item.note}</p>}
          {item.sourceUrl && (
            <p className={cn("text-sm text-ink-2 [overflow-wrap:anywhere] select-text", item.note && "mt-3")}>
              {item.note && <span className="caps mr-2 text-2xs text-ink-3">{v.source}</span>}
              {item.sourceUrl}
            </p>
          )}
        </Part>
      )}
      {item.regions.length > 0 && (
        <Part title={strings.viewer.boxes}>
          <ul>
            {item.regions.map((r) => {
              const label = r.tags.map((t) => t.name).join(", ") || r.label || strings.viewer.untaggedBox;
              return (
                <li key={r.id}>
                  <button
                    type="button"
                    onPointerEnter={() => onHoverBox(r.id)}
                    onPointerLeave={() => onHoverBox(null)}
                    onClick={() => onSelectBox(r)}
                    aria-pressed={r.id === selected?.id}
                    className={cn("-mx-2 flex w-[calc(100%+16px)] items-center gap-2.5 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-hover", r.id === hoveredBox || r.id === selected?.id ? "text-ink" : "text-ink-2 hover:text-ink")}
                  >
                    <span aria-hidden className="block size-2.5 shrink-0 rounded-xs border-2" style={{ borderColor: groupColor(r.color) }} />
                    <span className="truncate">{label}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </Part>
      )}
      <FileSection item={item} />
    </div>
  );
}
