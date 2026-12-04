import { useMemo, useState } from "react";
import { PersonLink, WorkLink } from "@/components/Links";
import { usePlaceText } from "@/lib/useCityLabel";
import type { CreditRole, CreditView, EditState, ProjectInfo, WorkCandidate } from "@/ipc/types";
import { LookupButton, LookupResults, creditsFor, readCandidate, useWorkLookup } from "./WorkLookup";
import { useExecute, usePeople, useProjects } from "@/ipc/queries";
import { scoreAll } from "@/lib/fuzzy";
import { cn } from "@/lib/utils";
import { AUTHOR_ROLES, WORK_KINDS, authors, defaultRole, foldKind, isAuthor, kindLabel, workFacts, workInput } from "@/lib/works";
import { useRecent } from "@/state/recent";
import { strings } from "@/strings";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/controls";
import { Tooltip } from "@/components/ui/tooltip";
import { IconChevron, IconClose } from "@/components/icons";
import { titleCase } from "@/lib/titleCase";
import { RoleOptions, roleLabel } from "@/components/team/TeamEditor";
import { PersonField } from "./PersonField";
import { PlaceFields, placeInput, placeOf, type Place } from "./PlaceFields";
import { WorkEditor } from "./WorkEditor";
import { AddButton, Chip, Inline, Section } from "./shared";

const e = strings.edit;
const s = strings.tagging;

/** The kinds on offer: the common ones, then any other kind the library already uses. */
function useKinds(current?: string): string[] {
  const projects = useProjects();
  return useMemo(() => {
    const used = new Set((projects.data ?? []).map((p) => p.kind));
    if (current) used.add(current);
    return [...WORK_KINDS, ...[...used].filter((k) => !WORK_KINDS.includes(k)).sort()];
  }, [projects.data, current]);
}

const OTHER = "__other__";

/** What the work is. The list is a start, not a limit: "Something else" takes any word. */
export function KindSelect({ value, onChange, label, size = "sm", className }: { value: string; onChange: (kind: string) => void; label: string; size?: "sm" | "md" | "heading"; className?: string }) {
  const kinds = useKinds(value);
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
        className={cn(size !== "md" && "h-7 px-2.5 text-sm", className)}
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
  if (size === "heading") {
    // Reads as the section's heading, sized by its word; the native list lies over it, unseen.
    return (
      <span className={cn("group/kind relative -ml-1.5 inline-flex h-7 items-center gap-1 rounded-md pr-1.5 pl-1.5 has-[:focus-visible]:al-redring-inset hover:bg-hover", className)}>
        <span className="font-display text-md font-bold text-ink">{titleCase(kindLabel(value))}</span>
        <span aria-hidden className="flex text-ink-3 group-hover/kind:text-ink [&_svg]:size-3">
          <IconChevron dir="down" />
        </span>
        <select aria-label={label} value={value} onChange={(ev) => pick(ev.target.value)} className="absolute inset-0 cursor-default appearance-none opacity-0">
          {options}
        </select>
      </span>
    );
  }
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
function WorkForm({ name, onCancel, onCreated }: { name: string; onCancel: () => void; onCreated: (projectId: string) => void }) {
  const people = usePeople();
  const execute = useExecute();
  const l = strings.lookup;
  const [form, setForm] = useState({ name, kind: "building", by: "", year: "" });
  const [place, setPlace] = useState<Place>({ country: "", region: "", city: "" });
  // More than one author (a found work can have several); the first is in By.
  const [others, setOthers] = useState<string[]>([]);
  const [coords, setCoords] = useState<{ lat: number; lon: number } | null>(null);
  const { lookup, run: runLookup, close: closeLookup } = useWorkLookup();
  const [filled, setFilled] = useState(false);
  const [busy, setBusy] = useState(false);
  // The role follows the kind (a sculpture is by an artist) until it is picked by hand.
  const [role, setRole] = useState<CreditRole | null>(null);
  const byRole = role ?? defaultRole(form.kind);

  const use = (c: WorkCandidate) => {
    const { kind, by, role: found } = readCandidate(c);
    setForm({ name: c.name, kind, by: by[0] ?? form.by, year: c.year ? String(c.year) : form.year });
    setOthers(by.slice(1, 4));
    setRole(found);
    setPlace(placeOf({ country: c.country, region: c.state, city: c.city }));
    setCoords(c.lat != null && c.lon != null ? { lat: c.lat, lon: c.lon } : null);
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
        input: { name: title, kind: form.kind, yearEnd: /^\d{1,4}$/.test(form.year.trim()) ? Number(form.year.trim()) : null, ...placeInput(place), lat: coords?.lat ?? null, lon: coords?.lon ?? null },
        credits,
      });
      if (r.created[0]) onCreated(r.created[0]);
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
      <PlaceFields value={place} onChange={setPlace} autoFocus />
      <div className="col-span-2 flex items-end gap-2">
        <div className="min-w-0 flex-1">{field("name", s.buildingName, { required: true })}</div>
        <LookupButton name={form.name} busy={lookup?.status === "busy"} onClick={() => runLookup(form.name, place)} />
      </div>
      {lookup && <LookupResults state={lookup} onUse={use} onClose={closeLookup} />}
      {filled && !lookup && <p className="col-span-2 -mt-1 text-xs text-ink-3">{l.filled}</p>}
      <label className="block min-w-0">
        <span className="text-2xs text-ink-3">{s.kind}</span>
        <KindSelect size="md" className="mt-1 w-full" label={s.kind} value={form.kind} onChange={(kind) => setForm({ ...form, kind })} />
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
export function WorkPicker({ assetIds, onDone }: { assetIds: string[]; onDone: () => void }) {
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
      const ids = recent.buildings;
      const rec = ids.map((id) => all.find((p) => p.id === id)).filter((p) => !!p);
      return [...rec, ...all.filter((p) => !ids.includes(p.id))].slice(0, 30);
    }
    return all
      .map((p) => ({ p, sc: Math.max(scoreAll(q, p.name, p.aliases), scoreAll(q, p.credits.map((c) => c.name).join(" ")) - 20, scoreAll(q, kindLabel(p.kind)) - 30) }))
      .filter((x) => x.sc > 0)
      .sort((a, b) => b.sc - a.sc)
      .slice(0, 30)
      .map((x) => x.p);
  }, [q, projects.data, recent.buildings]);

  const set = (projectId: string) => {
    execute.mutate({ type: "setBuilding", assetIds, projectId }, { onSuccess: onDone });
    recent.useBuilding(projectId);
  };

  if (creating !== null) return <WorkForm name={creating} onCancel={() => setCreating(null)} onCreated={set} />;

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

