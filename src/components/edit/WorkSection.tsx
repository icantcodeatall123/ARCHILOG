import { useMemo, useState } from "react";
import { PersonLink, WorkLink } from "@/components/Links";
import { usePlaceText } from "@/lib/useCityLabel";
import type { CreditRole, Domain, EditState, ProjectInfo, TagInfo, WorkCandidate } from "@/ipc/types";
import { LookupButton, LookupResults, creditsFor, readCandidate, suggestTypes, useWorkLookup } from "./WorkLookup";
import { useExecute, usePeople, useProjects, useTags } from "@/ipc/queries";
import { scoreAll } from "@/lib/fuzzy";
import { cn } from "@/lib/utils";
import { AUTHOR_ROLES, DEFAULT_KIND, WORK_KINDS, authors, defaultRole, foldKind, kindIn, kindLabel, workFacts, workPlace } from "@/lib/works";
import { scopeOf } from "@/lib/scope";
import { useUiStore } from "@/state/ui";
import { useRecent } from "@/state/recent";
import { strings } from "@/strings";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/controls";
import { Tooltip } from "@/components/ui/tooltip";
import { IconClose } from "@/components/icons";
import { GoldSeal } from "@/components/ui/medal";
import { TagPicker } from "@/components/tagging/TagPicker";
import { roleLabel } from "@/components/team/TeamEditor";
import { PlaceFields, placeInput, placeOf, type Place } from "./PlaceFields";
import { ArtFields, DomainField, artInput, artLabelOf, type ArtLabel } from "./ArtFields";
import { WorkEditor } from "./WorkEditor";
import { AddButton, Chip, Inline, Section } from "./shared";

const e = strings.edit;
const s = strings.tagging;

/** The kinds on offer: the common ones, then any other kind the library already uses. */
function useKinds(domain: Domain, current?: string): string[] {
  const projects = useProjects();
  return useMemo(() => {
    const used = new Set((projects.data ?? []).filter((p) => p.domain === domain).map((p) => p.kind));
    if (current) used.add(current);
    return [...WORK_KINDS[domain], ...[...used].filter((k) => !WORK_KINDS[domain].includes(k)).sort()];
  }, [projects.data, domain, current]);
}

const OTHER = "__other__";

/** What the work is. The list is a start, not a limit: "Something else" takes any word. */
export function KindSelect({ value, domain, onChange, label, size = "sm", className }: { value: string; domain: Domain; onChange: (kind: string) => void; label: string; size?: "sm" | "md"; className?: string }) {
  const kinds = useKinds(domain, value);
  const [custom, setCustom] = useState<string | null>(null);
  if (custom !== null) {
    const commit = () => {
      const kind = foldKind(custom);
      setCustom(null);
      if (kind && kind !== value) onChange(kind);
    };
    return (
      <Input
        autoFocus
        value={custom}
        placeholder={s.kindCustom}
        aria-label={s.kindCustom}
        maxLength={40}
        className={cn(size === "sm" && "h-7 px-2.5 text-sm", className)}
        onChange={(ev) => setCustom(ev.target.value)}
        onBlur={commit}
        onKeyDown={(ev) => {
          if (ev.key === "Enter") {
            ev.preventDefault();
            commit();
          } else if (ev.key === "Escape") {
            ev.stopPropagation();
            setCustom(null);
          }
        }}
      />
    );
  }
  const pick = (v: string) => (v === OTHER ? setCustom("") : onChange(v));
  const options = (
    <>
      {kinds.map((k) => (
        <option key={k} value={k}>
          {kindLabel(k)}
        </option>
      ))}
      <option value={OTHER}>{s.kindOther}</option>
    </>
  );
  return (
    <Select size={size} aria-label={label} wrapperClassName={className} value={value} onChange={(ev) => pick(ev.target.value)}>
      {options}
    </Select>
  );
}

function AuthorRoleOptions() {
  return AUTHOR_ROLES.map((r) => (
    <option key={r} value={r}>
      {roleLabel(r)}
    </option>
  ));
}

/**
 * A new work. Nothing but the name is needed. Look up asks Wikidata (online) about the name and
 * fills in what it knows.
 */
