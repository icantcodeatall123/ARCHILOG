// Look up: ask Wikidata (online, only on a press, D-082) about a work's name and fill a form in
// from what it knows. Used by the new-work form and by Edit work.
import { useState } from "react";
import { api, errorMessage } from "@/ipc";
import type { CreditRole, Domain, PersonInfo, TagInfo, WorkCandidate } from "@/ipc/types";
import { fold } from "@/lib/fuzzy";
import type { useExecute } from "@/ipc/queries";
import { US_STATES, isUnitedStates } from "@/lib/places";
import { defaultRole, isArtType, kindFromTypes } from "@/lib/works";
import { strings } from "@/strings";
import { cityLine } from "@/components/Links";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { IconClose, IconSearch } from "@/components/icons";

const l = strings.lookup;

/**
 * The place a form holds, for the lookup to put works there first. A city typed with its state
 * ("Saint Louis, MO") gives the state too, when the State field is empty.
 */
export function placeHint(p: { city: string; region: string; country: string }) {
  const [city = "", ...rest] = p.city.split(",").map((x) => x.trim());
  let state = p.region.trim();
  if (!state && rest.length && (isUnitedStates(p.country) || !p.country.trim())) {
    const code = rest.at(-1)!.toUpperCase();
    state = US_STATES.find(([name, c]) => c === code || name.toUpperCase() === code)?.[0] ?? "";
  }
  const near = { city: city || null, state: state || null, country: p.country.trim() || null };
  return near.city || near.state || near.country ? near : null;
}

type Lookup = { query: string; status: "busy" | "done" | "error"; items: WorkCandidate[]; error?: string };

/** The state of one lookup: run it for a name, close it. A late answer for an older name is dropped. */
export function useWorkLookup() {
  const [lookup, setLookup] = useState<Lookup | null>(null);
  const run = (name: string, place?: { city: string; region: string; country: string }) => {
    const q = name.trim();
    if (!q) return;
    setLookup({ query: q, status: "busy", items: [] });
    api
      .lookupWork(q, place ? placeHint(place) : null)
      .then((items) => setLookup((cur) => (cur?.query === q ? { query: q, status: "done", items } : cur)))
      .catch((err: unknown) => setLookup((cur) => (cur?.query === q ? { query: q, status: "error", items: [], error: errorMessage(err) } : cur)));
  };
  return { lookup, run, close: () => setLookup(null) };
}

/** The Look up button, beside a work's name field. */
export function LookupButton({ name, busy, onClick }: { name: string; busy: boolean; onClick: () => void }) {
  return (
    <Tooltip label={name.trim() ? l.hint : l.typeFirst}>
      <Button variant="secondary" className="shrink-0" aria-label={l.action} disabled={busy} onClick={onClick}>
        <IconSearch />
        {l.action}
      </Button>
    </Tooltip>
  );
}

/** What Wikidata found for a name: pick one to fill the form in. */
export function LookupResults({ state, onUse, onClose }: { state: Lookup; onUse: (c: WorkCandidate) => void; onClose: () => void }) {
  return (
    <div className="col-span-2 -mt-1 overflow-hidden rounded-md border border-line bg-surface">
      <div className="flex min-h-8 items-center justify-between gap-2 border-b border-line py-1 pr-1 pl-3">
        <span role="status" className="text-xs text-ink-3">
          {state.status === "busy" ? l.busy : state.status === "error" ? state.error : state.items.length ? l.pick : l.none(state.query)}
        </span>
        <Tooltip label={l.close} hint={false}>
          <Button variant="ghost" size="iconSm" aria-label={l.close} onClick={onClose}>
            <IconClose />
          </Button>
        </Tooltip>
      </div>
      {state.items.length > 0 && (
        <ul className="al-scroll max-h-[260px] p-inset-list" aria-label={l.pick}>
          {state.items.map((c) => {
            const by = [...c.architects, ...c.makers].slice(0, 2).join(", ");
            const facts = [by, c.year, cityLine(c.city, c.state, c.country)].filter(Boolean).join(" / ");
            return (
              <li key={c.wikidataId}>
                <button type="button" aria-label={l.use(c.name)} onClick={() => onUse(c)} className="block w-full rounded-sm px-2.5 py-1.5 text-left hover:bg-hover">
                  <span className="block text-sm [overflow-wrap:anywhere]">{c.name}</span>
                  {c.description && <span className="block text-xs text-ink-3 [overflow-wrap:anywhere]">{c.description}</span>}
                  {facts && <span className="mt-0.5 block text-2xs text-ink-2 [overflow-wrap:anywhere]">{facts}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** What a found work is, who it is by, and in what role (an architect, or a maker in the kind's role). */
export function readCandidate(c: WorkCandidate, asked: Domain) {
  // A painting is art whatever the form said; a sculpture stays where the form has it.
  const domain: Domain = isArtType(c.types) ? "art" : asked;
  const kind = kindFromTypes(c.types, domain);
  const by = c.architects.length ? c.architects : c.makers;
  const role: CreditRole | null = c.architects.length ? (kind === "landscape" ? "landscape_architect" : "architect") : c.makers.length ? (defaultRole(kind) === "architect" ? "designer" : defaultRole(kind)) : null;
  return { domain, kind, by, role };
}

/** Credits for these names: a person already in the library is used, anyone else is added. */
export async function creditsFor(names: string[], role: CreditRole, people: PersonInfo[], execute: ReturnType<typeof useExecute>): Promise<{ personId: string; role: CreditRole }[]> {
  const credits: { personId: string; role: CreditRole }[] = [];
  for (const n of [...new Set(names.map((x) => x.trim()).filter(Boolean))]) {
    const known = people.find((p) => p.name.toLowerCase() === n.toLowerCase());
    const id = known?.id ?? (await execute.mutateAsync({ type: "createPerson", input: { name: n, professions: role.includes("architect") ? ["architect"] : [] } })).created[0];
    if (id) credits.push({ personId: id, role });
  }
  return credits;
}

/**
 * The Types tags for what Wikidata says a work is: "railway station" is a Train station (an alias),
 * "art museum" a Museum (the last words). Groups are left out: "Transportation" says too little.
 */
export function suggestTypes(types: string[], tags: TagInfo[]): TagInfo[] {
  const named = new Map<string, TagInfo>();
  for (const t of tags) {
    if (t.facetKey !== "types" || t.hidden || !t.parentId) continue;
    for (const n of [t.name, ...t.aliases]) if (!named.has(fold(n).trim())) named.set(fold(n).trim(), t);
  }
  const out: TagInfo[] = [];
  for (const raw of types) {
    const words = fold(raw).split(/\s+/).filter(Boolean);
    for (let i = 0; i < words.length; i++) {
      const hit = named.get(words.slice(i).join(" "));
      if (hit) {
        if (!out.includes(hit)) out.push(hit);
        break;
      }
    }
  }
  return out.slice(0, 4);
}
