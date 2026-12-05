// What the library is filtered to, when it is one work or one person: the facts a page of its own
// would have led with, in one line under the title (D-137). The filtered library is the page (D-119).
import { useNavigate } from "@tanstack/react-router";
import { Fragment } from "react";
import type { PersonInfo, ProjectInfo } from "@/ipc/types";
import { usePeople, useProjects } from "@/ipc/queries";
import { partsOf } from "@/lib/queryText";
import { authors, kindLabel } from "@/lib/works";
import { strings } from "@/strings";
import { LocationLinks, PersonLink, personQuery } from "@/components/Links";
import { IconPin } from "@/components/icons";

const s = strings.subject;

/** The one work or person a query is exactly: `building:"Kolumba"`, `architect:"Peter Zumthor"`. */
export function useSubject(query: string): { work?: ProjectInfo; person?: PersonInfo } {
  const projects = useProjects();
  const people = usePeople();
  const parts = partsOf(query);
  const only = parts.length === 1 && !parts[0]!.negated && parts[0]!.groups.length === 1 && parts[0]!.groups[0]!.length === 1 ? parts[0]! : null;
  const value = only?.groups[0]![0]!.toLowerCase();
  if (!only || !value) return {};
  if (only.field === "building") return { work: projects.data?.find((p) => p.name.toLowerCase() === value) };
  if (only.field === "architect" || only.field === "photographer") return { person: people.data?.find((p) => p.name.toLowerCase() === value) };
  return {};
}

/** A list of names, each a link to the library filtered by them, joined with commas. */
function Names({ names }: { names: { id: string; name: string }[] }) {
  return (
    <>
      {names.map((n, i) => (
        <Fragment key={n.id}>
          <PersonLink name={n.name} />
          {i < names.length - 1 && ", "}
        </Fragment>
      ))}
    </>
  );
}

const Sep = () => <span className="mx-2 text-ink-4">/</span>;

export function SubjectFacts({ query }: { query: string }) {
  const { work, person } = useSubject(query);
  const navigate = useNavigate();
  if (work) {
    const year = work.yearStart && work.yearEnd && work.yearStart !== work.yearEnd ? `${work.yearStart}–${work.yearEnd}` : (work.yearEnd ?? work.yearStart);
    const by = authors(work.credits).map((c) => ({ id: c.personId, name: c.name }));
    const located = work.lat != null && work.lon != null;
    return (
      <p className="mt-3 flex flex-wrap items-baseline text-sm text-ink-2">
        <span>{kindLabel(work.kind)}</span>
        {year && (
          <>
            <Sep />
            <span className="tabular">{year}</span>
          </>
        )}
        {(work.city || work.country) && (
          <>
            <Sep />
            <span>
              <LocationLinks city={work.city} region={work.region} country={work.country} />
            </span>
          </>
        )}
        {by.length > 0 && (
          <>
            <Sep />
            <span>
              {s.by} <Names names={by} />
            </span>
          </>
        )}
        {located && (
          <>
            <Sep />
            <button type="button" onClick={() => void navigate({ to: "/map", search: { work: work.id } })} className="inline-flex items-center gap-1 self-center rounded-xs hover:text-brand [&_svg]:size-3.5">
              <IconPin />
              {s.onMap}
            </button>
          </>
        )}
      </p>
    );
  }
  if (person) {
    const life = person.birthYear ? `${person.birthYear}${person.deathYear ? `–${person.deathYear}` : ""}` : null;
    const bits = [person.kind === "firm" ? s.firm : null, person.country, life].filter(Boolean) as string[];
    return (
      <p className="mt-3 flex flex-wrap items-baseline text-sm text-ink-2">
        {bits.map((b, i) => (
          <Fragment key={b}>
            {i > 0 && <Sep />}
            <span>{b}</span>
          </Fragment>
        ))}
        {person.members.length > 0 && (
          <>
            {bits.length > 0 && <Sep />}
            <span>
              {s.members} <Names names={person.members} />
            </span>
          </>
        )}
        {person.firms.length > 0 && (
          <>
            {(bits.length > 0 || person.members.length > 0) && <Sep />}
            <span>
              {s.memberOf} <Names names={person.firms} />
            </span>
          </>
        )}
        <>
          {(bits.length > 0 || person.members.length > 0 || person.firms.length > 0) && <Sep />}
          <button type="button" onClick={() => void navigate({ to: "/timeline", search: { q: personQuery(person.name) } })} className="rounded-xs hover:text-brand">
            {strings.timeline.open}
          </button>
        </>
      </p>
    );
  }
  return null;
}
