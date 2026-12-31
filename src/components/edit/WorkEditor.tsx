import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import type { CreditRole, ProjectInfo, TagInfo, WorkCandidate } from "@/ipc/types";
import { useExecute, usePeople, useProjects, useTags } from "@/ipc/queries";
import { authors, kindIn, workInput } from "@/lib/works";
import { strings } from "@/strings";
import { Button } from "@/components/ui/button";
import { Input, Switch } from "@/components/ui/controls";
import { GoldSeal } from "@/components/ui/medal";
import { Dialog } from "@/components/ui/dialog";
import { TeamEditor } from "@/components/team/TeamEditor";
import { PlaceFields, placeInput, placeOf, type Place } from "./PlaceFields";
import { KindSelect } from "./WorkSection";
import { ArtFields, DomainField, artInput, artLabelOf } from "./ArtFields";
import { AddButton, Chip, Inline } from "./shared";
import { TagPicker } from "@/components/tagging/TagPicker";
import { LookupButton, LookupResults, creditsFor, readCandidate, suggestTypes, useWorkLookup } from "./WorkLookup";

const s = strings.workEditor;

const year = (v: string): number | null => (/^\d{1,4}$/.test(v.trim()) ? Number(v.trim()) : null);

/**
 * Everything about a work in one place. Look up fills it in from Wikidata (D-129). The team has its
 * own editor (opened from here), and the work can be deleted (its images stay; they lose the work).
 */
