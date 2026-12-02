import type { ProjectInfo } from "@/ipc/types";
import { useNavigate } from "@tanstack/react-router";
import { Chip } from "@/components/edit/shared";
import { yearLabel } from "@/lib/works";
import { strings } from "@/strings";
import { LocationLinks, PersonLink, QueryLink } from "@/components/Links";
import { groupCredits } from "@/components/team/TeamEditor";

/** One fact about the work: what it is called on the left, the fact on the right. */
function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid break-inside-avoid grid-cols-[9rem_minmax(0,1fr)] gap-3 py-1 text-base">
      <dt className="text-ink-3">{label}</dt>
      <dd className="min-w-0 text-ink [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

/**
 * What is known about a work, set out the way the details panel beside an image sets it out:
 * where it stands, then, set apart, when it opened and who it is by, role after role. Every
 * value is a way to everything else with it. Its tags follow as chips, then its website and note.
 */
export function WorkFacts({ work }: { work: ProjectInfo }) {
  const s = strings.info;
  const year = work.yearStart && work.yearEnd && work.yearStart !== work.yearEnd ? `${work.yearStart}–${work.yearEnd}` : (work.yearEnd ?? work.yearStart);
  const roles = groupCredits(work.credits);
  const tags = work.tags.filter((t) => t.facetKey === "types" || t.facetKey === "materiality" || t.facetKey === "styles");
  const placed = !!(work.city || work.region || work.country);
  const navigate = useNavigate();
  return (
    <div className="mt-5 max-w-4xl">
      {placed && (
        <dl>
          <Row label={s.location}>
            <LocationLinks city={work.city} region={work.region} country={work.country} />
          </Row>
        </dl>
      )}
      {(year || roles.length > 0) && (
        <dl className="mt-3 gap-x-16 @[760px]:columns-2">
          {year && (
            <Row label={yearLabel(work.kind)}>
              <QueryLink query={`year:${work.yearEnd ?? work.yearStart}`} title={String(year)} className="tabular">
                {year}
              </QueryLink>
            </Row>
          )}
          {roles.map((g) => (
            <Row key={g.role} label={g.label}>
              {g.people.map((c, i) => (
                <span key={c.personId}>
                  <PersonLink id={c.personId} name={c.name} />
                  {i < g.people.length - 1 && ", "}
                </span>
              ))}
            </Row>
          ))}
        </dl>
      )}
      {tags.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-1.5">
          {tags.map((t) => (
            <Chip key={t.id} label={t.name} onClick={() => void navigate({ to: "/browse", search: { q: `tag:"${t.name}"`, title: t.name } })} />
          ))}
        </div>
      )}
      {(work.note || work.website) && (
        <p className="mt-4 flex max-w-3xl flex-wrap gap-x-4 gap-y-1 text-sm text-ink-2">
          {work.note && <span>{work.note}</span>}
          {work.website && <span className="text-ink-3 select-text">{work.website}</span>}
        </p>
      )}
    </div>
  );
}
