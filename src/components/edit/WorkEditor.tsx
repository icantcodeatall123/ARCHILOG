import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import type { ProjectInfo } from "@/ipc/types";
import { useExecute } from "@/ipc/queries";
import { workInput } from "@/lib/works";
import { strings } from "@/strings";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/controls";
import { Dialog } from "@/components/ui/dialog";
import { TeamEditor } from "@/components/team/TeamEditor";
import { PlaceFields, placeInput, placeOf, type Place } from "./PlaceFields";
import { KindSelect } from "./WorkSection";

const s = strings.workEditor;

const year = (v: string): number | null => (/^\d{1,4}$/.test(v.trim()) ? Number(v.trim()) : null);

/**
 * Everything about a work in one place: its name, what it is, when it was built, where it stands,
 * its website and a note. The team has its own editor (opened from here), and the work can be
 * deleted (its images stay; they lose the work).
 */
export function WorkEditor({ work, open, onOpenChange }: { work: ProjectInfo; open: boolean; onOpenChange: (open: boolean) => void }) {
  const execute = useExecute();
  const navigate = useNavigate();
  const [name, setName] = useState(work.name);
  const [kind, setKind] = useState(work.kind);
  const [start, setStart] = useState(work.yearStart != null && work.yearStart !== work.yearEnd ? String(work.yearStart) : "");
  const [end, setEnd] = useState(String(work.yearEnd ?? work.yearStart ?? ""));
  const [place, setPlace] = useState<Place>(() => placeOf(work));
  const [website, setWebsite] = useState(work.website ?? "");
  const [note, setNote] = useState(work.note ?? "");
  const [team, setTeam] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const endYear = year(end);
  const startYear = year(start);
  const badRange = startYear != null && endYear != null && startYear > endYear;
  const save = () => {
    if (!name.trim() || badRange) return;
    execute.mutate(
      {
        type: "updateProject",
        projectId: work.id,
        input: workInput(work, {
          name: name.trim(),
          kind,
          yearStart: startYear ?? endYear,
          yearEnd: endYear ?? startYear,
          ...placeInput(place),
          website: website.trim() || null,
          note: note.trim() || null,
        }),
      },
      { onSuccess: () => onOpenChange(false) },
    );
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
            save();
          }}
        >
          <label className="col-span-2 block min-w-0">
            <span className="block text-2xs text-ink-3">{s.name}</span>
            <Input className="mt-1" aria-label={s.name} value={name} onChange={(ev) => setName(ev.target.value)} autoFocus />
          </label>
          <label className="block min-w-0">
            <span className="block text-2xs text-ink-3">{s.kind}</span>
            <KindSelect className="mt-1" size="md" label={s.kind} value={kind} onChange={setKind} />
          </label>
          <div />
          <label className="block min-w-0">
            <span className="block text-2xs text-ink-3">{s.end}</span>
            <Input className="mt-1" aria-label={s.end} inputMode="numeric" placeholder="2011" value={end} onChange={(ev) => setEnd(ev.target.value)} />
          </label>
          <label className="block min-w-0">
            <span className="block text-2xs text-ink-3">{s.start}</span>
            <Input className="mt-1" aria-label={s.start} inputMode="numeric" placeholder={s.startHint} value={start} onChange={(ev) => setStart(ev.target.value)} />
          </label>
          {badRange && <p className="col-span-2 -mt-2 text-sm text-danger">{s.badRange}</p>}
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
              <Button variant="ghost" className="text-danger" onClick={() => setDeleting(true)}>
                {s.delete}
              </Button>
            )}
            <span className="flex-1" />
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              {s.cancel}
            </Button>
            <Button variant="primary" type="submit" disabled={!name.trim() || badRange || execute.isPending}>
              {s.save}
            </Button>
          </div>
        </form>
      </Dialog>
      <TeamEditor project={work} open={team} onOpenChange={setTeam} />
    </>
  );
}
