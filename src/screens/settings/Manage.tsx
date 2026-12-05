import { PersonLink, WorkLink } from "@/components/Links";
import { usePlaceText } from "@/lib/useCityLabel";
import { Count } from "@/components/ui/count";
import { useMemo, useState } from "react";
import type { PersonInfo, ProjectInfo } from "@/ipc/types";
import { useExecute, usePeople, useProjects } from "@/ipc/queries";
import { canonicalCountry } from "@/lib/places";
import { CountrySelect } from "@/components/edit/CountrySelect";
import { authors, kindLabel, workFacts } from "@/lib/works";
import { strings } from "@/strings";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select } from "@/components/ui/controls";
import { Dialog } from "@/components/ui/dialog";
import { WorkEditor } from "@/components/edit/WorkEditor";
import { PersonField } from "@/components/edit/PersonField";
import { AddButton, Chip } from "@/components/edit/shared";

const s = strings.manage;
/** Rows drawn at once; a longer list is narrowed with the filter. */
const LIMIT = 150;

const has = (q: string, ...texts: (string | null | undefined)[]) => texts.some((t) => t?.toLowerCase().includes(q));

/** Every work, to find, open, or edit. Starter-catalog works with no images stay out unless asked for. */
export function WorksManager() {
  const projects = useProjects();
  const place = usePlaceText();
  const [q, setQ] = useState("");
  const [starter, setStarter] = useState(false);
  const [editing, setEditing] = useState<ProjectInfo | null>(null);
  const list = useMemo(() => {
    const f = q.trim().toLowerCase();
    return (projects.data ?? [])
      .filter((p) => starter || !p.isStarter || p.assetCount > 0)
      .filter((p) => !f || has(f, p.name, p.city, p.region, p.country, kindLabel(p.kind), String(p.yearEnd ?? ""), ...p.credits.map((c) => c.name)))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [projects.data, q, starter]);
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-4">
        <Input className="w-64" value={q} onChange={(ev) => setQ(ev.target.value)} placeholder={s.filterWorks} aria-label={s.filterWorks} />
        <label className="flex items-center gap-2 text-sm text-ink-2">
          <Checkbox checked={starter} onChange={setStarter} label={s.starter} />
          {s.starter}
        </label>
        <span className="tabular ml-auto text-sm text-ink-3">{s.worksCount(list.length)}</span>
      </div>
      {list.length === 0 ? (
        <p className="py-4 text-sm text-ink-3">{s.noMatch}</p>
      ) : (
        <ul className="border-t border-line">
          {list.slice(0, LIMIT).map((p) => (
            <li key={p.id} className="grid grid-cols-[minmax(0,2fr)_minmax(0,1.3fr)_minmax(0,1.7fr)_auto] items-center gap-4 border-b border-line py-2">
              <span className="flex min-w-0 items-start">
                <WorkLink name={p.name} title={strings.edit.openWork(p.name)} className="min-w-0 truncate text-base text-ink" />
                {p.assetCount > 0 && <Count size="sm" value={p.assetCount} label={s.images(p.assetCount)} />}
              </span>
              <span className="min-w-0 truncate text-sm text-ink-2">
                {authors(p.credits).map((c, i) => (
                  <span key={c.personId}>
                    {i > 0 && ", "}
                    <PersonLink name={c.name} />
                  </span>
                ))}
              </span>
              <span className="min-w-0 truncate text-sm text-ink-2">{workFacts(p, place)}</span>
              <Button variant="secondary" size="sm" aria-label={s.editNamed(p.name)} onClick={() => setEditing(p)}>
                {s.editWork}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {list.length > LIMIT && <p className="mt-2 text-sm text-ink-3">{s.more(LIMIT, list.length)}</p>}
      {editing && <WorkEditor key={editing.id} work={editing} open onOpenChange={(o) => !o && setEditing(null)} />}
    </div>
  );
}

/** A person or firm: the name everywhere it shows, and the few facts kept with it. */
export function PersonEditor({ person, works, onClose }: { person: PersonInfo; works: number; onClose: () => void }) {
  const execute = useExecute();
  const t = s.person;
  const [name, setName] = useState(person.name);
  const [kind, setKind] = useState(person.kind === "firm" ? "firm" : "person");
  // Written as the list names it ("USA" becomes "United States"), so the list can show it.
  const [country, setCountry] = useState(canonicalCountry(person.country));
  const [website, setWebsite] = useState(person.website ?? "");
  const [note, setNote] = useState(person.note ?? "");
  const [deleting, setDeleting] = useState(false);
  // A firm's members, saved with the rest (D-137).
  const [members, setMembers] = useState(person.members);
  const [adding, setAdding] = useState(false);
  const membersChanged = members.map((m) => m.id).join() !== person.members.map((m) => m.id).join();
  const save = () => {
    if (!name.trim()) return;
    if (kind === "firm" && membersChanged) execute.mutate({ type: "setFirmMembers", firmId: person.id, personIds: members.map((m) => m.id) });
    execute.mutate(
      {
        type: "updatePerson",
        personId: person.id,
        input: {
          name: name.trim(),
          kind: kind as "person" | "firm",
          // The sort name follows the new name.
          sortName: name.trim() === person.name ? person.sortName : null,
          birthYear: person.birthYear,
          deathYear: person.deathYear,
          country: country.trim() || null,
          website: website.trim() || null,
          note: note.trim() || null,
          aliases: person.aliases,
          professions: person.professions as ("architect" | "photographer")[],
        },
      },
      { onSuccess: onClose },
    );
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t.title}>
      <form
        className="grid grid-cols-2 gap-x-3 gap-y-4"
        onSubmit={(ev) => {
          ev.preventDefault();
          save();
        }}
      >
        <label className="col-span-2 block min-w-0">
          <span className="block text-2xs text-ink-3">{t.name}</span>
          <Input className="mt-1" aria-label={t.name} value={name} onChange={(ev) => setName(ev.target.value)} autoFocus />
        </label>
        <label className="block min-w-0">
          <span className="block text-2xs text-ink-3">{t.kind}</span>
          <Select wrapperClassName="mt-1 w-full" aria-label={t.kind} value={kind} onChange={(ev) => setKind(ev.target.value)}>
            <option value="person">{t.kinds.person}</option>
            <option value="firm">{t.kinds.firm}</option>
          </Select>
        </label>
        <label className="block min-w-0">
          <span className="block text-2xs text-ink-3">{t.country}</span>
          <CountrySelect label={t.country} value={country} onChange={setCountry} />
        </label>
        <label className="col-span-2 block min-w-0">
          <span className="block text-2xs text-ink-3">{t.website}</span>
          <Input className="mt-1" aria-label={t.website} value={website} onChange={(ev) => setWebsite(ev.target.value)} />
        </label>
        <label className="col-span-2 block min-w-0">
          <span className="block text-2xs text-ink-3">{t.note}</span>
          <Input className="mt-1" aria-label={t.note} value={note} onChange={(ev) => setNote(ev.target.value)} />
        </label>
        {kind === "firm" ? (
          <div className="col-span-2 min-w-0">
            <span className="block text-2xs text-ink-3">{t.members}</span>
            <p className="mt-0.5 text-2xs text-ink-4">{t.membersHint}</p>
            {members.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {members.map((m) => (
                  <Chip key={m.id} label={m.name} removeLabel={t.removeMember(m.name)} onRemove={() => setMembers((xs) => xs.filter((x) => x.id !== m.id))} />
                ))}
              </div>
            )}
            {adding ? (
              <div className="mt-1.5">
                <PersonField
                  autoFocus
                  placeholder={t.addMember}
                  professions={["architect"]}
                  onCancel={() => setAdding(false)}
                  onPick={(id, n) => {
                    if (id !== person.id && !members.some((m) => m.id === id)) setMembers((xs) => [...xs, { id, name: n }]);
                    setAdding(false);
                  }}
                />
              </div>
            ) : (
              <div className="mt-1">
                <AddButton onClick={() => setAdding(true)}>{t.addMember}</AddButton>
              </div>
            )}
          </div>
        ) : (
          person.firms.length > 0 && (
            <p className="col-span-2 text-sm text-ink-2">
              <span className="text-2xs text-ink-3">{t.memberOf}</span> {person.firms.map((f) => f.name).join(", ")}
            </p>
          )
        )}
        <div className="col-span-2 mt-1 flex flex-wrap items-center gap-2 border-t border-line pt-4">
          {deleting ? (
            <>
              <span className="text-sm text-ink-2">{t.deleteConfirm(works)}</span>
              <Button variant="danger" onClick={() => execute.mutate({ type: "deletePerson", personId: person.id }, { onSuccess: onClose })}>
                {t.deleteYes}
              </Button>
              <Button variant="ghost" onClick={() => setDeleting(false)}>
                {t.cancel}
              </Button>
            </>
          ) : (
            <Button variant="dangerQuiet" onClick={() => setDeleting(true)}>
              {t.delete}
            </Button>
          )}
          <span className="flex-1" />
          <Button variant="ghost" onClick={onClose}>
            {t.cancel}
          </Button>
          <Button variant="primary" type="submit" disabled={!name.trim() || execute.isPending}>
            {t.save}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/**
 * Every person and firm: architects, artists, photographers. A name is edited once and changes
 * everywhere it shows; deleting someone takes their credits with them.
 */
export function PeopleManager() {
  const people = usePeople();
  const projects = useProjects();
  const [q, setQ] = useState("");
  const [starter, setStarter] = useState(false);
  const [editing, setEditing] = useState<PersonInfo | null>(null);
  const works = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of projects.data ?? []) for (const id of new Set(p.credits.map((c) => c.personId))) m.set(id, (m.get(id) ?? 0) + 1);
    return m;
  }, [projects.data]);
  const list = useMemo(() => {
    const f = q.trim().toLowerCase();
    return (people.data ?? [])
      .filter((p) => starter || !p.isStarter || (works.get(p.id) ?? 0) > 0)
      .filter((p) => !f || has(f, p.name, p.country, ...p.aliases))
      .sort((a, b) => a.sortName.localeCompare(b.sortName));
  }, [people.data, q, starter, works]);
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-4">
        <Input className="w-64" value={q} onChange={(ev) => setQ(ev.target.value)} placeholder={s.filterPeople} aria-label={s.filterPeople} />
        <label className="flex items-center gap-2 text-sm text-ink-2">
          <Checkbox checked={starter} onChange={setStarter} label={s.starter} />
          {s.starter}
        </label>
        <span className="tabular ml-auto text-sm text-ink-3">{s.peopleCount(list.length)}</span>
      </div>
      {list.length === 0 ? (
        <p className="py-4 text-sm text-ink-3">{s.noMatch}</p>
      ) : (
        <ul className="border-t border-line">
          {list.slice(0, LIMIT).map((p) => (
            <li key={p.id} className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto] items-center gap-4 border-b border-line py-2">
              <span className="flex min-w-0 items-start">
                <PersonLink name={p.name} className="min-w-0 truncate text-base text-ink" />
                {(works.get(p.id) ?? 0) > 0 && <Count size="sm" value={works.get(p.id)!} label={s.worksCount(works.get(p.id)!)} />}
              </span>
              <span className="min-w-0 truncate text-sm text-ink-2">{[p.kind === "firm" ? s.person.kinds.firm : s.person.kinds.person, p.country].filter(Boolean).join(" / ")}</span>
              <Button variant="secondary" size="sm" aria-label={s.editNamed(p.name)} onClick={() => setEditing(p)}>
                {s.editPerson}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {list.length > LIMIT && <p className="mt-2 text-sm text-ink-3">{s.more(LIMIT, list.length)}</p>}
      {editing && <PersonEditor key={editing.id} person={editing} works={works.get(editing.id) ?? 0} onClose={() => setEditing(null)} />}
    </div>
  );
}
