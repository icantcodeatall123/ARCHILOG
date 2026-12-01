// A work's team: who designed, made, engineered, built and commissioned it.
// The dialog edits a draft; Save writes the whole list in one command, so one undo restores it.
import { useId, useMemo, useRef, useState } from "react";
import type { CreditRole, CreditView, PersonInfo, ProjectInfo } from "@/ipc/types";
import { useExecute, usePeople } from "@/ipc/queries";
import { scoreAll } from "@/lib/fuzzy";
import { cn } from "@/lib/utils";
import { strings } from "@/strings";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select } from "@/components/ui/controls";
import { Tooltip } from "@/components/ui/tooltip";
import { IconChevron, IconClose } from "@/components/icons";

/** Roles in the order the editor offers them, grouped by discipline. */
export const ROLE_GROUPS: { label: string; roles: CreditRole[] }[] = [
  { label: strings.team.groups.design, roles: ["architect", "artist", "designer", "design_architect", "associate_architect", "project_architect", "landscape_architect", "interior_designer"] },
  { label: strings.team.groups.engineering, roles: ["structural_engineer", "services_engineer", "facade_engineer", "lighting_designer"] },
  { label: strings.team.groups.delivery, roles: ["contractor", "client", "collaborator", "other"] },
];
const ALL_ROLES = new Set<string>(ROLE_GROUPS.flatMap((g) => g.roles));
const ARCHITECT_ROLES = new Set<string>(ROLE_GROUPS[0]!.roles);

/** Label for a stored role; unknown roles read as words. */
export function roleLabel(role: string): string {
  return strings.team.roles[role] ?? role.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
}

/** Who a work is by, shown beside its name: its architects, artists, or designers. */
export function leadArchitects(credits: CreditView[]): CreditView[] {
  const lead = credits.filter((c) => c.role === "architect" || c.role === "design_architect" || c.role === "artist" || c.role === "designer");
  const pick = lead.length ? lead : credits.filter((c) => ARCHITECT_ROLES.has(c.role));
  return pick.filter((c, i) => pick.findIndex((x) => x.personId === c.personId) === i);
}

/** Credits grouped by role, in the order each role first appears. */
export function groupCredits(credits: CreditView[]): { role: string; label: string; people: CreditView[] }[] {
  const out: { role: string; label: string; people: CreditView[] }[] = [];
  for (const c of credits) {
    const g = out.find((x) => x.role === c.role);
    if (g) {
      if (!g.people.some((p) => p.personId === c.personId)) g.people.push(c);
    } else out.push({ role: c.role, label: roleLabel(c.role), people: [c] });
  }
  return out;
}

export function RoleOptions() {
  return ROLE_GROUPS.map((g) => (
    <optgroup key={g.label} label={g.label}>
      {g.roles.map((r) => (
        <option key={r} value={r}>
          {roleLabel(r)}
        </option>
      ))}
    </optgroup>
  ));
}

export function TeamEditor({ project, open, onOpenChange }: { project: ProjectInfo; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={strings.team.dialogTitle} description={strings.team.dialogDescription(project.name)} className="w-[min(640px,calc(100vw-48px))]">
      <TeamForm project={project} onDone={() => onOpenChange(false)} />
    </Dialog>
  );
}

type Member = { key: number; personId: string; name: string; role: CreditRole };
type Option = { kind: "person"; person: PersonInfo } | { kind: "create"; firm: boolean };