function Credits({ work }: { work: ProjectInfo }) {
  const execute = useExecute();
  const [adding, setAdding] = useState(false);
  const [role, setRole] = useState<CreditRole | null>(null);
  // The first person on a work is who it is by; after that the next one is more often a collaborator.
  const nextRole = role ?? (work.credits.some((c) => isAuthor(c.role)) ? "collaborator" : defaultRole(work.kind));
  const save = (credits: Pick<CreditView, "personId" | "role">[]) => {
    const seen = new Set<string>();
    execute.mutate({
      type: "setProjectCredits",
      projectId: work.id,
      credits: credits.filter((c) => !seen.has(`${c.personId}:${c.role}`) && seen.add(`${c.personId}:${c.role}`)).map((c) => ({ personId: c.personId, role: c.role as CreditRole })),
    });
  };
  return (
    <div className="mt-3">
      <div className="text-2xs text-ink-3">{e.by}</div>
      {work.credits.length === 0 && !adding && <p className="mt-1 text-sm text-ink-3">{e.noBy}</p>}
      <ul className="mt-1">
        {work.credits.map((c, i) => (
          <li key={`${c.personId}:${c.role}`} className="flex items-center gap-1.5 py-0.5">
            <PersonLink name={c.name} className="min-w-0 flex-1 truncate text-sm" />
            <Select size="sm" wrapperClassName="w-[152px] shrink-0" aria-label={e.roleOf(c.name)} value={c.role} onChange={(ev) => save(work.credits.map((x, j) => (j === i ? { ...x, role: ev.target.value } : x)))}>
              <RoleOptions />
            </Select>
            <Tooltip label={e.removeBy(c.name)} hint={false}>
              <Button variant="ghost" size="iconSm" className="shrink-0" aria-label={e.removeBy(c.name)} onClick={() => save(work.credits.filter((_, j) => j !== i))}>
                <IconClose />
              </Button>
            </Tooltip>
          </li>
        ))}
      </ul>
      {adding ? (
        <div className="mt-1.5 flex items-start gap-1.5">
          <div className="min-w-0 flex-1">
            <PersonField
              autoFocus
              placeholder={e.addBy}
              professions={nextRole.includes("architect") ? ["architect"] : []}
              onCancel={() => setAdding(false)}
              onPick={(personId) => {
                save([...work.credits, { personId, role: nextRole }]);
                setRole(null);
              }}
            />
          </div>
          <Select wrapperClassName="w-[152px] shrink-0" aria-label={strings.team.roleForNew} value={nextRole} onChange={(ev) => setRole(ev.target.value as CreditRole)}>
            <RoleOptions />
          </Select>
        </div>
      ) : (
        <AddButton onClick={() => setAdding(true)}>{e.addBy}</AddButton>
      )}
    </div>
  );
}

