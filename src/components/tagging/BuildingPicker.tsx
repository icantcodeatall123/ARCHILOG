import { useMemo, useState } from "react";
import { useExecute, usePeople, useProjects } from "@/ipc/queries";
import { scoreAll } from "@/lib/fuzzy";
import { cn } from "@/lib/utils";
import { useRecent } from "@/state/recent";
import { strings } from "@/strings";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/controls";

/** Set the building of the selection, with type-ahead and inline create. */
export function BuildingPicker({ assetIds, onDone }: { assetIds: string[]; onDone: () => void }) {
  const projects = useProjects();
  const people = usePeople();
  const execute = useExecute();
  const recent = useRecent();
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const [form, setForm] = useState<{ name: string; architect: string; year: string; city: string; country: string } | null>(null);
  const s = strings.tagging;

  const rows = useMemo(() => {
    const all = projects.data ?? [];
    if (!q.trim()) {
      const ids = recent.buildings;
      const rec = ids.map((id) => all.find((p) => p.id === id)).filter((p) => !!p);
      return [...rec, ...all.filter((p) => !ids.includes(p.id))].slice(0, 30);
    }
    return all
      .map((p) => ({ p, sc: Math.max(scoreAll(q, p.name, p.aliases), scoreAll(q, p.credits.map((c) => c.name).join(" ")) - 20) }))
      .filter((x) => x.sc > 0)
      .sort((a, b) => b.sc - a.sc)
      .slice(0, 30)
      .map((x) => x.p);
  }, [q, projects.data, recent.buildings]);

  const set = (projectId: string | null) => {
    execute.mutate({ type: "setBuilding", assetIds, projectId }, { onSuccess: onDone });
    if (projectId) recent.useBuilding(projectId);
  };

  const create = () => {
    if (!form) return;
    const name = form.name.trim();
    if (!name) return;
    const arch = (people.data ?? []).find((p) => p.name.toLowerCase() === form.architect.trim().toLowerCase());
    const proceed = (personId: string | null) =>
      execute.mutate(
        {
          type: "createProject",
          input: {
            name,
            yearEnd: form.year ? Number(form.year) : null,
            city: form.city.trim() || null,
            country: form.country.trim() || null,
          },
          credits: personId ? [{ personId, role: "architect" }] : [],
        },
        { onSuccess: (r) => r.created[0] && set(r.created[0]) },
      );
    if (arch || !form.architect.trim()) proceed(arch?.id ?? null);
    else execute.mutate({ type: "createPerson", input: { name: form.architect.trim() } }, { onSuccess: (r) => proceed(r.created[0] ?? null) });
  };

  if (form) {
    const field = (k: keyof typeof form, label: string, extra?: React.InputHTMLAttributes<HTMLInputElement>) => (
      <label className="block">
        <span className="caps text-2xs text-ink-3">{label}</span>
        <Input className="mt-1.5" value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} {...extra} />
      </label>
    );
    return (
      <form
        className="grid grid-cols-2 gap-x-4 gap-y-3.5 p-5"
        onSubmit={(e) => {
          e.preventDefault();
          create();
        }}
      >
        <div className="col-span-2">{field("name", s.buildingName, { autoFocus: true, required: true })}</div>
        <div className="col-span-2">
          {field("architect", s.architect, { list: "archilog-people" })}
          <datalist id="archilog-people">
            {(people.data ?? []).map((p) => (
              <option key={p.id} value={p.name} />
            ))}
          </datalist>
        </div>
        {field("year", s.year, { inputMode: "numeric", pattern: "\\d{1,4}" })}
        {field("city", s.city)}
        <div className="col-span-2">{field("country", s.country)}</div>
        <div className="col-span-2 mt-2 flex justify-end gap-4">
          <Button variant="ghost" onClick={() => setForm(null)}>
            {s.cancel}
          </Button>
          <Button variant="primary" type="submit">
            {s.createAndSet}
          </Button>
        </div>
      </form>
    );
  }

  const total = rows.length + 1;
  return (
    <div className="flex min-h-0 flex-col">
      <div className="px-4 pt-3 pb-2">
        <Input
          autoFocus
          value={q}
          placeholder={s.buildingPlaceholder}
          aria-label={s.buildingPlaceholder}
          onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((a) => Math.min(total - 1, a + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(0, a - 1));
            } else if (e.key === "Enter") {
              e.preventDefault();
              const p = rows[active];
              if (p) set(p.id);
              else setForm({ name: q.trim(), architect: "", year: "", city: "", country: "" });
            }
          }}
        />
      </div>
      <ul role="listbox" className="al-scroll max-h-[340px] px-inset-list pb-inset-list">
        {rows.map((p, i) => (
          <li key={p.id} role="option" aria-selected={i === active} onPointerEnter={() => setActive(i)} onClick={() => set(p.id)} className={cn("flex h-10 cursor-default items-center justify-between gap-3 rounded-sm px-2.5", i === active && "bg-hover")}>
            <span className="truncate text-base">{p.name}</span>
            <span className="caps shrink-0 text-2xs text-ink-3">{[p.credits[0]?.name, p.yearEnd ?? p.yearStart, p.city].filter(Boolean).join(" / ")}</span>
          </li>
        ))}
        <li
          role="option"
          aria-selected={active === rows.length}
          onPointerEnter={() => setActive(rows.length)}
          onClick={() => setForm({ name: q.trim(), architect: "", year: "", city: "", country: "" })}
          className={cn("flex h-10 cursor-default items-center gap-3 px-2 text-base", active === rows.length && "bg-hover")}
        >
          <span className="text-brand">+</span>
          {q.trim() ? s.createNamed(q.trim()) : s.newBuilding}
        </li>
        <li>
          <button type="button" className="caps w-full px-2 py-2 text-left text-2xs text-ink-3 hover:text-ink" onClick={() => set(null)}>
            {s.clearBuilding}
          </button>
        </li>
      </ul>
    </div>
  );
}
