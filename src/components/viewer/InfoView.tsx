import { Fragment } from "react";
import { quoteValue } from "@/lib/queryText";
import { titleCase } from "@/lib/titleCase";
import type { CreditView, RegionView, TagRef, ViewerItem } from "@/ipc/types";
import { copyImage, exportSnip } from "@/lib/actions";
import { placeLine } from "@/lib/places";
import { LocationLinks, PersonLink, PlaceLink, QueryLink, WorkLink, tagQuery, useBrowse, useOpenCollection } from "@/components/Links";
import { useIndexCounts } from "@/ipc/queries";
import { Count } from "@/components/ui/count";
import { Swatch } from "@/components/ui/swatch";
import { cn } from "@/lib/utils";
import { authors, kindLabel, yearLabel } from "@/lib/works";
import { useUiStore } from "@/state/ui";
import { strings } from "@/strings";
import { FileSection } from "@/components/edit/EditPanel";
import { Chip } from "@/components/edit/shared";
import { roleLabel } from "@/components/team/TeamEditor";
import { groupColor } from "./BoxOverlay";
import { isWhole } from "@/lib/snips";

const v = strings.info;

function Part({ title, children, className }: { title?: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("border-t border-line px-5 py-4", className)}>
      {title && <h3 className="mb-2.5 font-display text-md font-bold text-ink">{titleCase(title)}</h3>}
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[88px_1fr] gap-3 py-1 text-sm">
      <dt className="text-ink-3">{label}</dt>
      <dd className="min-w-0 text-ink [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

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

function SnipLine({ snip }: { snip: RegionView }) {
  const browse = useBrowse();
  return (
    <div className="mt-1.5 flex items-center gap-2 text-base">
      <span aria-hidden className="block size-2.5 shrink-0 rounded-xs border-2" style={{ borderColor: groupColor(snip.color) }} />
      {snip.tags.length > 0 ? (
        <span className="min-w-0 [overflow-wrap:anywhere]">
          {snip.tags.map((t, i) => (
            <Fragment key={t.id}>
              {i > 0 && ", "}
              <button type="button" className="hover:text-brand" onClick={() => browse(tagQuery(t.name), t.name)}>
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

function WorkPart({ item, snip }: { item: ViewerItem; snip: RegionView | null }) {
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
      <WorkLink name={work.name} title={strings.edit.openWork(work.name)} className="block max-w-full text-lg leading-[var(--al-leading-snug)] font-medium [overflow-wrap:anywhere]" />
      {snip && <SnipLine snip={snip} />}
      {place && (
        <dl className="mt-2">
          <Row label={v.location}>
            <LocationLinks city={work.city} region={work.region} country={work.country} />
          </Row>
        </dl>
      )}
      {(year || byRole.size > 0) && (
        <dl className="mt-4">
          {year && (
            <Row label={yearLabel(work.kind)}>
              <QueryLink query={`year:${work.yearEnd ?? work.yearStart}`} title={String(year)} className="tabular">
                {year}
              </QueryLink>
            </Row>
          )}
          {[...byRole].map(([role, people]) => (
            <Row key={role} label={roleLabel(role)}>
              {people.map((c, i) => (
                <span key={c.personId}>
                  <PersonLink name={c.name} />
                  {i < people.length - 1 && ", "}
                </span>
              ))}
            </Row>
          ))}
        </dl>
      )}
      <MoreFrom work={work} />
    </Part>
  );
}

/**
 * Where to go next from a work (D-137): more by its authors and more in its city, each with how
 * many images there are in all. Left out where there is nothing beyond this work.
 */
function MoreFrom({ work }: { work: ViewerItem["buildings"][number] }) {
  const counts = useIndexCounts();
  const of = (key: string) => counts.data?.find((f) => f.key === key)?.values ?? [];
  const people = authors(work.credits)
    .map((c) => ({ c, n: of("architects").find((v) => v.id === c.personId)?.count ?? 0 }))
    .filter((x) => x.n > work.assetCount);
  const city = work.city ? of("cities").find((v) => v.label.toLowerCase() === work.city!.toLowerCase()) : undefined;
  const inCity = city && city.count > work.assetCount ? city.count : 0;
  if (!people.length && !inCity) return null;
  return (
    <p className="mt-4 flex flex-wrap items-start gap-x-4 gap-y-1 text-sm text-ink-3">
      {people.length > 0 && (
        <span className="flex flex-wrap items-start gap-x-1.5">
          {strings.viewer.moreBy}
          {people.map(({ c, n }) => (
            <span key={c.personId} className="flex items-start text-ink">
              <PersonLink name={c.name} />
              <Count size="sm" value={n} />
            </span>
          ))}
        </span>
      )}
      {inCity > 0 && (
        <span className="flex items-start gap-x-1.5">
          {strings.viewer.moreIn}
          <span className="flex items-start text-ink">
            <PlaceLink city={work.city} region={work.region} country={work.country} />
            <Count size="sm" value={inCity} />
          </span>
        </span>
      )}
    </p>
  );
}

function SnipActions({ item, snip }: { item: ViewerItem; snip: RegionView }) {
  const browse = useBrowse();
  const element = snip.tags.find((t) => t.facetKey === "elements");
  const padding = () => useUiStore.getState().cropPadding;
  const link = "h-7 text-sm text-ink-2 hover:text-ink";
  return (
    <div className="mt-2 flex flex-wrap gap-x-4">
      {element && (
        <button type="button" className="h-7 text-sm text-brand hover:underline" onClick={() => browse(`element:${quoteValue(element.name)}`, element.name)}>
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
 * The image's colors as a strip, most common first and widest (D-141); each opens the library
 * filtered by its name. Its tones follow as words.
 */
function Palette({ item }: { item: ViewerItem }) {
  const browse = useBrowse();
  const colors = item.dominantColors.map((hex, i) => ({ hex, name: item.colorNames[i] ?? "" }));
  return (
    <Part title={v.colors}>
      <div className="flex h-8 gap-0.5 overflow-hidden rounded-sm">
        {colors.map((c, i) => (
          <button
            key={`${c.hex}-${i}`}
            type="button"
            disabled={!c.name}
            title={c.name ? v.colorOf(c.name, c.hex) : c.hex}
            aria-label={c.name ? v.colorOf(c.name, c.hex) : c.hex}
            onClick={() => browse(`color:${c.name}`, titleCase(c.name))}
            className="al-swatch h-full min-w-3 transition-[flex-grow] duration-[var(--al-dur-fast)] hover:flex-[2_1_0%] focus-visible:flex-[2_1_0%]"
            style={{ background: c.hex, flex: `${colors.length - i + 1} 1 0%` }}
          />
        ))}
      </div>
      {item.tones.length > 0 && (
        <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-2">
          <span className="text-ink-3">{v.tones}</span>
          {item.tones.map((t) => (
            <QueryLink key={t} query={`tone:${t}`} title={titleCase(t)} className="inline-flex items-center gap-1.5">
              <Swatch word={t} />
              {titleCase(t)}
            </QueryLink>
          ))}
        </p>
      )}
    </Part>
  );
}

/**
 * The details of an open image, to read. Every name is a way to everything else with it.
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
  const browse = useBrowse();
  const openCollection = useOpenCollection();
  const openTag = (t: TagRef) => browse(tagQuery(t.name), t.name);
  const photographers = item.credits;
  const tagged = item.directTags.length + item.inheritedTags.length > 0;
  return (
    <div className="flex min-h-full flex-col pb-10 text-ink">
      <WorkPart item={item} snip={selected} />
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
                <PersonLink name={c.name} field="photographer" />
              </Row>
            ))}
          </dl>
        </Part>
      )}
      {item.collections.length > 0 && (
        <Part title={v.collections}>
          <div className="flex flex-wrap gap-1.5">
            {item.collections.map((c) => (
              <Chip key={c.id} label={c.name} onClick={() => openCollection(c.id)} />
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
      {item.dominantColors.length > 0 && <Palette item={item} />}
      <div className="mt-auto pt-10">
        <FileSection item={item} />
      </div>
    </div>
  );
}