/** A work's year and place, edited where they are shown. */
function PlaceForm({ work, onDone }: { work: ProjectInfo; onDone: () => void }) {
  const execute = useExecute();
  const [year, setYear] = useState(String(work.yearEnd ?? work.yearStart ?? ""));
  const [place, setPlace] = useState<Place>(() => placeOf(work));
  const save = () => {
    const yearEnd = /^\d{1,4}$/.test(year.trim()) ? Number(year.trim()) : null;
    // A start year after the new end year would be a range that runs backwards: drop it.
    const yearStart = work.yearStart != null && yearEnd != null && work.yearStart > yearEnd ? null : (work.yearStart ?? null);
    execute.mutate({ type: "updateProject", projectId: work.id, input: workInput(work, { yearStart, yearEnd, ...placeInput(place) }) }, { onSuccess: onDone });
  };
  return (
    <form
      className="grid grid-cols-2 gap-x-3 gap-y-3 p-4"
      onSubmit={(ev) => {
        ev.preventDefault();
        save();
      }}
      onKeyDown={(ev) => {
        if (ev.key === "Escape") {
          ev.stopPropagation();
          onDone();
        }
      }}
    >
      <PlaceFields value={place} onChange={setPlace} autoFocus />
      <label className="block min-w-0">
        <span className="text-2xs text-ink-3">{s.year}</span>
        <Input className="mt-1" aria-label={s.year} inputMode="numeric" pattern="\d{1,4}" value={year} onChange={(ev) => setYear(ev.target.value)} />
      </label>
      <div className="col-span-2 mt-1 flex justify-end gap-2">
        <Button variant="ghost" onClick={onDone}>
          {s.cancel}
        </Button>
        <Button variant="primary" type="submit" disabled={execute.isPending}>
          {e.save}
        </Button>
      </div>
    </form>
  );
}

/** The one work all the images show. */
function WorkCard({ work, onChange, onRemove }: { work: ProjectInfo; onChange: () => void; onRemove: () => void }) {
  const [placing, setPlacing] = useState(false);
  const [editing, setEditing] = useState(false);
  const placeText = usePlaceText();
  const facts = [work.yearEnd ?? work.yearStart, placeText(work.city, work.region, work.country)].filter(Boolean).join(" / ");
  return (
    <div>
      <div className="flex items-start gap-1">
        {/* The name as the reading view shows it. */}
        <WorkLink name={work.name} title={e.openWork(work.name)} className="min-w-0 flex-1 text-lg leading-[var(--al-leading-snug)] font-medium [overflow-wrap:anywhere]" />
        {/* Edit the work itself (name, years, place, team); Change picks another work for these images. */}
        <Button variant="secondary" size="sm" className="shrink-0" onClick={() => setEditing(true)}>
          {strings.workEditor.open}
        </Button>
        <Button variant="ghost" size="sm" className="shrink-0" onClick={onChange}>
          {e.change}
        </Button>
        <Tooltip label={e.removeWork} hint={false}>
          <Button variant="ghost" size="iconSm" className="shrink-0" aria-label={e.removeWork} onClick={onRemove}>
            <IconClose />
          </Button>
        </Tooltip>
      </div>
      {!placing && (
        <button type="button" title={e.editPlace} onClick={() => setPlacing(true)} className={cn("mt-0.5 block max-w-full text-left text-2xs [overflow-wrap:anywhere] hover:text-ink", facts ? "text-ink-3" : "text-ink-4")}>
          {facts || e.addPlace}
        </button>
      )}
      {placing && (
        <Inline>
          <PlaceForm work={work} onDone={() => setPlacing(false)} />
        </Inline>
      )}
      <Credits work={work} />
      {editing && <WorkEditor work={work} open={editing} onOpenChange={setEditing} />}
    </div>
  );
}

/**
 * What the images show. One work for all of them reads as a card that can be edited in place;
 * a selection with different works lists them, and any one can be set for the whole selection.
 */
export function WorkSection({ assetIds, state, open, onOpen }: { assetIds: string[]; state: EditState | undefined; open: boolean; onOpen: (open: boolean) => void }) {
  const execute = useExecute();
  const works = state?.works ?? [];
  const total = state?.total ?? assetIds.length;
  const only = works.length === 1 && works[0]!.count >= total ? works[0]!.work : null;
  const clear = () => execute.mutate({ type: "setBuilding", assetIds, projectId: null });
  const setAll = (projectId: string) => execute.mutate({ type: "setBuilding", assetIds, projectId });
  return (
    <Section
      title={only ? kindLabel(only.kind) : e.work}
      // One work: its kind is its heading, and is changed there.
      heading={only && !open ? <KindSelect size="heading" label={e.kindOf(only.name)} value={only.kind} onChange={(kind) => execute.mutate({ type: "updateProject", projectId: only.id, input: workInput(only, { kind }) })} /> : undefined}
      hint={works.length === 0 && !open ? e.workHint : undefined}
    >
      {only && !open && <WorkCard work={only} onChange={() => onOpen(true)} onRemove={clear} />}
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
          <WorkPicker assetIds={assetIds} onDone={() => onOpen(false)} />
        </Inline>
      ) : (
        !only && (
          <div className="flex flex-wrap items-center gap-x-4">
            <AddButton onClick={() => onOpen(true)}>{works.length ? e.pickOther : e.setWork}</AddButton>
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
