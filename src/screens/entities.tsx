import { kindLabel } from "@/lib/works";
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
import { TeamEditor, groupCredits, leadArchitects } from "@/components/team/TeamEditor";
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
          <span className="tabular text-xs text-ink-3">{v.count}</span>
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
      className="mb-6 block h-[200px] w-full overflow-hidden rounded-lg bg-skeleton"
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
  const architects = leadArchitects(b.credits);
  const types = b.tags.filter((t) => t.facetKey === "types");
  const chips = b.tags.filter((t) => t.facetKey === "materiality" || t.facetKey === "styles");
  const query = [base, tab === "photo" ? "media:photograph" : tab === "drawing" ? "media:drawing" : "", element ? element.clause : ""].filter(Boolean).join(" ");
  const facts = (
    <span className="flex flex-wrap gap-x-1">
      {architects.map((a, i) => (
        <PersonLink key={a.personId} id={a.personId} name={a.name} last={i === architects.length - 1} />
      ))}
      {[b.kind !== "building" ? kindLabel(b.kind) : null, b.yearStart && b.yearEnd && b.yearStart !== b.yearEnd ? `${b.yearStart}–${b.yearEnd}` : (b.yearEnd ?? b.yearStart), [b.city, b.country].filter(Boolean).join(", "), types.map((t) => t.name).join(", "), b.status?.replace("_", " ")]
        .filter(Boolean)
        .map((x) => (
          <span key={String(x)}> / {x}</span>
        ))}
    </span>
  );
  return (
    <BrowseScreen
      query={query}
      title={b.name}
      facts={facts}
      sidebar={false}
      onQueryChange={() => {}}
      lead={<Hero assetId={b.heroAssetId ?? first.data?.assetIds[0] ?? null} />}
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
          {chips.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {chips.map((t) => (
                <span key={t.id} className="rounded-full border border-line px-2.5 py-1 text-2xs text-ink-2">
                  {t.name}
                </span>
              ))}
            </div>
          )}
          {(b.note || b.website || b.lat != null) && (
            <p className="mt-4 flex max-w-3xl flex-wrap gap-x-4 gap-y-1 text-sm text-ink-2">
              {b.note && <span>{b.note}</span>}
              {b.website && <span className="text-ink-3">{b.website}</span>}
              {b.lat != null && b.lon != null && <span className="tabular text-ink-3">{b.lat.toFixed(4)}, {b.lon.toFixed(4)}</span>}
            </p>
          )}
          <TeamBlock project={b} />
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

function PersonLink({ id, name, last, plain = false }: { id: string; name: string; last: boolean; plain?: boolean }) {
  const navigate = useNavigate();
  return (
    <span>
      <button type="button" className={cn("rounded-xs hover:text-brand", !plain && "")} onClick={() => void navigate({ to: "/person/$id", params: { id } })}>
        {name}
      </button>
      {!last && ", "}
    </span>
  );
}

/** The project team as a typographic list: role on the left, people on the right. */
function TeamBlock({ project }: { project: ProjectInfo }) {
  const t = strings.team;
  const [editing, setEditing] = useState(false);
  const [all, setAll] = useState(false);
  const groups = groupCredits(project.credits);
  const LIMIT = 6;
  const shown = all ? groups : groups.slice(0, LIMIT);
  return (
    <section aria-labelledby="team-heading" className="@container mt-6 border-t border-line pt-4">
      <div className="flex items-baseline gap-4">
        <h2 id="team-heading" className="text-2xs font-medium text-ink-2">
          {titleCase(t.heading)}
        </h2>
        <Button variant="plain" className="h-auto rounded-xs px-0 text-2xs" onClick={() => setEditing(true)}>
          {groups.length ? t.edit : t.add}
        </Button>
      </div>
      {groups.length === 0 ? (
        <p className="mt-2 text-sm text-ink-3">{t.emptyHint}</p>
      ) : (
        // Role on the left, people on the right; two columns of pairs once the page is wide enough.
        <dl className="mt-3 max-w-4xl gap-x-16 @[720px]:columns-2">
          {shown.map((g) => (
            <div key={g.role} className="grid break-inside-avoid grid-cols-[11.5rem_minmax(0,1fr)] items-baseline gap-x-4 py-1">
              <dt className="text-2xs text-ink-3">{g.label}</dt>
              <dd className="text-sm text-ink">
                {g.people.map((c, i) => (
                  <PersonLink key={c.personId} id={c.personId} name={c.name} last={i === g.people.length - 1} plain />
                ))}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {groups.length > LIMIT && (
        <Button variant="plain" className="mt-2.5 h-auto rounded-xs px-0 text-2xs" onClick={() => setAll((a) => !a)}>
          {all ? t.showLess : t.showAll(groups.length)}
        </Button>
      )}
      <TeamEditor project={project} open={editing} onOpenChange={setEditing} />
    </section>
  );
}

// ---- Person (architect, photographer) -------------------------------------------------------

export function PersonScreen({ id }: { id: string }) {
  const p = usePerson(id);
  const projects = useProjects();
  const navigate = useNavigate();
  const [element, setElement] = useState<FacetValueCount | null>(null);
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
                  <button key={b.id} type="button" className="text-left text-base hover:text-brand" onClick={() => void navigate({ to: "/building/$id", params: { id: b.id } })}>
                    {b.name}
                    <span className="tabular ml-1.5 text-xs text-ink-3">{b.assetCount || ""}</span>
                  </button>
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
              {strings.entities.photographedBy}: {photographers.map((x) => x.label).join(", ")}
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
  const navigate = useNavigate();
  const here = (projects.data ?? []).filter((p) => (kind === "city" ? p.city : p.country)?.toLowerCase() === name.toLowerCase());
  return (
    <BrowseScreen
      query={`${kind}:${quote(name)}`}
      title={name}
      facts={kind === "city" ? here[0]?.country ?? "" : ""}
      below={
        here.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-x-5 gap-y-1">
            {here.map((b) => (
              <button key={b.id} type="button" className="text-left text-base hover:text-brand" onClick={() => void navigate({ to: "/building/$id", params: { id: b.id } })}>
                {b.name}
                <span className="ml-1.5 text-2xs text-ink-3">{b.credits[0]?.name}</span>
              </button>
            ))}
          </div>
        )
      }
    />
  );
}
