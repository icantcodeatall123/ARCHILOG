import { Fragment } from "react";
import { titleCase } from "@/lib/titleCase";
import type { CreditView, RegionView, TagRef, ViewerItem } from "@/ipc/types";
import { copyImage, exportSnip } from "@/lib/actions";
import { placeLine } from "@/lib/places";
import { cn } from "@/lib/utils";
import { authors, kindLabel, yearLabel } from "@/lib/works";
import { useUiStore } from "@/state/ui";
import { strings } from "@/strings";
import { FileSection } from "@/components/edit/EditPanel";
import { Chip, usePanelGo } from "@/components/edit/shared";
import { roleLabel } from "@/components/team/TeamEditor";
import { groupColor } from "./BoxOverlay";
import { isWhole, wholeSnip } from "@/lib/snips";

const v = strings.info;

/** A part of the view: a small heading over its content, set off by a hairline. */
function Part({ title, children, className }: { title?: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("border-t border-line px-5 py-4", className)}>
      {title && <h3 className="mb-2.5 font-display text-md font-bold text-ink">{titleCase(title)}</h3>}
      {children}
    </section>
  );
}

/** One fact about the work: what it is called on the left, the fact on the right. */
function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[88px_1fr] gap-3 py-0.5 text-sm">
      <dt className="text-ink-3">{label}</dt>
      <dd className="min-w-0 text-ink [overflow-wrap:anywhere]">{children}</dd>
    </div>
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
          <div className="mb-1 text-sm text-ink-3">{titleCase(facet)}</div>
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

/** The snip in focus, under the work's name: its marker and what it marks. */
function SnipLine({ snip }: { snip: RegionView }) {
  const go = usePanelGo();
  return (
    <div className="mt-1.5 flex items-center gap-2 text-base">
      <span aria-hidden className="block size-2.5 shrink-0 rounded-xs border-2" style={{ borderColor: groupColor(snip.color) }} />
      {snip.tags.length > 0 ? (
        <span className="min-w-0 [overflow-wrap:anywhere]">
          {snip.tags.map((t, i) => (
            <Fragment key={t.id}>
              {i > 0 && ", "}
              <button type="button" className="hover:text-brand" onClick={() => go.browse(`tag:"${t.name}"`, t.name)}>
                {t.name}
              </button>
            </Fragment>
          ))}
        </span>
      ) : (
        <span className="text-ink-3">{snip.label || strings.viewer.untaggedBox}</span>
      )}
    </div>
  );
}

/**
 * What the image shows, written out. The heading is what the work is (a building, a sculpture);
 * then its name, the snip in focus if there is one, and where it stands; then, set apart, when it
 * opened and who it is by.
 */
function WorkPart({ item, snip }: { item: ViewerItem; snip: RegionView | null }) {
  const go = usePanelGo();
  const work = item.buildings[0];
  if (!work) {
    return (
      <Part title={v.work} className="border-t-0 pt-5">
        <p className="text-sm text-ink-3">{v.noWork}</p>
        {snip && <SnipLine snip={snip} />}
      </Part>
    );
  }
  const year = work.yearStart && work.yearEnd && work.yearStart !== work.yearEnd ? `${work.yearStart}–${work.yearEnd}` : (work.yearEnd ?? work.yearStart);
  // Who it is by, one row for each role ("Architect", "Artist"), in the order the roles first appear.
  const byRole = new Map<string, CreditView[]>();
  for (const c of authors(work.credits)) byRole.set(c.role, [...(byRole.get(c.role) ?? []), c]);
  const place = placeLine(work);
  return (
    <Part title={kindLabel(work.kind)} className="border-t-0 pt-5">
      <button type="button" className="block max-w-full text-left text-lg leading-[var(--al-leading-snug)] font-medium [overflow-wrap:anywhere] hover:text-brand" title={strings.edit.openWork(work.name)} onClick={() => go.work(work.id)}>
        {work.name}
      </button>
      {snip && <SnipLine snip={snip} />}
      {place && (
        <dl className="mt-2">
          <Row label={v.location}>
            <button
              type="button"
              className="text-left hover:text-brand"
              onClick={() => (work.city ? go.browse(`city:"${work.city}"`, work.city) : work.country ? go.browse(`country:"${work.country}"`, work.country) : undefined)}
            >
              {place}
            </button>
          </Row>
        </dl>
      )}
      {(year || byRole.size > 0) && (
        <dl className="mt-4">
          {year && (
            <Row label={yearLabel(work.kind)}>
              <span className="tabular">{year}</span>
            </Row>
          )}
          {[...byRole].map(([role, people]) => (
            <Row key={role} label={roleLabel(role)}>
              {people.map((c) => (
                <button key={c.personId} type="button" className="block text-left hover:text-brand" onClick={() => go.person(c.personId)}>
                  {c.name}
                </button>
              ))}
            </Row>
          ))}
        </dl>
      )}
    </Part>
  );
}

/** What can be done with the snip in focus: see every one like it, copy it, export it. */
function SnipActions({ item, snip }: { item: ViewerItem; snip: RegionView }) {
  const go = usePanelGo();
  const element = snip.tags.find((t) => t.facetKey === "elements");
  const padding = () => useUiStore.getState().cropPadding;
  const link = "h-7 text-sm text-ink-2 hover:text-ink";
  return (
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
  );
}

/**
 * The details of an open image, to read: what it shows, where it is and who made it, its tags and
 * snips, and, at the foot of the panel, the file. Every name is a way to everything else with it.
 * Nothing here changes the image; the pencil at the bottom of the panel opens the editor.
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
    <div className="flex min-h-full flex-col pb-10 text-ink">
      {/* A photo that is itself a snip (a close-up of one element) always says what it is of. */}
      <WorkPart item={item} snip={selected ?? wholeSnip(item.regions)} />
      <Part title={v.tags}>
        {!tagged && <p className="text-sm text-ink-3">{v.noTags}</p>}
        {item.directTags.length > 0 && <TagGroups tags={item.directTags} onOpen={openTag} />}
        {item.inheritedTags.length > 0 && (
          <div className={cn(item.directTags.length > 0 && "mt-3")}>
            <div className="mb-1 text-sm text-ink-3">{titleCase(v.fromWork)}</div>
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
          <dl>
            {photographers.map((c) => (
              <Row key={`${c.personId}:${c.role}`} label={strings.tagging.roles[c.role as keyof typeof strings.tagging.roles] ?? c.role}>
                <button type="button" className="text-left hover:text-brand" onClick={() => go.person(c.personId)}>
                  {c.name}
                </button>
              </Row>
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
              {item.note && <span className="mr-2 text-ink-3">{v.source}</span>}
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
                    {isWhole(r.rect) && <span className="shrink-0 text-ink-3">{strings.viewer.wholePhoto}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
          {selected && <SnipActions key={selected.id} item={item} snip={selected} />}
        </Part>
      )}
      {/* The file sits at the foot of the panel, set apart from what the image shows. */}
      <div className="mt-auto pt-10">
        <FileSection item={item} />
      </div>
    </div>
  );
}
