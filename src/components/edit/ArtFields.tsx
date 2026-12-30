// What only a work of art has (D-168): the lines of its museum label. Shared by the new-work form
// and Edit work, with the choice of which half of the library the work is in.
import { useMemo } from "react";
import type { Domain } from "@/ipc/types";
import { useProjects } from "@/ipc/queries";
import { strings } from "@/strings";
import { Input, Segmented } from "@/components/ui/controls";

const s = strings.workEditor;

export type ArtLabel = { medium: string; dimensions: string; heldAt: string };

export const artLabelOf = (p?: { medium?: string | null; dimensions?: string | null; heldAt?: string | null }): ArtLabel => ({ medium: p?.medium ?? "", dimensions: p?.dimensions ?? "", heldAt: p?.heldAt ?? "" });

/** The label as a work input. Empty text clears a line; architecture has none of them. */
export const artInput = (domain: Domain, l: ArtLabel) => (domain === "art" ? { domain, medium: l.medium.trim(), dimensions: l.dimensions.trim(), heldAt: l.heldAt.trim() } : { domain, medium: "", dimensions: "", heldAt: "" });

/** Art or architecture. Null: some of each. */
export function DomainChoice({ value, onChange }: { value: Domain | null; onChange: (d: Domain) => void }) {
  const d = strings.domain;
  return (
    <Segmented<Domain>
      label={d.of}
      value={value}
      onChange={onChange}
      options={[
        { value: "art", label: d.art },
        { value: "architecture", label: d.architecture },
      ]}
    />
  );
}

/** Art or architecture, for one work. */
export function DomainField({ value, onChange }: { value: Domain; onChange: (d: Domain) => void }) {
  return (
    <div className="col-span-2 flex items-center gap-4">
      <span className="text-2xs text-ink-3">{strings.domain.of}</span>
      <DomainChoice value={value} onChange={onChange} />
    </div>
  );
}

export function ArtFields({ value, onChange }: { value: ArtLabel; onChange: (l: ArtLabel) => void }) {
  const projects = useProjects();
  const known = useMemo(() => {
    const of = (k: "medium" | "heldAt") => [...new Set((projects.data ?? []).map((p) => p[k]).filter((v): v is string => !!v))].sort();
    return { medium: of("medium"), heldAt: of("heldAt") };
  }, [projects.data]);
  const field = (k: keyof ArtLabel, label: string, placeholder: string, list?: string[]) => (
    <label className={k === "heldAt" ? "col-span-2 block min-w-0" : "block min-w-0"}>
      <span className="block text-2xs text-ink-3">{label}</span>
      <Input className="mt-1" aria-label={label} value={value[k]} placeholder={placeholder} spellCheck={false} list={list ? `archilog-${k}` : undefined} onChange={(ev) => onChange({ ...value, [k]: ev.target.value })} />
      {list && (
        <datalist id={`archilog-${k}`}>
          {list.map((v) => (
            <option key={v} value={v} />
          ))}
        </datalist>
      )}
    </label>
  );
  return (
    <>
      {field("medium", s.medium, s.mediumPlaceholder, known.medium)}
      {field("dimensions", s.dimensions, s.dimensionsPlaceholder)}
      {field("heldAt", s.heldAt, s.heldAtPlaceholder, known.heldAt)}
    </>
  );
}