function WorkForm({ name, domain: startsAs, onCancel, onCreated }: { name: string; domain: Domain; onCancel: () => void; onCreated: (projectId: string) => void }) {
  const people = usePeople();
  const execute = useExecute();
  const l = strings.lookup;
  const [form, setForm] = useState({ name, kind: DEFAULT_KIND[startsAs], by: "", year: "" });
  const [domain, setDomain] = useState(startsAs);
  const [artLabel, setArtLabel] = useState<ArtLabel>(artLabelOf());
  const art = domain === "art";
  const [place, setPlace] = useState<Place>({ country: "", region: "", city: "" });
  // More than one author (a found work can have several); the first is in By.
  const [others, setOthers] = useState<string[]>([]);
  const [coords, setCoords] = useState<{ lat: number; lon: number } | null>(null);
  const { lookup, run: runLookup, close: closeLookup } = useWorkLookup();
  const tags = useTags();
  const [types, setTypes] = useState<TagInfo[]>([]);
  const [filled, setFilled] = useState(false);
  const [busy, setBusy] = useState(false);
  // The role follows the kind (a sculpture is by an artist) until it is picked by hand.
  const [role, setRole] = useState<CreditRole | null>(null);
  const byRole = role ?? defaultRole(form.kind);

  const use = (c: WorkCandidate) => {
    const { domain: half, kind, by, role: found } = readCandidate(c, domain);
    setDomain(half);
    setForm({ name: c.name, kind, by: by[0] ?? form.by, year: c.year ? String(c.year) : form.year });
    setOthers(by.slice(1, 4));
    setRole(found);
    setPlace(placeOf({ country: c.country, region: c.state, city: c.city }));
    setCoords(c.lat != null && c.lon != null ? { lat: c.lat, lon: c.lon } : null);
    setTypes(suggestTypes(c.types, tags.data ?? []));
    closeLookup();
    setFilled(true);
  };

  const create = async () => {
    const title = form.name.trim();
    if (!title || busy) return;
    setBusy(true);
    try {
      const credits = await creditsFor([form.by, ...others], byRole, people.data ?? [], execute);
      const r = await execute.mutateAsync({
        type: "createProject",
        input: { name: title, kind: form.kind, yearEnd: /^\d{1,4}$/.test(form.year.trim()) ? Number(form.year.trim()) : null, ...placeInput(place), lat: coords?.lat ?? null, lon: coords?.lon ?? null, ...artInput(domain, artLabel) },
        credits,
      });
      const id = r.created[0];
      if (id && types.length) await execute.mutateAsync({ type: "addTags", targets: [{ kind: "project", id }], tagIds: types.map((t) => t.id) });
      if (id) onCreated(id);
    } catch {
      // The toast from useExecute already says what went wrong.
    } finally {
      setBusy(false);
    }
  };

  const field = (k: "name" | "by" | "year", label: string, extra?: React.InputHTMLAttributes<HTMLInputElement>) => (
    <label className="block min-w-0">
      <span className="text-2xs text-ink-3">{label}</span>
      <Input className="mt-1" value={form[k]} onChange={(ev) => setForm({ ...form, [k]: ev.target.value })} spellCheck={false} {...extra} />
    </label>
  );
  return (
    <form
      className="grid grid-cols-2 gap-x-3 gap-y-3 p-4"
      onSubmit={(ev) => {
        ev.preventDefault();
        void create();
      }}
      onKeyDown={(ev) => {
        if (ev.key === "Escape") {
          ev.stopPropagation();
          if (lookup) closeLookup();
          else onCancel();
        }
      }}
    >
      <DomainField
        value={domain}
        onChange={(d) => {
          setDomain(d);
          setForm({ ...form, kind: kindIn(d, form.kind) });
        }}
      />
      {/* A building is told from its namesakes by its place, which the lookup uses; art by its maker. */}
      {!art && <PlaceFields value={place} onChange={setPlace} autoFocus />}
      <div className="col-span-2 flex items-end gap-2">
        <div className="min-w-0 flex-1">{field("name", s.buildingName, { required: true, autoFocus: art })}</div>
        <LookupButton name={form.name} busy={lookup?.status === "busy"} onClick={() => runLookup(form.name, place)} />
      </div>
      {lookup && <LookupResults state={lookup} onUse={use} onClose={closeLookup} />}
      {filled && !lookup && <p className="col-span-2 -mt-1 text-xs text-ink-3">{l.filled}</p>}
      {types.length > 0 && !lookup && (
        <div className="col-span-2 flex flex-wrap items-center gap-1.5">
          <span className="text-2xs text-ink-3">{l.types}</span>
          {types.map((t) => (
            <Chip key={t.id} label={t.name} removeLabel={l.removeType(t.name)} onRemove={() => setTypes((xs) => xs.filter((x) => x.id !== t.id))} />
          ))}
        </div>
      )}
      <label className="block min-w-0">
        <span className="text-2xs text-ink-3">{s.kind}</span>
        <KindSelect size="md" className="mt-1 w-full" label={s.kind} domain={domain} value={form.kind} onChange={(kind) => setForm({ ...form, kind })} />
      </label>
      {field("year", s.year, { inputMode: "numeric", pattern: "\\d{1,4}" })}
      <div className="col-span-2">
        {field("by", s.by, { list: "archilog-people", placeholder: s.byPlaceholder })}
        <datalist id="archilog-people">
          {(people.data ?? []).map((p) => (
            <option key={p.id} value={p.name} />
          ))}
        </datalist>
        {others.length > 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <span className="text-2xs text-ink-3">{l.alsoBy}</span>
            {others.map((o) => (
              <Chip key={o} label={o} removeLabel={l.removeAlso(o)} onRemove={() => setOthers((xs) => xs.filter((x) => x !== o))} />
            ))}
          </div>
        )}
      </div>
      <label className="col-span-2 block">
        <span className="text-2xs text-ink-3">{s.byRole}</span>
        <Select wrapperClassName="mt-1 w-full" aria-label={s.byRole} value={byRole} onChange={(ev) => setRole(ev.target.value as CreditRole)}>
          <AuthorRoleOptions />
        </Select>
      </label>
      {art && <ArtFields value={artLabel} onChange={setArtLabel} />}
      {art && <PlaceFields value={place} onChange={setPlace} />}
      <div className="col-span-2 mt-1 flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>
          {s.cancel}
        </Button>
        <Button variant="primary" type="submit" disabled={busy || execute.isPending}>
          {s.createAndSet}
        </Button>
      </div>
    </form>
  );
}

