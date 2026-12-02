import { kindLabel } from "@/lib/works";
import { useFirstImage } from "@/components/PageHero";
import { useExecute } from "@/ipc/queries";
import { Thumb } from "@/components/grid/Thumb";
import { Dialog } from "@/components/ui/dialog";
import { PersonEditor } from "@/screens/settings/Manage";
import { PersonLink, WorkLink } from "@/components/Links";
import { Count } from "@/components/ui/count";
import { WorkFacts } from "./WorkFacts";
import { QueryLink } from "@/components/Links";
import { titleCase } from "@/lib/titleCase";
import { IconArrow } from "@/components/icons";
import { cardName } from "@/lib/names";
import { useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useFacetCounts, useFacets, usePerson, useProject, useProjects, useTags } from "@/ipc/queries";
import { imageUrls } from "@/ipc/images";
import type { FacetValueCount, ProjectInfo } from "@/ipc/types";
import { useCards } from "@/components/grid/useCards";
import { useSearch } from "@/ipc/queries";
import { cn } from "@/lib/utils";
import { strings } from "@/strings";
import { Segmented } from "@/components/ui/controls";
import { Button } from "@/components/ui/button";
import { quoteValue } from "@/lib/queryText";
import { BrowseScreen, EmptyState } from "./BrowseScreen";
import { WorkEditor } from "@/components/edit/WorkEditor";

const quote = quoteValue;

/** A row of chips: label + count, click to filter. */
export function Chips({ values, active, onPick, max = 14 }: { values: FacetValueCount[]; active?: string | null; onPick: (v: FacetValueCount | null) => void; max?: number }) {
  if (!values.length) return null;
  return (
    <div className="mt-3 flex flex-wrap gap-1.5">
      {values.slice(0, max).map((v) => (
        <button
          key={v.id}
          type="button"
          aria-pressed={active === v.id}
          onClick={() => onPick(active === v.id ? null : v)}
          className={cn(
            "inline-flex h-7 items-center gap-2 rounded-full border px-3 text-sm transition-colors duration-[var(--al-dur-fast)]",
            active === v.id ? "border-brand bg-brand-tint text-ink" : "border-line-strong text-ink hover:border-ink",
          )}
        >
          <span className="text-xs">{v.label}</span>
          <Count size="sm" value={v.count} className="ml-0" />
        </button>
      ))}
    </div>
  );
}

