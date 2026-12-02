import { kindLabel } from "@/lib/works";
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
import { useFacetCounts, usePerson, useProject, useProjects, useTags } from "@/ipc/queries";
import { imageUrls } from "@/ipc/images";
import type { FacetValueCount, ProjectInfo } from "@/ipc/types";
import { useCards } from "@/components/grid/useCards";
import { useSearch } from "@/ipc/queries";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/state/ui";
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

function Hero({ assetId }: { assetId: string | null }) {
  const cards = useCards(assetId ? "a" : "", assetId ? [assetId] : []);
  const c = cards[0];
  if (!c) return null;
  return (
    <button
      type="button"
      className="al-tile al-tile-frame mb-6 block h-[200px] w-full overflow-hidden rounded-lg bg-skeleton"
      onClick={() => useUiStore.getState().set({ viewer: { assetId: c.assetId, regionId: null, from: "grid" } })}
      aria-label={cardName(c)}
    >
      <img src={imageUrls.preview(c.assetId, c.contentHash).split("#")[0]} alt="" className="h-full w-full object-cover" />
    </button>
  );
}

// ---- Building -------------------------------------------------------------------------------

export function BuildingScreen({ id }: { id: string }) {
  const p = useProject(id);
  const [tab, setTab] = useState<"all" | "photo" | "drawing">("all");
  const [element, setElement] = useState<FacetValueCount | null>(null);
  const [editing, setEditing] = useState(false);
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
      lead={
        <>
          <Hero assetId={b.heroAssetId ?? first.data?.assetIds[0] ?? null} />
          {/* What the work is, over its name, as the details panel has it. */}
          <QueryLink query={`kind:"${b.kind}"`} title={kindLabel(b.kind)} className="mb-1 block font-display text-md font-bold text-ink">
            {titleCase(kindLabel(b.kind))}
          </QueryLink>
        </>
      }
      children={
        <>
          <Button variant="secondary" className="shrink-0" onClick={() => setEditing(true)}>
            {strings.workEditor.open}
          </Button>
          {editing && <WorkEditor key={b.id} work={b} open={editing} onOpenChange={setEditing} />}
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
  const navigate = useNavigate();
  const tag = tags.data?.find((t) => t.id === id);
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
      facts={[tag.facetKey, ...tag.aliases].join(" / ")}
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
  return (
    <BrowseScreen
      query={`${kind}:${quote(name)}`}
      title={name}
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