/** Find a work by typing, or make one. Recently used works show before anything is typed. */
export function WorkPicker({ assetIds, domain, onDone }: { assetIds: string[]; domain: Domain; onDone: () => void }) {
  const place = usePlaceText();
  const projects = useProjects();
  const execute = useExecute();
  const recent = useRecent();
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const [creating, setCreating] = useState<string | null>(null);

  const rows = useMemo(() => {
    const all = projects.data ?? [];
    if (!q.trim()) {
      // Before anything is typed: works of the images' own half first (D-169).
      const ids = recent.buildings;
      const rec = ids.map((id) => all.find((p) => p.id === id)).filter((p) => !!p);
      const rest = all.filter((p) => !ids.includes(p.id));
      const own = (p: ProjectInfo) => p.domain === domain;
      return [...rec.filter(own), ...rest.filter(own), ...rec.filter((p) => !own(p)), ...rest.filter((p) => !own(p))].slice(0, 30);
    }
    return all
      .map((p) => ({ p, sc: Math.max(scoreAll(q, p.name, p.aliases), scoreAll(q, p.credits.map((c) => c.name).join(" ")) - 20, scoreAll(q, kindLabel(p.kind)) - 30) }))
      .filter((x) => x.sc > 0)
      .sort((a, b) => b.sc - a.sc)
      .slice(0, 30)
      .map((x) => x.p);
  }, [q, projects.data, recent.buildings, domain]);

  const set = (projectId: string) => {
    execute.mutate({ type: "setBuilding", assetIds, projectId }, { onSuccess: onDone });
    recent.useBuilding(projectId);
  };

  if (creating !== null) return <WorkForm name={creating} domain={domain} onCancel={() => setCreating(null)} onCreated={set} />;

  const total = rows.length + 1;
  return (
    <div className="flex min-h-0 flex-col">
      <div className="px-3 pt-3 pb-2">
        <Input
          autoFocus
          value={q}
          placeholder={s.buildingPlaceholder}
          aria-label={s.buildingPlaceholder}
          spellCheck={false}
          onChange={(ev) => {
            setQ(ev.target.value);
            setActive(0);
          }}
          onKeyDown={(ev) => {
            if (ev.key === "ArrowDown") {
              ev.preventDefault();
              setActive((a) => Math.min(total - 1, a + 1));
            } else if (ev.key === "ArrowUp") {
              ev.preventDefault();
              setActive((a) => Math.max(0, a - 1));
            } else if (ev.key === "Enter") {
              ev.preventDefault();
              const p = rows[active];
              if (p) set(p.id);
              else setCreating(q.trim());
            } else if (ev.key === "Escape") {
              ev.stopPropagation();
              if (q) setQ("");
              else onDone();
            }
          }}
        />
      </div>
      <ul role="listbox" aria-label={e.work} className="al-scroll max-h-[300px] px-inset-list pb-inset-list">
        {rows.map((p, i) => (
          <li key={p.id} role="option" aria-selected={i === active} onPointerEnter={() => setActive(i)} onClick={() => set(p.id)} className={cn("cursor-default rounded-sm px-2.5 py-1.5", i === active && "bg-hover")}>
            <span className="block text-sm [overflow-wrap:anywhere]">{p.name}</span>
            <span className="block text-2xs text-ink-3">{[authors(p.credits)[0]?.name, workFacts(p, place)].filter(Boolean).join(" / ")}</span>
          </li>
        ))}
        <li
          role="option"
          aria-selected={active === rows.length}
          onPointerEnter={() => setActive(rows.length)}
          onClick={() => setCreating(q.trim())}
          className={cn("flex min-h-9 cursor-default items-center gap-2.5 rounded-sm px-2.5 text-sm", active === rows.length && "bg-hover")}
        >
          <span aria-hidden className="text-brand">
            +
          </span>
          <span className="[overflow-wrap:anywhere]">{q.trim() ? s.createNamed(q.trim()) : s.newBuilding}</span>
        </li>
      </ul>
    </div>
  );
}