/** The work's images to pick its banner from; the one in use is ringed. */
function BannerPicker({ work, assetIds, open, onOpenChange }: { work: ProjectInfo; assetIds: string[]; open: boolean; onOpenChange: (open: boolean) => void }) {
  const execute = useExecute();
  const cards = useCards("a".repeat(assetIds.length), assetIds);
  const current = work.heroAssetId ?? assetIds[0] ?? null;
  const set = (assetId: string | null) => execute.mutate({ type: "setHeroAsset", projectId: work.id, assetId }, { onSuccess: () => onOpenChange(false) });
  const s = strings.entities.banner;
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={s.title} description={s.hint(work.name)} className="max-w-3xl">
      <ul className="al-scroll grid max-h-[60vh] grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3 p-1">
        {cards.map((c) => (
          <li key={c.id}>
            <button
              type="button"
              aria-label={s.use(cardName(c))}
              aria-pressed={c.assetId === current}
              onClick={() => set(c.assetId)}
              className={cn("al-tile al-tile-frame block aspect-[4/3] w-full overflow-hidden rounded-md bg-skeleton", c.assetId === current && "ring-2 ring-brand ring-offset-2 ring-offset-[var(--al-canvas)]")}
            >
              {c.width > 0 && <Thumb src={imageUrls.thumb(c.assetId, c.contentHash, 512)} alt="" className="h-full w-full" />}
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" onClick={() => onOpenChange(false)}>
          {strings.collections.cancel}
        </Button>
        {work.heroAssetId && <Button onClick={() => set(null)}>{s.first}</Button>}
      </div>
    </Dialog>
  );
}

// ---- Building -------------------------------------------------------------------------------

export function BuildingScreen({ id }: { id: string }) {
  const p = useProject(id);
  const [tab, setTab] = useState<"all" | "photo" | "drawing">("all");
  const [element, setElement] = useState<FacetValueCount | null>(null);
  const [editing, setEditing] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const base = `building:${id}`;
  const counts = useFacetCounts(base);
  const first = useSearch({ query: base, mode: "fullImages" });
  const elements = counts.data?.find((f) => f.key === "elements")?.values.filter((v) => v.parentId) ?? [];
  if (p.isError) return <EmptyState title={strings.errors.notFound("work")} />;
  if (!p.data) return null;
  const b = p.data;
  const query = [base, tab === "photo" ? "media:photograph" : tab === "drawing" ? "media:drawing" : "", element ? element.clause : ""].filter(Boolean).join(" ");
  return (
    <BrowseScreen
      query={query}
      title={b.name}
      sidebar={false}
      onQueryChange={() => {}}
      hero={{
        assetId: b.heroAssetId ?? first.data?.assetIds[0] ?? null,
        // What the work is, over its name, as the details panel has it.
        kind: (
          <QueryLink query={`kind:"${b.kind}"`} title={kindLabel(b.kind)}>
            {titleCase(kindLabel(b.kind))}
          </QueryLink>
        ),
        onChangeImage: () => setChoosing(true),
        changeLabel: strings.entities.banner.change,
      }}
      children={
        <>
          <Button variant="secondary" className="shrink-0" onClick={() => setEditing(true)}>
            {strings.workEditor.open}
          </Button>
          {editing && <WorkEditor key={b.id} work={b} open={editing} onOpenChange={setEditing} />}
          {choosing && <BannerPicker work={b} assetIds={first.data?.assetIds ?? []} open={choosing} onOpenChange={setChoosing} />}
        </>
      }
      below={
        <>
          <WorkFacts work={b} />
          <div className="mt-7 flex flex-wrap items-center gap-6">
            <Segmented<"all" | "photo" | "drawing">
              label="Images"
              value={tab}
              onChange={setTab}
              options={[
                { value: "all", label: strings.entities.all },
                { value: "photo", label: strings.entities.photographs },
                { value: "drawing", label: strings.entities.drawings },
              ]}
            />
          </div>
          <Chips values={elements} active={element?.id} onPick={setElement} />
        </>
      }
    />
  );
}

// ---- Person (architect, photographer) -------------------------------------------------------

export function PersonScreen({ id }: { id: string }) {
  const p = usePerson(id);
  const projects = useProjects();
  const [element, setElement] = useState<FacetValueCount | null>(null);
  const [editingPerson, setEditingPerson] = useState(false);
  const photographer = p.data?.professions.includes("photographer") && !p.data.professions.includes("architect");
  const base = photographer ? `photographer:${id}` : `architect:${id}`;
  const counts = useFacetCounts(base);
  const buildings: ProjectInfo[] = useMemo(() => (projects.data ?? []).filter((b) => b.credits.some((c) => c.personId === id || p.data?.firms.some((f) => f.id === c.personId))), [projects.data, id, p.data]);
  const elements = counts.data?.find((f) => f.key === "elements")?.values.filter((v) => v.parentId) ?? [];
  const photographers = counts.data?.find((f) => f.key === "photographers")?.values ?? [];
  // Their page opens on a work of theirs: one with a banner chosen, or their first image.
  const firstImage = useFirstImage(base);
  // Failing those, the first image of their first work.
  const firstWorkImage = useFirstImage(buildings[0] ? `building:${buildings[0].id}` : "");
  const heroImage = buildings.find((b) => b.heroAssetId)?.heroAssetId ?? firstImage ?? firstWorkImage;
  if (p.isError) return <EmptyState title={strings.errors.notFound("person")} />;
  if (!p.data) return null;
  const person = p.data;
  const years = person.birthYear ? `${person.birthYear}–${person.deathYear ?? ""}` : null;
  const facts = [years, person.country, ...person.firms.map((f) => f.name), ...person.members.map((m) => m.name)].filter(Boolean).join(" / ");
  return (
    <BrowseScreen
      query={[base, element?.clause].filter(Boolean).join(" ")}
      title={person.name}
      facts={facts}
      hero={{ assetId: heroImage, kind: person.kind === "firm" ? strings.entities.kinds.firm : photographer ? strings.entities.kinds.photographer : strings.entities.kinds.architect }}
      children={
        <>
          <Button variant="secondary" className="shrink-0" onClick={() => setEditingPerson(true)}>
            {strings.manage.editPerson}
          </Button>
          {editingPerson && <PersonEditor key={person.id} person={person} works={buildings.length} onClose={() => setEditingPerson(false)} />}
        </>
      }
      sidebar={false}
      onQueryChange={() => {}}
      groupDefault={photographer ? "building" : undefined}
      below={
        <>
          {buildings.length > 0 && (
            <div className="mt-4">
              <h2 className="mb-2 text-2xs font-medium text-ink-3">{titleCase(strings.entities.buildings)}</h2>
              <div className="flex flex-wrap gap-x-5 gap-y-1">
                {buildings.map((b) => (
                  <span key={b.id} className="inline-flex items-start text-base">
                    <WorkLink id={b.id} name={b.name} />
                    {b.assetCount > 0 && <Count size="sm" value={b.assetCount} />}
                  </span>
                ))}
              </div>
            </div>
          )}
          {elements.length > 0 && (
            <>
              <h2 className="mt-4 text-2xs font-medium text-ink-3">{titleCase(strings.entities.snipsByElement)}</h2>
              <Chips values={elements} active={element?.id} onPick={setElement} />
            </>
          )}
          {!photographer && photographers.length > 0 && (
            <p className="mt-3 text-2xs text-ink-3">
              {strings.entities.photographedBy}:{" "}
              {photographers.map((x, i) => (
                <span key={x.id}>
                  {i > 0 && ", "}
                  <QueryLink query={x.clause} title={x.label}>
                    {x.label}
                  </QueryLink>
                </span>
              ))}
            </p>
          )}
          {person.note && <p className="mt-3 max-w-2xl text-sm text-ink-2">{person.note}</p>}
        </>
      }
    />
  );
}

// ---- Tag ------------------------------------------------------------------------------------

export function TagScreen({ id }: { id: string }) {
  const tags = useTags();
  const facets = useFacets();
  const navigate = useNavigate();
  const tag = tags.data?.find((t) => t.id === id);
  const heroImage = useFirstImage(`tag:${id}`);
  if (tags.isPending) return null;
  if (!tag) return <EmptyState title={strings.errors.notFound("tag")} />;
  const parent = tags.data?.find((t) => t.id === tag.parentId);
  const children = (tags.data ?? []).filter((t) => t.parentId === id);
  const go = (tid: string) => void navigate({ to: "/tag/$id", params: { id: tid } });
  return (
    <BrowseScreen
      query={`tag:${id}`}
      title={tag.name}
      layoutId={`index-${tag.name}`}
      // What it is: the facet it belongs to, as a work's page says what the work is.
      hero={{ assetId: heroImage, kind: facets.data?.find((f) => f.key === tag.facetKey)?.name ?? tag.facetKey }}
      facts={tag.aliases.join(" / ")}
      below={
        <>
          {tag.description && <p className="mt-3 max-w-2xl text-md text-ink-2">{tag.description}</p>}
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            {parent && (
              <button type="button" className="flex items-center gap-1 text-xs text-ink-2 hover:text-brand" onClick={() => go(parent.id)}>
                <IconArrow dir="up" />
                {parent.name}
              </button>
            )}
            {children.map((c) => (
              <button key={c.id} type="button" className="text-xs text-ink hover:text-brand" onClick={() => go(c.id)}>
                {c.name}
              </button>
            ))}
          </div>
        </>
      }
    />
  );
}

// ---- City, country --------------------------------------------------------------------------

export function PlaceScreen({ kind, name }: { kind: "city" | "country"; name: string }) {
  const projects = useProjects();
  const here = (projects.data ?? []).filter((p) => (kind === "city" ? p.city : p.country)?.toLowerCase() === name.toLowerCase());
  // It opens on a work that stands there: one with a banner chosen, or the first image.
  const firstImage = useFirstImage(`${kind}:${quote(name)}`);
  const heroImage = here.find((p) => p.heroAssetId)?.heroAssetId ?? firstImage;
  return (
    <BrowseScreen
      query={`${kind}:${quote(name)}`}
      title={name}
      hero={{ assetId: heroImage, kind: kind === "city" ? strings.entities.kinds.city : strings.entities.kinds.country }}
      facts={kind === "city" ? [here.find((p) => p.region)?.region, here.find((p) => p.country)?.country].filter(Boolean).join(", ") : ""}
      below={
        here.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-x-5 gap-y-1">
            {here.map((b) => (
              <span key={b.id} className="inline-flex items-baseline gap-1.5 text-base">
                <WorkLink id={b.id} name={b.name} />
                {b.credits[0] && <PersonLink id={b.credits[0].personId} name={b.credits[0].name} className="text-2xs text-ink-3" />}
              </span>
            ))}
          </div>
        )
      }
    />
  );
}