export function WorkEditor({ work: given, open, onOpenChange }: { work: ProjectInfo; open: boolean; onOpenChange: (open: boolean) => void }) {
  const execute = useExecute();
  const people = usePeople();
  const tags = useTags();
  // The work as it is now: its tags change while the dialog is open.
  const work = useProjects().data?.find((p) => p.id === given.id) ?? given;
  const [tagging, setTagging] = useState(false);
  const [types, setTypes] = useState<TagInfo[]>([]);
  const navigate = useNavigate();
  const l = strings.lookup;
  // The full name, and the nickname shown in its place (D-153).
  const [name, setName] = useState(work.officialName ?? work.name);
  const [nickname, setNickname] = useState(work.officialName ? work.name : "");
  const [kind, setKind] = useState(work.kind);
  const [domain, setDomain] = useState(work.domain);
  const [artLabel, setArtLabel] = useState(() => artLabelOf(work));
  const art = domain === "art";
  const [start, setStart] = useState(work.yearStart != null && work.yearStart !== work.yearEnd ? String(work.yearStart) : "");
  const [end, setEnd] = useState(String(work.yearEnd ?? work.yearStart ?? ""));
  const [place, setPlace] = useState<Place>(() => placeOf(work));
  const [website, setWebsite] = useState(work.website ?? "");
  const [note, setNote] = useState(work.note ?? "");
  const [prominent, setProminent] = useState(work.prominent);
  const [team, setTeam] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const { lookup, run: runLookup, close: closeLookup } = useWorkLookup();
  const [filled, setFilled] = useState(false);
  const [coords, setCoords] = useState<{ lat: number; lon: number } | null>(null);
  // Who Wikidata says it is by. Only offered when the work has no one yet: a team that is
  // already set is the user's, and is changed in Edit team.
  const hasTeam = authors(work.credits).length > 0;
  const [found, setFound] = useState<{ names: string[]; role: CreditRole } | null>(null);
  const [busy, setBusy] = useState(false);
  const use = (c: WorkCandidate) => {
    const r = readCandidate(c, domain);
    setName(c.name);
    setDomain(r.domain);
    setKind(r.kind);
    if (c.year) {
      setEnd(String(c.year));
      setStart("");
    }
    if (c.country || c.state || c.city) setPlace(placeOf({ country: c.country, region: c.state, city: c.city }));
    if (c.lat != null && c.lon != null) setCoords({ lat: c.lat, lon: c.lon });
    setFound(!hasTeam && r.role && r.by.length ? { names: r.by.slice(0, 4), role: r.role } : null);
    setTypes(suggestTypes(c.types, tags.data ?? []).filter((t) => !work.tags.some((x) => x.id === t.id)));
    closeLookup();
    setFilled(true);
  };
  const endYear = year(end);
  const startYear = year(start);
  const badRange = startYear != null && endYear != null && startYear > endYear;
  const save = async () => {
    if (!name.trim() || badRange || busy) return;
    setBusy(true);
    try {
      await execute.mutateAsync({
        type: "updateProject",
        projectId: work.id,
        input: workInput(work, {
          name: name.trim(),
          nickname: nickname.trim() || null,
          kind,
          yearStart: startYear ?? endYear,
          yearEnd: endYear ?? startYear,
          ...placeInput(place),
          ...(coords ?? {}),
          website: website.trim() || null,
          note: note.trim() || null,
          ...artInput(domain, artLabel),
        }),
      });
      if (prominent !== work.prominent) await execute.mutateAsync({ type: "setProminent", projectIds: [work.id], prominent });
      if (types.length) await execute.mutateAsync({ type: "addTags", targets: [{ kind: "project", id: work.id }], tagIds: types.map((t) => t.id) });
      if (found?.names.length) {
        const credits = await creditsFor(found.names, found.role, people.data ?? [], execute);
        await execute.mutateAsync({ type: "setProjectCredits", projectId: work.id, credits: [...work.credits.map((c) => ({ personId: c.personId, role: c.role as CreditRole })), ...credits] });
      }
      onOpenChange(false);
    } catch {
      // The toast from useExecute already says what went wrong.
    } finally {
      setBusy(false);
    }
  };
  const remove = () =>
    execute.mutate(
      { type: "deleteProject", projectId: work.id },
      {
        onSuccess: () => {
          onOpenChange(false);
          void navigate({ to: "/" });
        },
      },
    );

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange} title={s.title} className="w-[min(620px,calc(100vw-48px))]">
        <form
          className="grid grid-cols-2 gap-x-3 gap-y-4"
          onSubmit={(ev) => {
            ev.preventDefault();
            void save();
          }}
          onKeyDown={(ev) => {
            if (ev.key === "Escape" && lookup) {
              ev.stopPropagation();
              closeLookup();
            }
          }}
        >
          <DomainField
            value={domain}
            onChange={(d) => {
              setDomain(d);
              setKind(kindIn(d, kind));
            }}
          />
          <div className="col-span-2 flex items-end gap-2">
            <label className="block min-w-0 flex-1">
              <span className="block text-2xs text-ink-3">{s.name}</span>
              <Input className="mt-1" aria-label={s.name} value={name} onChange={(ev) => setName(ev.target.value)} autoFocus />
            </label>
            <LookupButton name={name} busy={lookup?.status === "busy"} onClick={() => runLookup(name, place)} />
          </div>
          {lookup && <LookupResults state={lookup} onUse={use} onClose={closeLookup} />}
          {filled && !lookup && <p className="col-span-2 -mt-2 text-xs text-ink-3">{l.filled}</p>}
          {found && !lookup && (
            <div className="col-span-2 -mt-1 flex flex-wrap items-center gap-1.5">
              <span className="text-2xs text-ink-3">{s.addsTeam}</span>
              {found.names.map((n) => (
                <Chip key={n} label={n} removeLabel={l.removeAlso(n)} onRemove={() => setFound((f) => (f && f.names.length > 1 ? { ...f, names: f.names.filter((x) => x !== n) } : null))} />
              ))}
            </div>
          )}
          {types.length > 0 && !lookup && (
            <div className="col-span-2 -mt-1 flex flex-wrap items-center gap-1.5">
              <span className="text-2xs text-ink-3">{s.addsTypes}</span>
              {types.map((t) => (
                <Chip key={t.id} label={t.name} removeLabel={l.removeType(t.name)} onRemove={() => setTypes((xs) => xs.filter((x) => x.id !== t.id))} />
              ))}
            </div>
          )}
          <label className="col-span-2 block min-w-0">
            <span className="block text-2xs text-ink-3">{s.nickname}</span>
            <Input className="mt-1" aria-label={s.nickname} value={nickname} placeholder={s.nicknameHint} onChange={(ev) => setNickname(ev.target.value)} />
          </label>
          <label className="block min-w-0">
            <span className="block text-2xs text-ink-3">{s.kind}</span>
            <KindSelect className="mt-1" size="md" label={s.kind} domain={domain} value={kind} onChange={setKind} />
          </label>
          {/* Prominent architecture (D-151): set by hand, beside what the work is. */}
          <div className="flex min-w-0 items-end">
            <label className="flex h-9 w-full items-center gap-2.5 rounded-md border border-line-strong px-3" title={art ? s.prominentArtHint : s.prominentHint}>
              <GoldSeal className="size-4" muted={!prominent} />
              <span className="min-w-0 flex-1 truncate text-base text-ink">{art ? s.prominentArt : s.prominent}</span>
              <Switch checked={prominent} onChange={setProminent} label={art ? s.prominentArt : s.prominent} />
            </label>
          </div>
          <label className="block min-w-0">
            <span className="block text-2xs text-ink-3">{art ? s.endArt : s.end}</span>
            <Input className="mt-1" aria-label={art ? s.endArt : s.end} inputMode="numeric" placeholder={art ? "1889" : "2011"} value={end} onChange={(ev) => setEnd(ev.target.value)} />
          </label>
          <label className="block min-w-0">
            <span className="block text-2xs text-ink-3">{s.start}</span>
            <Input className="mt-1" aria-label={s.start} inputMode="numeric" placeholder={s.startHint} value={start} onChange={(ev) => setStart(ev.target.value)} />
          </label>
          {badRange && <p className="col-span-2 -mt-2 text-sm text-danger">{s.badRange}</p>}
          {art && <ArtFields value={artLabel} onChange={setArtLabel} />}
          <PlaceFields value={place} onChange={setPlace} />
          <label className="col-span-2 block min-w-0">
            <span className="block text-2xs text-ink-3">{s.website}</span>
            <Input className="mt-1" aria-label={s.website} value={website} onChange={(ev) => setWebsite(ev.target.value)} />
          </label>
          <label className="col-span-2 block min-w-0">
            <span className="block text-2xs text-ink-3">{s.note}</span>
            <textarea
              aria-label={s.note}
              rows={3}
              value={note}
              onChange={(ev) => setNote(ev.target.value)}
              className="mt-1 block w-full resize-y rounded-md border border-line-strong bg-canvas px-3 py-2 text-base text-ink outline-none focus-visible:border-ink"
            />
          </label>
          <div className="col-span-2 min-w-0">
            <span className="block text-2xs text-ink-3">{s.tags}</span>
            <p className="mt-0.5 text-2xs text-ink-4">{s.tagsHint}</p>
            {work.tags.length === 0 ? (
              <p className="mt-1.5 text-sm text-ink-3">{s.noTags}</p>
            ) : (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {work.tags.map((t) => (
                  <Chip key={t.id} label={t.name} title={t.facetName} removeLabel={s.removeTag(t.name)} onRemove={() => execute.mutate({ type: "removeTags", targets: [{ kind: "project", id: work.id }], tagIds: [t.id] })} />
                ))}
              </div>
            )}
            {tagging ? (
              <Inline>
                <TagPicker targets={[{ kind: "project", id: work.id }]} counts={new Map(work.tags.map((t) => [t.id, 1]))} appliesTo="project" onDone={() => setTagging(false)} />
              </Inline>
            ) : (
              <div className="mt-1">
                <AddButton onClick={() => setTagging(true)}>{s.addTags}</AddButton>
              </div>
            )}
          </div>
          <div className="col-span-2 mt-1 flex flex-wrap items-center gap-2 border-t border-line pt-4">
            <Button variant="secondary" onClick={() => setTeam(true)}>
              {s.team}
            </Button>
            {deleting ? (
              <>
                <span className="text-sm text-ink-2">{s.deleteConfirm(work.assetCount)}</span>
                <Button variant="danger" onClick={remove}>
                  {s.deleteYes}
                </Button>
                <Button variant="ghost" onClick={() => setDeleting(false)}>
                  {s.cancel}
                </Button>
              </>
            ) : (
              <Button variant="dangerQuiet" onClick={() => setDeleting(true)}>
                {s.delete}
              </Button>
            )}
            <span className="flex-1" />
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              {s.cancel}
            </Button>
            <Button variant="primary" type="submit" disabled={!name.trim() || badRange || busy || execute.isPending}>
              {s.save}
            </Button>
          </div>
        </form>
      </Dialog>
      <TeamEditor project={work} open={team} onOpenChange={setTeam} />
    </>
  );
}