/** The one work all the images show, as it is: it is changed in Edit work (D-132). */
function WorkCard({ work }: { work: ProjectInfo }) {
  const placeText = usePlaceText();
  const art = work.domain === "art";
  const facts = [art && work.medium, work.yearEnd ?? work.yearStart, art && work.dimensions, workPlace(work, placeText)].filter(Boolean).join(" / ");
  const seal = art ? strings.grid.prominentArt : strings.grid.prominent;
  return (
    <div>
      <div className="flex items-start gap-2">
        <WorkLink name={work.name} title={e.openWork(work.name)} className="block min-w-0 max-w-full text-lg leading-[var(--al-leading-snug)] font-medium [overflow-wrap:anywhere]" />
        {work.prominent && (
          <span title={seal} aria-label={seal} role="img" className="mt-1 shrink-0">
            <GoldSeal className="size-4" />
          </span>
        )}
      </div>
      {work.officialName && <p className="mt-0.5 text-2xs text-ink-3 [overflow-wrap:anywhere]">{e.officialName(work.officialName)}</p>}
      {facts && <p className="mt-0.5 text-2xs text-ink-3 [overflow-wrap:anywhere]">{facts}</p>}
      <div className="mt-3 text-2xs text-ink-3">{e.by}</div>
      {work.credits.length === 0 ? (
        <p className="mt-1 text-sm text-ink-3">{e.noBy}</p>
      ) : (
        <ul className="mt-1">
          {work.credits.map((c) => (
            <li key={`${c.personId}:${c.role}`} className="flex items-baseline gap-2 py-0.5">
              <PersonLink name={c.name} className="min-w-0 truncate text-sm" />
              <span className="shrink-0 text-2xs text-ink-3">{roleLabel(c.role)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * What the images show. One work for all of them reads as a card, with Edit work, Change and
 * remove on the heading's line; a selection with different works lists them, and any one can be
 * set for the whole selection.
 */
export function WorkSection({ assetIds, state, open, onOpen }: { assetIds: string[]; state: EditState | undefined; open: boolean; onOpen: (open: boolean) => void }) {
  const execute = useExecute();
  const works = state?.works ?? [];
  const total = state?.total ?? assetIds.length;
  const only = works.length === 1 && works[0]!.count >= total ? works[0]!.work : null;
  const clear = () => execute.mutate({ type: "setBuilding", assetIds, projectId: null });
  // Elements: of no named work (D-154, D-161): all of them, some, or none.
  const anonymous = state?.anonymous ?? 0;
  const allAnonymous = works.length === 0 && total > 0 && anonymous >= total;
  const setElement = (tagId: string) => execute.mutate({ type: "setAnonymous", assetIds, anonymous: true, tagId });
  const notElement = () => execute.mutate({ type: "setAnonymous", assetIds, anonymous: false, tagId: null });
  // Which element is asked before an image is set as one, so none is left without a name (D-163).
  const [naming, setNaming] = useState(false);
  const elementTags = (state?.tags ?? []).filter((t) => t.tag.facetKey === "elements");
  const elementNames = elementTags.filter((t) => t.count >= total).map((t) => t.tag.name);
  const picker = (
    <Inline>
      <TagPicker
        targets={assetIds.map((id) => ({ kind: "asset" as const, id }))}
        counts={new Map(elementTags.map((t) => [t.tag.id, t.count]))}
        appliesTo="asset"
        only="elements"
        placeholder={e.findElement}
        onApply={setElement}
        onPicked={() => setNaming(false)}
        onDone={() => setNaming(false)}
      />
    </Inline>
  );
  // A new work starts in the half its images are in; with none known yet, in the one that shows.
  const shownDomain = useUiStore((st) => st.libraryDomain);
  const domain: Domain = state ? (state.art * 2 > total ? "art" : "architecture") : (scopeOf(shownDomain) ?? "architecture");
  const setAll = (projectId: string) => execute.mutate({ type: "setBuilding", assetIds, projectId });
  const [editing, setEditing] = useState(false);
  const card = only && !open;
  return (
    <Section
      title={only ? kindLabel(only.kind) : allAnonymous && !open ? e.element : e.work}
      actions={
        allAnonymous && !open ? (
          <>
            <Button variant="ghost" size="sm" className="shrink-0" onClick={() => onOpen(true)}>
              {e.setWork}
            </Button>
            <Tooltip label={e.notElement} hint={false}>
              <Button variant="ghost" size="iconSm" className="shrink-0" aria-label={e.notElement} onClick={notElement}>
                <IconClose />
              </Button>
            </Tooltip>
          </>
        ) : card && (
          <>
            {/* Edit the work itself (name, kind, years, place, team); Change picks another work for these images. */}
            <Button variant="secondary" size="sm" className="shrink-0" onClick={() => setEditing(true)}>
              {strings.workEditor.open}
            </Button>
            <Button variant="ghost" size="sm" className="shrink-0" onClick={() => onOpen(true)}>
              {e.change}
            </Button>
            <Tooltip label={e.removeWork} hint={false}>
              <Button variant="ghost" size="iconSm" className="shrink-0" aria-label={e.removeWork} onClick={clear}>
                <IconClose />
              </Button>
            </Tooltip>
          </>
        )
      }
    >
      {allAnonymous &&
        !open &&
        (elementNames.length > 0 ? (
          <p className="text-lg leading-[var(--al-leading-snug)] font-medium [overflow-wrap:anywhere]">{elementNames.join(", ")}</p>
        ) : naming ? (
          picker
        ) : (
          <AddButton onClick={() => setNaming(true)}>{e.whichElement}</AddButton>
        ))}
      {card && <WorkCard work={only} />}
      {only && editing && <WorkEditor work={only} open={editing} onOpenChange={setEditing} />}
      {!only && works.length > 0 && (
        <>
          <p className="text-sm text-ink-2">{works.length === 1 ? e.share(works[0]!.count, total) : e.mixed(works.length)}</p>
          <ul className="mt-1.5">
            {works.map(({ work, count }) => (
              <li key={work.id} className="flex items-center gap-2 py-1">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm" title={work.name}>
                    {work.name}
                  </span>
                  <span className="block text-2xs text-ink-3">{[kindLabel(work.kind), e.share(count, total)].join(" / ")}</span>
                </span>
                <Button variant="ghost" size="sm" className="shrink-0" aria-label={e.useForAll(work.name)} onClick={() => setAll(work.id)}>
                  {e.forAll}
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
      {open ? (
        <Inline>
          <WorkPicker assetIds={assetIds} domain={domain} onDone={() => onOpen(false)} />
        </Inline>
      ) : !only && !allAnonymous && works.length === 0 && naming ? (
        picker
      ) : (
        !only &&
        !allAnonymous && (
          <div className="flex flex-wrap items-center gap-x-4">
            <AddButton onClick={() => onOpen(true)}>{works.length ? e.pickOther : e.setWork}</AddButton>
            {works.length === 0 && domain === "architecture" && (
              <Tooltip label={e.setElementHint} hint={false}>
                <button type="button" className="h-7 text-sm text-ink-2 hover:text-ink" onClick={() => setNaming(true)}>
                  {e.setElement}
                </button>
              </Tooltip>
            )}
            {anonymous > 0 && <span className="text-sm text-ink-3">{e.someElements(anonymous, total)}</span>}
            {works.length > 0 && (
              <button type="button" className="h-7 text-sm text-danger hover:underline" onClick={clear}>
                {e.clearWorks}
              </button>
            )}
          </div>
        )
      )}
    </Section>
  );
}
