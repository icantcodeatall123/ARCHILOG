import { useEffect, useState } from "react";
import { motion } from "motion/react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { AppSettings, FacetCounts } from "@/ipc/types";
import { errorMessage } from "@/ipc";
import { keys } from "@/ipc/keys";
import { saveSettings, useSettings } from "@/ipc/queries";
import { Count } from "@/components/ui/count";
import { Swatch, swatchWord } from "@/components/ui/swatch";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/controls";
import { EditToggle } from "@/components/ui/editToggle";
import { MoveButtons, railItem } from "@/components/ui/rail";
import { useCityLabel } from "@/lib/useCityLabel";
import { titleCase } from "@/lib/titleCase";
import { clauseState, toggleClause } from "@/lib/queryText";
import { isDefaultSidebar, moveSection, sidebarPatch, sidebarSections, type SidebarSection } from "@/lib/sidebarLayout";
import { motionTokens, useReduceMotion } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/state/ui";
import { strings } from "@/strings";

/**
 * The library's left sidebar: the values of the results, by facet, to narrow them with. The
 * pencil at its foot arranges it: which sections show, and in what order (D-145).
 */
export function FacetSidebar({ data, query, onQuery }: { data: FacetCounts[]; query: string; onQuery: (q: string) => void }) {
  const cityLabel = useCityLabel();
  const client = useQueryClient();
  const settings = useSettings();
  const [editing, setEditing] = useState(false);
  const sections = sidebarSections(data, settings.data?.sidebarOrder ?? [], settings.data?.sidebarHidden ?? []);
  const facets = sections.filter((s) => s.shown).map((s) => data.find((f) => f.key === s.key)).filter((f): f is FacetCounts => !!f);
  const s = strings.sidebar;

  // Esc ends arranging, unless something above the library has it (the Index, Quick Look, the viewer, a dialog).
  useEffect(() => {
    if (!editing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const st = useUiStore.getState();
      if (st.indexOpen || st.quickLook || st.viewer || document.querySelector("[role='dialog']")) return;
      setEditing(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [editing]);

  // Shown at once, then saved; a failed save puts the saved arrangement back.
  const arrange = (next: SidebarSection[] | null) => {
    const patch = next ? sidebarPatch(next) : { sidebarOrder: [], sidebarHidden: [] };
    const current = client.getQueryData<AppSettings>(keys.settings);
    if (current) client.setQueryData<AppSettings>(keys.settings, { ...current, ...patch });
    saveSettings(client, patch).catch((e: unknown) => {
      toast.error(errorMessage(e));
      void client.invalidateQueries({ queryKey: keys.settings });
    });
  };

  // A pick adds the value to its field (element:arch+ceiling); picking it again takes it out.
  const pick = (clause: string, exclude: boolean) => {
    const next = toggleClause(query, clause, exclude);
    if (next !== query.trim()) onQuery(next);
  };

  return (
    <div className="relative w-[264px] shrink-0 border-r border-line bg-surface">
      <aside className="al-scroll h-full px-4 pt-[24px] pb-20" aria-label="Facets">
        {editing ? (
          <Arrange sections={sections} onChange={arrange} />
        ) : (
          facets.map((f) => {
            // What the search is filtered on comes first and is never cut off by the limit.
            const marked = f.values.map((v) => ({ v, state: clauseState(query, v.clause) }));
            const picked = marked.filter((x) => x.state);
            const shown = [...picked, ...marked.filter((x) => !x.state && x.v.count > 0)].slice(0, Math.max(8, picked.length));
            if (shown.length === 0) return null;
            return (
              <section key={f.key} className="mb-6">
                <h2 className="mb-2 px-2 font-display text-md font-bold text-ink">{titleCase(f.name)}</h2>
                <ul>
                  {shown.map(({ v, state }) => (
                    <li key={v.id}>
                      <button
                        type="button"
                        data-drop={dropTarget(f.key, v.id)}
                        aria-pressed={state === "on"}
                        title={`${v.clause} (${state ? strings.grid.pickedHint : strings.grid.pickHint})`}
                        onClick={(e) => pick(v.clause, e.altKey)}
                        className={cn(
                          "relative flex w-full items-start rounded-sm px-2 py-1.5 text-left text-base text-ink-2 transition-colors duration-[var(--al-dur-fast)] hover:bg-surface-2 hover:text-brand",
                          state === "on" && "bg-canvas font-medium text-ink before:absolute before:inset-y-1.5 before:left-0 before:w-(--al-accent-line) before:rounded-full before:bg-brand hover:bg-canvas",
                          state === "off" && "text-danger line-through",
                        )}
                      >
                        {f.key === "colors" && <Swatch word={swatchWord(v.label)} className="mt-[0.45em] mr-2" />}
                        <span className="truncate">{f.key === "cities" ? cityLabel(v.label) : v.label}</span>
                        <Count size="sm" value={v.count} />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })
        )}
      </aside>
      <EditToggle editing={editing} onToggle={() => setEditing(!editing)} editLabel={s.edit} doneLabel={s.done} side="top" className="absolute right-4 bottom-4 z-10" />
    </div>
  );
}

/**
 * Every section the sidebar can show, each with a switch, in order: the same row as a facet in
 * the tag manager (name, move up and down, switch).
 */
function Arrange({ sections, onChange }: { sections: SidebarSection[]; onChange: (next: SidebarSection[] | null) => void }) {
  const reduce = useReduceMotion();
  const m = motionTokens();
  const s = strings.sidebar;
  return (
    <motion.div initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1, transition: { duration: m.durFast, ease: m.easeOut } }}>
      <h2 className="mb-1 px-2 font-display text-md font-bold text-ink">{titleCase(s.title)}</h2>
      <p className="mb-3 px-2 text-sm text-ink-3">{s.hint}</p>
      <ul>
        {sections.map((sec, i) => {
          const name = titleCase(sec.name);
          return (
            <motion.li key={sec.key} layout={reduce ? false : "position"} transition={m.glideMove} className={railItem(false, "group relative gap-2 pr-1 pl-2")} style={{ height: "var(--al-index-row-h)" }}>
              <span className={cn("min-w-0 flex-1 truncate", !sec.shown && "text-ink-3")} title={name}>
                {name}
              </span>
              <MoveButtons
                upLabel={s.up(name)}
                downLabel={s.down(name)}
                first={i === 0}
                last={i === sections.length - 1}
                onMove={(by) => onChange(moveSection(sections, i, by))}
                className="absolute right-11 rounded-sm bg-surface opacity-0 transition-opacity duration-[var(--al-dur-fast)] group-focus-within:opacity-100 group-hover:bg-surface-2 group-hover:opacity-100 before:pointer-events-none before:absolute before:inset-y-0 before:right-full before:w-5 before:bg-linear-to-l before:from-surface before:to-transparent group-hover:before:from-surface-2"
              />
              <Switch checked={sec.shown} onChange={(v) => onChange(sections.map((x) => (x.key === sec.key ? { ...x, shown: v } : x)))} label={s.show(name)} />
            </motion.li>
          );
        })}
      </ul>
      <Button variant="ghost" size="sm" className="mt-3 ml-1" disabled={isDefaultSidebar(sections)} onClick={() => onChange(null)}>
        {s.reset}
      </Button>
    </motion.div>
  );
}

/** Sidebar values that accept dropped cards. */
function dropTarget(facetKey: string, id: string): string | undefined {
  if (facetKey === "buildings") return `building:${id}`;
  if (facetKey === "collections") return `collection:${id}`;
  if (["architects", "photographers", "cities", "countries", "decade", "orientation", "has-boxes", "status"].includes(facetKey)) return undefined;
  return `tag:${id}`;
}
