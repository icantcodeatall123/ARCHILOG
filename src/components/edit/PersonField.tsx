import { useMemo, useState } from "react";
import { useExecute, usePeople } from "@/ipc/queries";
import { scoreAll } from "@/lib/fuzzy";
import { cn } from "@/lib/utils";
import { strings } from "@/strings";
import { Input } from "@/components/ui/controls";

type Option = { kind: "person"; id: string; name: string; note: string } | { kind: "create"; firm: boolean };

/**
 * Find a person or firm by typing, or add one. The matches list sits under the field (it is
 * part of the panel, not a pop-up over it). Enter takes the first match; with no match it adds
 * the typed name as a person.
 */
export function PersonField({
  placeholder,
  professions = [],
  autoFocus,
  onPick,
  onCancel,
}: {
  placeholder: string;
  /** Professions given to a person created here. */
  professions?: ("architect" | "photographer")[];
  autoFocus?: boolean;
  onPick: (personId: string, name: string) => void;
  onCancel?: () => void;
}) {
  const people = usePeople();
  const execute = useExecute();
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const t = strings.team;
  const query = q.trim();
  const options: Option[] = useMemo(() => {
    if (!query) return [];
    const all = people.data ?? [];
    const found = all
      .map((p) => ({ p, sc: scoreAll(query, p.name, p.aliases) }))
      .filter((x) => x.sc > 0)
      .sort((a, b) => b.sc - a.sc)
      .slice(0, 6)
      .map((x): Option => ({ kind: "person", id: x.p.id, name: x.p.name, note: [x.p.kind === "firm" ? t.firm : null, x.p.country].filter(Boolean).join(" / ") }));
    const exact = all.some((p) => p.name.toLowerCase() === query.toLowerCase());
    return exact ? found : [...found, { kind: "create", firm: false }, { kind: "create", firm: true }];
  }, [query, people.data, t.firm]);

  const done = (id: string, name: string) => {
    setQ("");
    setActive(0);
    onPick(id, name);
  };
  const choose = (o: Option) => {
    if (o.kind === "person") return done(o.id, o.name);
    const name = query;
    execute.mutate({ type: "createPerson", input: { name, kind: o.firm ? "firm" : "person", professions } }, { onSuccess: (r) => r.created[0] && done(r.created[0], name) });
  };

  return (
    <div>
      <Input
        autoFocus={autoFocus}
        value={q}
        placeholder={placeholder}
        aria-label={placeholder}
        disabled={execute.isPending}
        spellCheck={false}
        onChange={(e) => {
          setQ(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && options.length) {
            e.preventDefault();
            setActive((a) => (a + 1) % options.length);
          } else if (e.key === "ArrowUp" && options.length) {
            e.preventDefault();
            setActive((a) => (a - 1 + options.length) % options.length);
          } else if (e.key === "Enter") {
            e.preventDefault();
            const o = options[active];
            if (o) choose(o);
          } else if (e.key === "Escape") {
            // Clears what was typed first; a second press closes the field.
            e.stopPropagation();
            if (q) setQ("");
            else onCancel?.();
          }
        }}
      />
      {options.length > 0 && (
        <ul role="listbox" aria-label={placeholder} className="mt-1.5">
          {options.map((o, i) => (
            <li
              key={o.kind === "person" ? o.id : o.firm ? "create-firm" : "create-person"}
              role="option"
              aria-selected={i === active}
              // Focus stays in the field, so typing continues after a pick.
              onMouseDown={(e) => e.preventDefault()}
              onPointerEnter={() => setActive(i)}
              onClick={() => choose(o)}
              className={cn("flex min-h-8 cursor-default items-center justify-between gap-3 rounded-sm px-2.5 py-1 text-sm", i === active && "bg-hover")}
            >
              {o.kind === "person" ? (
                <>
                  <span className="min-w-0 [overflow-wrap:anywhere]">{o.name}</span>
                  <span className="caps shrink-0 text-2xs text-ink-3">{o.note}</span>
                </>
              ) : (
                <span className="flex min-w-0 items-center gap-2">
                  <span aria-hidden className="text-brand">
                    +
                  </span>
                  <span className="min-w-0 [overflow-wrap:anywhere]">{o.firm ? t.createFirm(query) : t.createPerson(query)}</span>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
