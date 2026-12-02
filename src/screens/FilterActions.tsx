import { useState } from "react";
import { usePeople, useProjects } from "@/ipc/queries";
import { partsOf } from "@/lib/queryText";
import { strings } from "@/strings";
import { Button } from "@/components/ui/button";
import { WorkEditor } from "@/components/edit/WorkEditor";
import { PersonEditor } from "@/screens/settings/Manage";

/**
 * When the library is filtered to exactly one work or one person, that thing can be edited from
 * here: the filtered library stands in for a page of its own (D-119).
 */
export function FilterActions({ query }: { query: string }) {
  const projects = useProjects();
  const people = usePeople();
  const [editing, setEditing] = useState(false);
  const parts = partsOf(query);
  const only = parts.length === 1 && !parts[0]!.negated && parts[0]!.groups.length === 1 && parts[0]!.groups[0]!.length === 1 ? parts[0]! : null;
  const value = only?.groups[0]![0]!.toLowerCase();
  const work = only?.field === "building" ? projects.data?.find((p) => p.name.toLowerCase() === value) : undefined;
  const person = only?.field === "architect" || only?.field === "photographer" ? people.data?.find((p) => p.name.toLowerCase() === value) : undefined;
  if (!work && !person) return null;
  return (
    <>
      <Button className="shrink-0" onClick={() => setEditing(true)}>
        {work ? strings.manage.editWork : strings.manage.editPerson}
      </Button>
      {editing && work && <WorkEditor key={work.id} work={work} open onOpenChange={setEditing} />}
      {editing && person && (
        <PersonEditor key={person.id} person={person} works={(projects.data ?? []).filter((p) => p.credits.some((c) => c.personId === person.id)).length} onClose={() => setEditing(false)} />
      )}
    </>
  );
}
