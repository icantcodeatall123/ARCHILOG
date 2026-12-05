import { useState } from "react";
import { useProjects } from "@/ipc/queries";
import { strings } from "@/strings";
import { Button } from "@/components/ui/button";
import { WorkEditor } from "@/components/edit/WorkEditor";
import { PersonEditor } from "@/screens/settings/Manage";
import { useSubject } from "./SubjectFacts";

/**
 * When the library is filtered to exactly one work or one person, that thing can be edited from
 * here: the filtered library stands in for a page of its own (D-119).
 */
export function FilterActions({ query }: { query: string }) {
  const projects = useProjects();
  const [editing, setEditing] = useState(false);
  const { work, person } = useSubject(query);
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