function TeamForm({ project, onDone }: { project: ProjectInfo; onDone: () => void }) {
  const t = strings.team;
  const people = usePeople();
  const execute = useExecute();
  const listId = useId();
  // Rows from the saved team use their index as key; rows added here count on from there.
  const nextKey = useRef(project.credits.length);
  const initial = useMemo(
    () => project.credits.map((c, i) => ({ key: i, personId: c.personId, name: c.name, role: (ALL_ROLES.has(c.role) ? c.role : "other") as CreditRole })),
    [project.credits],
  );
  const [members, setMembers] = useState<Member[]>(initial);
  const [newRole, setNewRole] = useState<CreditRole>(() => (initial.some((m) => ARCHITECT_ROLES.has(m.role)) ? "collaborator" : "architect"));
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);

  const kindOf = useMemo(() => new Map((people.data ?? []).map((p) => [p.id, p.kind])), [people.data]);
  const query = q.trim();
  const options: Option[] = useMemo(() => {
    if (!query) return [];
    const found = (people.data ?? [])
      .map((p) => ({ p, sc: scoreAll(query, p.name, p.aliases) }))
      .filter((x) => x.sc > 0)
      .sort((a, b) => b.sc - a.sc)
      .slice(0, 6)
      .map((x): Option => ({ kind: "person", person: x.p }));
    const exact = (people.data ?? []).some((p) => p.name.toLowerCase() === query.toLowerCase());
    return exact ? found : [...found, { kind: "create", firm: false }, { kind: "create", firm: true }];
  }, [query, people.data]);
  const listOpen = focused && options.length > 0;

  const dirty = JSON.stringify(members.map((m) => [m.personId, m.role])) !== JSON.stringify(initial.map((m) => [m.personId, m.role]));

  const flash = (text: string) => {
    setNotice(text);
    window.setTimeout(() => setNotice((n) => (n === text ? null : n)), 2400);
  };

  const add = (personId: string, name: string) => {
    if (members.some((m) => m.personId === personId && m.role === newRole)) {
      flash(t.already);
      return;
    }
    setMembers((ms) => [...ms, { key: nextKey.current++, personId, name, role: newRole }]);
    setQ("");
    setActive(0);
  };

  const choose = (o: Option) => {
    if (o.kind === "person") return add(o.person.id, o.person.name);
    const name = query;
    execute.mutate(
      { type: "createPerson", input: { name, kind: o.firm ? "firm" : "person", professions: ARCHITECT_ROLES.has(newRole) ? ["architect"] : [] } },
      { onSuccess: (r) => r.created[0] && add(r.created[0], name) },
    );
  };

  const move = (i: number, d: -1 | 1) =>
    setMembers((ms) => {
      const j = i + d;
      if (j < 0 || j >= ms.length) return ms;
      const out = [...ms];
      [out[i], out[j]] = [out[j]!, out[i]!];
      return out;
    });

  const save = () => {
    const seen = new Set<string>();
    const credits = members.filter((m) => !seen.has(`${m.personId}:${m.role}`) && seen.add(`${m.personId}:${m.role}`)).map((m) => ({ personId: m.personId, role: m.role }));
    execute.mutate({ type: "setProjectCredits", projectId: project.id, credits }, { onSuccess: onDone });
  };

  return (
    <div>
      <div className="flex items-start gap-2">
        <div className="relative min-w-0 flex-1">
          <Input
            autoFocus
            role="combobox"
            aria-expanded={listOpen}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={listOpen ? `${listId}-${active}` : undefined}
            aria-label={t.search}
            placeholder={t.search}
            value={q}
            disabled={execute.isPending}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onChange={(e) => {
              setQ(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (!options.length) return;
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((a) => (a + 1) % options.length);
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((a) => (a - 1 + options.length) % options.length);
              } else if (e.key === "Enter") {
                e.preventDefault();
                const o = options[active];
                if (o) choose(o);
              }
            }}
          />
          {listOpen && (
            <ul id={listId} role="listbox" aria-label={t.search} className="al-scroll absolute top-full left-0 z-10 mt-1.5 max-h-[264px] w-max max-w-[min(44rem,calc(100vw-32px))] min-w-full rounded-lg border border-line bg-raised p-inset-list shadow-popover">
              {options.map((o, i) => (
                <li
                  key={o.kind === "person" ? o.person.id : o.firm ? "create-firm" : "create-person"}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  // Keep focus in the input so typing continues after a pick.
                  onMouseDown={(e) => e.preventDefault()}
                  onPointerEnter={() => setActive(i)}
                  onClick={() => choose(o)}
                  className={cn("flex h-9 cursor-default items-center justify-between gap-4 rounded-sm px-2.5 text-base", i === active && "bg-hover")}
                >
                  {o.kind === "person" ? (
                    <>
                      <span className="truncate">{o.person.name}</span>
                      <span className="caps shrink-0 text-2xs text-ink-3">{[o.person.kind === "firm" ? t.firm : null, o.person.country].filter(Boolean).join(" / ")}</span>
                    </>
                  ) : (
                    <span className="flex min-w-0 items-center gap-2.5">
                      <span aria-hidden className="text-brand">
                        +
                      </span>
                      <span className="truncate">{o.firm ? t.createFirm(query) : t.createPerson(query)}</span>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
        <Select wrapperClassName="w-[200px] shrink-0" aria-label={t.roleForNew} value={newRole} onChange={(e) => setNewRole(e.target.value as CreditRole)}>
          <RoleOptions />
        </Select>
      </div>

      <div className="mt-6 flex h-5 items-baseline justify-between gap-4">
        <span className="caps text-2xs text-ink-3">{t.members(members.length)}</span>
        <span role="status" className="text-sm text-ink-3">
          {notice}
        </span>
      </div>
      <ul className="al-scroll -mx-2 mt-1.5 max-h-[min(420px,48vh)] min-h-[276px]" aria-label={t.heading}>
        {members.length === 0 && <li className="px-2 py-3 text-sm text-ink-3">{t.none}</li>}
        {members.map((m, i) => (
          <li key={m.key} className="flex items-center gap-3 rounded-md px-2 py-1.5 hover:bg-hover">
            <span className="tabular w-5 shrink-0 text-right text-xs text-ink-4">{i + 1}</span>
            <span className="min-w-0 flex-1 truncate text-base">
              {m.name}
              {kindOf.get(m.personId) === "firm" && <span className="caps ml-2 text-2xs text-ink-3">{t.firm}</span>}
            </span>
            <Select size="sm" wrapperClassName="w-[188px] shrink-0" aria-label={t.roleOf(m.name)} value={m.role} onChange={(e) => setMembers((ms) => ms.map((x) => (x.key === m.key ? { ...x, role: e.target.value as CreditRole } : x)))}>
              <RoleOptions />
            </Select>
            <span className="flex shrink-0 items-center">
              <Tooltip label={t.moveUp(m.name)} hint={false}>
                <Button variant="ghost" size="iconSm" aria-label={t.moveUp(m.name)} disabled={i === 0} onClick={() => move(i, -1)}>
                  <IconChevron dir="up" />
                </Button>
              </Tooltip>
              <Tooltip label={t.moveDown(m.name)} hint={false}>
                <Button variant="ghost" size="iconSm" aria-label={t.moveDown(m.name)} disabled={i === members.length - 1} onClick={() => move(i, 1)}>
                  <IconChevron dir="down" />
                </Button>
              </Tooltip>
              <Tooltip label={t.remove(m.name)} hint={false}>
                <Button variant="ghost" size="iconSm" aria-label={t.remove(m.name)} onClick={() => setMembers((ms) => ms.filter((x) => x.key !== m.key))}>
                  <IconClose />
                </Button>
              </Tooltip>
            </span>
          </li>
        ))}
      </ul>

      <div className="mt-6 flex justify-end gap-3">
        <Button variant="ghost" onClick={onDone}>
          {t.cancel}
        </Button>
        <Button variant="primary" disabled={!dirty || execute.isPending} onClick={save}>
          {t.save}
        </Button>
      </div>
    </div>
  );
}
