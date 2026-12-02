import { CONTEXTS } from "@/lib/snipFrame";
import { workFacts } from "@/lib/works";
import { usePlaceText } from "@/lib/useCityLabel";
import { Count } from "@/components/ui/count";
import { titleCase } from "@/lib/titleCase";
import { IconArrow } from "@/components/icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { api, errorMessage } from "@/ipc";
import { saveSettings, useAppInfo, useExecute, useFacetCounts, useFacets, usePeople, useProjects, useRoots, useSettings, useTags, useUpdateStatus } from "@/ipc/queries";
import { keys } from "@/ipc/keys";
import type { AppSettings, BackupInfo } from "@/ipc/types";
import { EDITABLE, SHORTCUTS, comboFromEvent, effectiveKeys, isReserved } from "@/lib/shortcuts";
import { cn } from "@/lib/utils";
import { useUiStore, type MotionPref, type ThemePref } from "@/state/ui";
import { strings } from "@/strings";
import { Button } from "@/components/ui/button";
import { Input, Segmented, Select, Slider, Switch } from "@/components/ui/controls";
import { Dialog } from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";
import { addFolders } from "./WelcomeScreen";
import { openAdd } from "@/components/intake/AddDialog";
import { restartToUpdate } from "@/components/shell/UpdateButton";
import { PeopleManager, WorksManager } from "./settings/Manage";

const s = strings.settings;

const SECTIONS = [
  { id: "folders", label: s.sections.folders },
  { id: "works", label: s.sections.works },
  { id: "people", label: s.sections.people },
  { id: "tags", label: s.sections.tags },
  { id: "unused", label: s.sections.unused },
  { id: "appearance", label: s.sections.appearance },
  { id: "browsing", label: s.sections.browsing },
  { id: "keyboard", label: s.sections.keyboard },
  { id: "keywords", label: s.sections.keywords },
  { id: "storage", label: s.sections.storage },
  { id: "data", label: s.sections.data },
  { id: "about", label: s.sections.about },
] as const;

const bytes = (v: number | null) => {
  const n = v ?? 0;
  return n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round(n / 1e3)} KB`;
};

export function SettingsScreen() {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<string>("folders");
  // Highlight the last section whose heading has scrolled near the top.
  useEffect(() => {
    const root = scrollRef.current;
    if (!root) return;
    const onScroll = () => {
      const top = root.getBoundingClientRect().top;
      let current: string = SECTIONS[0].id;
      root.querySelectorAll<HTMLElement>("section[id^='settings-']").forEach((el) => {
        if (el.getBoundingClientRect().top - top <= 120) current = el.id.replace("settings-", "");
      });
      // At the very bottom, the last section is the one being read.
      if (root.scrollTop + root.clientHeight >= root.scrollHeight - 4) current = SECTIONS[SECTIONS.length - 1]!.id;
      setActive(current);
    };
    root.addEventListener("scroll", onScroll, { passive: true });
    return () => root.removeEventListener("scroll", onScroll);
  }, []);
  return (
    <div className="flex h-full min-h-0">
      <nav className="w-[var(--al-rail-w)] shrink-0 border-r border-line bg-surface py-7" aria-label={s.title}>
        <h1 className="display px-6 pb-5 text-3xl font-bold" style={{ letterSpacing: "var(--al-tracking-display)" }}>
          {titleCase(s.title)}
        </h1>
        {SECTIONS.map((sec) => (
          <button
            key={sec.id}
            type="button"
            aria-current={active === sec.id || undefined}
            onClick={() => {
              const h = scrollRef.current?.querySelector<HTMLElement>(`#settings-${sec.id}-h`);
              h?.scrollIntoView({ block: "start" });
              h?.focus({ preventScroll: true });
              setActive(sec.id);
            }}
            className={cn("flex w-full px-6 text-left text-sm transition-colors duration-[var(--al-dur-fast)]", active === sec.id ? "text-ink underline decoration-brand decoration-2 underline-offset-4" : "text-ink-2 hover:text-ink")}
            style={{ height: "var(--al-index-row-h)" }}
          >
            {titleCase(sec.label)}
          </button>
        ))}
      </nav>
      <div ref={scrollRef} className="al-scroll min-w-0 flex-1 px-10 pb-24">
        <div className="max-w-4xl">
          <Folders />
          <Section id="works" title={s.sections.works} intro={s.worksIntro}>
            <WorksManager />
          </Section>
          <Section id="people" title={s.sections.people} intro={s.peopleIntro}>
            <PeopleManager />
          </Section>
          <TagsSection />
          <Unused />
          <Appearance />
          <Browsing />
          <Keyboard />
          <Keywords />
          <Storage />
          <Data />
          <About />
        </div>
      </div>
    </div>
  );
}

function Section({ id, title, intro, children }: { id: string; title: string; intro?: string; children: React.ReactNode }) {
  return (
    <section id={`settings-${id}`} className="scroll-mt-6 border-b border-line py-8" aria-labelledby={`settings-${id}-h`}>
      <h2 id={`settings-${id}-h`} tabIndex={-1} className="scroll-mt-6 font-display text-md font-bold text-ink focus:outline-none">
        {titleCase(title)}
      </h2>
      {intro && <p className="mt-1.5 max-w-2xl text-md text-ink-2">{intro}</p>}
      <div className="mt-5">{children}</div>
    </section>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-2.5">
      <div className="min-w-[200px] flex-1">
        <div className="text-base text-ink">{label}</div>
        {hint && <div className="text-sm text-ink-3">{hint}</div>}
      </div>
      <div className="flex flex-wrap items-center gap-3">{children}</div>
    </div>
  );
}

function useSave() {
  const client = useQueryClient();
  return (patch: Partial<AppSettings>) => saveSettings(client, patch).catch((e) => toast.error(errorMessage(e)));
}

// ---- Library folders --------------------------------------------------------------------------

function Folders() {
  const roots = useRoots();
  const client = useQueryClient();
  const [removing, setRemoving] = useState<{ id: string; path: string } | null>(null);
  const refresh = () => void client.invalidateQueries({ queryKey: ["roots"] });
  const act = (f: () => Promise<unknown>) => f().then(refresh, (e) => toast.error(errorMessage(e)));
  return (
    <Section id="folders" title={s.sections.folders} intro={s.foldersIntro}>
      <ul className="divide-y divide-line border-y border-line">
        {(roots.data ?? []).map((r) => (
          <li key={r.id} className="py-4">
            <div className="flex items-start justify-between gap-6">
              <div className="min-w-0">
                <div className="text-base text-ink [overflow-wrap:anywhere]">{r.path}</div>
                <div className="mt-1 flex flex-wrap gap-x-4 text-sm text-ink-3">
                  <span className={cn(r.status === "offline" && "text-danger")}>{s.rootStatus[r.status] ?? r.status}</span>
                  {r.picks ? <span className="tabular">{s.picked(r.picks.length)}</span> : <span className="tabular">{s.files(r.fileCount)}</span>}
                  {r.missingCount > 0 && <span className="tabular text-danger">{s.missing(r.missingCount)}</span>}
                  {r.cloudCount > 0 && <span className="tabular">{s.cloud(r.cloudCount)}</span>}
                  {r.errorCount > 0 && <span className="tabular">{s.errors(r.errorCount)}</span>}
                  {r.lastScanAt && <span>{s.lastScan(new Date(r.lastScanAt).toLocaleString())}</span>}
                </div>
              </div>
              <div className="flex shrink-0 gap-1">
                {r.picks && (
                  <Button variant="ghost" size="sm" aria-label={s.addWholeFolderFor(r.path)} onClick={() => void addFolders([r.path], client)}>
                    {s.addWholeFolder}
                  </Button>
                )}
                <Button variant="ghost" size="sm" aria-label={s.rescanFor(r.path)} onClick={() => act(() => api.rescanRoot(r.id))}>
                  {s.rescan}
                </Button>
                <Button variant="dangerQuiet" size="sm" aria-label={s.removeFor(r.path)} onClick={() => setRemoving({ id: r.id, path: r.path })}>
                  {s.remove}
                </Button>
              </div>
            </div>
            <div className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(280px,1fr))] gap-x-8 gap-y-2">
              <label className="flex items-center gap-3 text-sm text-ink-2">
                <span className="shrink-0 whitespace-nowrap">{s.watch}</span>
                <Select
                  size="sm"
                  value={r.watchMode}
                  onChange={(e) => act(() => api.updateRoot(r.id, { watchMode: e.target.value }))}
                >
                  <option value="events">{s.watchModes.events}</option>
                  <option value="polling">{s.watchModes.polling}</option>
                  <option value="paused">{s.watchModes.paused}</option>
                </Select>
              </label>
              <label className="flex items-center gap-3 text-sm text-ink-2">
                <Switch checked={r.readCloudOnly} onChange={(v) => act(() => api.updateRoot(r.id, { readCloudOnly: v }))} label={`${s.readCloud}: ${r.path}`} />
                {s.readCloud}
              </label>
              {!r.picks && <Exclusions value={r.exclusions} onSave={(ex) => act(() => api.updateRoot(r.id, { exclusions: ex }))} />}
            </div>
          </li>
        ))}
      </ul>
      <div className="mt-4 flex items-center gap-3">
        <Button variant="primary" onClick={() => openAdd()}>
          {s.addFolder}
        </Button>
        <span className="text-sm text-ink-3">{s.readOnlyNote}</span>
      </div>
      <Dialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)} title={s.removeTitle} description={removing ? s.removeBody(removing.path) : undefined}>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setRemoving(null)}>
            {strings.collections.cancel}
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              const r = removing!;
              setRemoving(null);
              act(() => api.removeRoot(r.id));
            }}
          >
            {s.remove}
          </Button>
        </div>
      </Dialog>
    </Section>
  );
}

function Exclusions({ value, onSave }: { value: string[]; onSave: (v: string[]) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? value.join(", ");
  return (
    <label className="col-span-full flex items-center gap-3 text-sm text-ink-2">
      <span className="shrink-0">{s.exclusions}</span>
      <Input
        value={text}
        placeholder={s.exclusionsPlaceholder}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (draft !== null) {
            const next = draft.split(",").map((x) => x.trim()).filter(Boolean);
            if (next.join(",") !== value.join(",")) onSave(next);
          }
          setDraft(null);
        }}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        className="h-7 text-sm"
      />
    </label>
  );
}

// ---- Appearance -------------------------------------------------------------------------------

function Appearance() {
  const ui = useUiStore();
  return (
    <Section id="appearance" title={s.sections.appearance}>
      <Row label={s.theme} hint={s.themeHint}>
        <Segmented<ThemePref>
          label={s.theme}
          value={ui.theme}
          onChange={(theme) => ui.set({ theme })}
          options={[
            { value: "light", label: s.themes.light },
            { value: "dark", label: s.themes.dark },
            { value: "system", label: s.themes.system },
          ]}
        />
      </Row>
      <Row label={s.motion} hint={s.motionHint}>
        <Segmented<MotionPref>
          label={s.motion}
          value={ui.reducedMotion}
          onChange={(reducedMotion) => ui.set({ reducedMotion })}
          options={[
            { value: "system", label: s.motions.system },
            { value: "reduce", label: s.motions.reduce },
            { value: "full", label: s.motions.full },
          ]}
        />
      </Row>
      <Row label={s.scale}>
        <Segmented<string>
          label={s.scale}
          value={String(ui.uiScale)}
          onChange={(v) => ui.set({ uiScale: Number(v) })}
          options={["0.9", "1", "1.1", "1.25"].map((v) => ({ value: v, label: `${Math.round(Number(v) * 100)}%` }))}
        />
      </Row>
      <Row label={s.captions} hint={s.captionsHint}>
        <Switch checked={ui.captions} onChange={(captions) => ui.set({ captions })} label={s.captions} />
      </Row>
    </Section>
  );
}

// ---- Browsing ---------------------------------------------------------------------------------

function Browsing() {
  const settings = useSettings();
  const save = useSave();
  const ui = useUiStore();
  const d = settings.data;
  const [dup, setDup] = useState<number | null>(null);
  return (
    <Section id="browsing" title={s.sections.browsing}>
      <Row label={strings.grid.contextSetting} hint={strings.grid.contextHint}>
        <Segmented<string>
          label={strings.grid.contextSetting}
          value={String(ui.snipContext)}
          onChange={(v) => ui.set({ snipContext: Number(v) })}
          options={CONTEXTS.map((c) => ({ value: String(c), label: strings.grid.contextValue(c) }))}
        />
      </Row>
      <Row label={strings.grid.paddingSetting} hint={strings.grid.paddingHint}>
        <Segmented<string>
          label={strings.grid.paddingSetting}
          value={String(ui.cropPadding)}
          onChange={(v) => ui.set({ cropPadding: Number(v) })}
          options={["0", "0.05", "0.1", "0.2", "0.35"].map((v) => ({ value: v, label: strings.grid.paddingValue(Number(v)) }))}
        />
      </Row>
      <Row label={s.hideEmpty} hint={s.hideEmptyHint}>
        <Switch checked={d?.hideEmptyIndexValues ?? false} onChange={(v) => void save({ hideEmptyIndexValues: v })} label={s.hideEmpty} />
      </Row>
      <Row label={s.hoverPreview} hint={s.hoverPreviewHint}>
        <Switch checked={d?.indexHoverPreview ?? true} onChange={(v) => void save({ indexHoverPreview: v })} label={s.hoverPreview} />
      </Row>
      <Row label={s.duplicates} hint={s.duplicatesHint}>
        <Slider label={s.duplicates} min={0} max={16} step={1} value={16 - (dup ?? d?.duplicateThreshold ?? 8)} onChange={(v) => setDup(16 - v)} onCommit={(v) => void save({ duplicateThreshold: 16 - v }).then(() => setDup(null))} className="w-40" />
      </Row>
    </Section>
  );
}

// ---- Keyboard ---------------------------------------------------------------------------------

function Keyboard() {
  const settings = useSettings();
  const save = useSave();
  const overrides = useMemo(() => settings.data?.shortcuts ?? {}, [settings.data]);
  const [recording, setRecording] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ id: string; text: string } | null>(null);
  const stop = () => {
    setRecording(null);
    setProblem(null);
  };
  // Recording happens on the focused Change button itself, so dialogs and fields elsewhere
  // keep their keys; stopping the event there also keeps the app's own shortcuts quiet.
  const record = (id: string, e: React.KeyboardEvent) => {
    if (e.key === "Tab") return; // moving on cancels (blur)
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape") return stop();
    const combo = comboFromEvent(e.nativeEvent);
    if (!combo) return;
    if (isReserved(combo)) return setProblem({ id, text: s.reserved(combo) });
    const taken = SHORTCUTS.find((x) => x.id !== id && effectiveKeys(x.id, overrides).toLowerCase() === combo.toLowerCase());
    if (taken) return setProblem({ id, text: s.conflict(combo, taken.label) });
    stop();
    void save({ shortcuts: { ...overrides, [id]: combo } });
  };
  const groups = [...new Set(SHORTCUTS.map((x) => x.group))];
  return (
    <Section id="keyboard" title={s.sections.keyboard} intro={s.keyboardIntro}>
      {groups.map((g) => (
        <div key={g} className="mb-5">
          <h3 className="mb-1 text-2xs font-medium text-ink-3">{titleCase(g)}</h3>
          <ul>
            {SHORTCUTS.filter((x) => x.group === g).map((x) => {
              const keys = effectiveKeys(x.id, overrides);
              const editable = EDITABLE.has(x.id);
              const active = recording === x.id;
              return (
                <li key={x.id} className="border-b border-line">
                  <div className="flex h-9 items-center gap-4">
                    <span className="min-w-0 flex-1 truncate text-base text-ink">{x.label}</span>
                    {active ? <span className="text-xs text-brand">{s.pressKeys}</span> : <Kbd keys={keys} />}
                    {editable ? (
                      <span className="flex w-36 justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={active ? s.recordingFor(x.label) : s.changeFor(x.label)}
                          aria-pressed={active}
                          onClick={() => (active ? stop() : (setProblem(null), setRecording(x.id)))}
                          onKeyDown={active ? (e) => record(x.id, e) : undefined}
                          onBlur={active ? stop : undefined}
                        >
                          {active ? strings.collections.cancel : s.change}
                        </Button>
                        {overrides[x.id] && !active && (
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={s.resetFor(x.label)}
                            onClick={() => {
                              const next = { ...overrides };
                              delete next[x.id];
                              void save({ shortcuts: next });
                            }}
                          >
                            {s.reset}
                          </Button>
                        )}
                      </span>
                    ) : (
                      <span className="w-36" />
                    )}
                  </div>
                  <p role="status" aria-live="polite" className={cn("text-sm text-danger", problem?.id === x.id ? "pb-2" : "sr-only")}>
                    {problem?.id === x.id ? problem.text : active ? s.pressKeys : ""}
                  </p>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </Section>
  );
}

// ---- Tags ----------------------------------------------------------------------------------------

/** The facets at a glance, and the way into the tag manager. */
/**
 * People and works that nothing points to: made by a lookup or a typo and never used. A person
 * counts as used when credited on a work or an image, or tied to a firm; a work when it has images.
 * The starter catalog is left out (it has its own switch).
 */
function Unused() {
  const people = usePeople();
  const projects = useProjects();
  const counts = useFacetCounts("");
  const execute = useExecute();
  const place = usePlaceText();
  const credited = useMemo(() => {
    const ids = new Set<string>();
    for (const p of projects.data ?? []) for (const c of p.credits) ids.add(c.personId);
    for (const f of counts.data ?? []) {
      if (f.key !== "photographers" && f.key !== "architects") continue;
      for (const v of f.values) {
        if (v.count > 0) {
          ids.add(v.id);
          ids.add(v.label);
        }
      }
    }
    return ids;
  }, [projects.data, counts.data]);
  const ready = !!people.data && !!projects.data && !!counts.data;
  const idlePeople = ready ? (people.data ?? []).filter((p) => !p.isStarter && !credited.has(p.id) && !credited.has(p.name) && p.firms.length === 0 && p.members.length === 0) : [];
  const idleWorks = ready ? (projects.data ?? []).filter((p) => !p.isStarter && p.assetCount === 0) : [];
  const row = (key: string, name: string, note: string, onDelete: () => void) => (
    <li key={key} className="flex items-center justify-between gap-4 border-b border-line py-2 last:border-b-0">
      <span className="min-w-0">
        <span className="block truncate text-base text-ink">{name}</span>
        {note && <span className="block truncate text-sm text-ink-3">{note}</span>}
      </span>
      <Button variant="dangerQuiet" size="sm" className="shrink-0" aria-label={s.deleteUnusedLabel(name)} onClick={onDelete}>
        {s.deleteUnused}
      </Button>
    </li>
  );
  return (
    <Section id="unused" title={s.sections.unused} intro={s.unusedIntro}>
      {ready && idlePeople.length + idleWorks.length === 0 && <p className="text-sm text-ink-3">{s.unusedNone}</p>}
      {idlePeople.length > 0 && (
        <>
          <h3 className="mb-1 text-2xs font-medium text-ink-3">{titleCase(s.unusedPeople)}</h3>
          <ul className="mb-6 border-t border-line">{idlePeople.map((p) => row(p.id, p.name, "", () => execute.mutate({ type: "deletePerson", personId: p.id })))}</ul>
        </>
      )}
      {idleWorks.length > 0 && (
        <>
          <h3 className="mb-1 text-2xs font-medium text-ink-3">{titleCase(s.unusedWorks)}</h3>
          <ul className="border-t border-line">
            {idleWorks.map((p) => row(p.id, p.name, workFacts(p, place), () => execute.mutate({ type: "deleteProject", projectId: p.id })))}
          </ul>
        </>
      )}
    </Section>
  );
}

function TagsSection() {
  const tags = useTags();
  const facets = useFacets();
  const navigate = useNavigate();
  const set = useUiStore((st) => st.set);
  const open = (facetId: string | null) => {
    set({ tagFacet: facetId });
    void navigate({ to: "/tags" });
  };
  const count = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of tags.data ?? []) m.set(t.facetId, (m.get(t.facetId) ?? 0) + 1);
    return m;
  }, [tags.data]);
  return (
    <Section id="tags" title={s.sections.tags} intro={s.tagsIntro}>
      <ul className="divide-y divide-line border-y border-line">
        {[...(facets.data ?? [])]
          .sort((a, b) => a.sortOrder - b.sortOrder)
          .map((f) => (
            <li key={f.id}>
              <button type="button" aria-label={s.openFacet(f.name)} onClick={() => open(f.id)} className="group flex w-full items-baseline justify-between gap-6 py-2.5 text-left">
                <span className="flex min-w-0 items-start">
                  <span className="text-base text-ink group-hover:text-brand">{f.name}</span>
                  {(count.get(f.id) ?? 0) > 0 && <Count size="sm" value={count.get(f.id)!} label={s.tagCount(count.get(f.id)!)} />}
                </span>
                {!f.showInIndex && <span className="text-sm text-ink-3">{s.facetHidden}</span>}
              </button>
            </li>
          ))}
      </ul>
      <div className="mt-4">
        <Button variant="secondary" onClick={() => open(null)}>
          {s.manageTags}
        </Button>
      </div>
    </Section>
  );
}

// ---- Keyword mapping ---------------------------------------------------------------------------

function Keywords() {
  const mappings = useQuery({ queryKey: keys.keywordMappings, queryFn: api.keywordMappings });
  const tags = useTags();
  const facets = useFacets();
  const execute = useExecute();
  const [keyword, setKeyword] = useState("");
  const [tagLabel, setTagLabel] = useState("");
  // Tag names repeat across facets (Atrium is a space and an element): label them with the facet.
  const facetName = useMemo(() => new Map((facets.data ?? []).map((f) => [f.id, f.name])), [facets.data]);
  const labelOf = useCallback((t: { name: string; facetId: string }) => s.tagInFacet(t.name, facetName.get(t.facetId) ?? ""), [facetName]);
  const byId = useMemo(() => new Map((tags.data ?? []).map((t) => [t.id, t])), [tags.data]);
  const byLabel = useMemo(() => new Map((tags.data ?? []).filter((t) => !t.hidden).map((t) => [labelOf(t).toLowerCase(), t])), [tags.data, labelOf]);
  const tag = byLabel.get(tagLabel.trim().toLowerCase());
  const q = keyword.trim().toLowerCase();
  const list = (mappings.data ?? []).filter((m) => !q || m.keyword.toLowerCase().includes(q));
  const existing = (mappings.data ?? []).find((m) => m.keyword.toLowerCase() === q);
  const add = () => {
    if (!keyword.trim() || !tag) return;
    execute.mutate({ type: "setKeywordMapping", keyword: keyword.trim(), tagId: tag.id });
    setKeyword("");
    setTagLabel("");
  };
  return (
    <Section id="keywords" title={s.sections.keywords} intro={s.keywordsIntro}>
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <Input value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder={s.keyword} aria-label={s.keywordFilter} className="w-48" />
        <span className="text-ink-3" aria-hidden>
          <IconArrow />
        </span>
        <Input value={tagLabel} onChange={(e) => setTagLabel(e.target.value)} placeholder={s.tag} aria-label={s.tag} list="settings-tag-names" className="w-64" />
        <datalist id="settings-tag-names">
          {[...byLabel.entries()].map(([, t]) => (
            <option key={t.id} value={labelOf(t)} />
          ))}
        </datalist>
        <Button variant="secondary" type="submit" disabled={!keyword.trim() || !tag}>
          {s.addMapping}
        </Button>
        {existing && tag && existing.tagId !== tag.id && <span className="text-sm text-ink-3">{s.replaces(existing.tagId ? labelOf(byId.get(existing.tagId) ?? { name: "?", facetId: "" }) : s.ignored)}</span>}
      </form>
      {list.length > 0 && (
        <ul className="mt-4 border-t border-line">
          {list.map((m) => {
            const target = m.tagId ? byId.get(m.tagId) : undefined;
            const to = target ? labelOf(target) : s.ignored;
            return (
              <li key={m.keyword} className="flex h-9 items-center gap-4 border-b border-line">
                <span className="min-w-0 flex-1 truncate text-base text-ink" title={m.keyword}>
                  {m.keyword}
                </span>
                <span className="flex min-w-0 flex-1 items-center gap-1.5 text-sm text-ink-2" title={to}>
                  <span className="shrink-0 text-ink-3">
                    <IconArrow />
                  </span>
                  <span className="truncate">{to}</span>
                </span>
                <Button variant="ghost" size="sm" aria-label={s.removeMapping(m.keyword)} onClick={() => execute.mutate({ type: "setKeywordMapping", keyword: m.keyword, tagId: null })}>
                  {s.remove}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}

// ---- Storage ----------------------------------------------------------------------------------

function Storage() {
  const info = useQuery({ queryKey: keys.cacheInfo, queryFn: api.cacheInfo });
  const client = useQueryClient();
  const save = useSave();
  const [limit, setLimit] = useState<number | null>(null);
  const shown = limit ?? info.data?.limitGb ?? 5;
  const refresh = () => void client.invalidateQueries({ queryKey: ["cacheInfo"] });
  return (
    <Section id="storage" title={s.sections.storage} intro={s.storageIntro}>
      <Row label={s.cacheUsed} hint={info.data ? s.cacheEntries(info.data.entries) : undefined}>
        <span className="tabular text-base text-ink">{info.data ? bytes(info.data.bytes) : " "}</span>
      </Row>
      <Row label={s.cacheLimit} hint={s.cacheLimitHint}>
        <span className="tabular w-14 text-right text-sm text-ink-2">{shown} GB</span>
        <Slider
          label={s.cacheLimit}
          min={1}
          max={50}
          step={1}
          value={shown}
          onChange={(v) => setLimit(v)}
          className="w-48"
        />
        <Button
          variant="ghost"
          size="sm"
          disabled={limit === null}
          onClick={() =>
            void save({ cacheLimitGb: shown })
              .then(() => api.trimCache())
              .then(() => {
                setLimit(null);
                refresh();
              })
          }
        >
          {s.apply}
        </Button>
      </Row>
      <div className="mt-3 flex gap-2">
        <Button variant="secondary" onClick={() => api.clearCache().then(() => { toast(s.cacheCleared); refresh(); }, (e) => toast.error(errorMessage(e)))}>{s.clearCache}</Button>
        <Button variant="ghost" onClick={() => void api.openAppFolder("cache").catch((e) => toast.error(errorMessage(e)))}>
          {s.openCache}
        </Button>
      </div>
    </Section>
  );
}

// ---- Backups and data --------------------------------------------------------------------------

function Data() {
  const list = useQuery({ queryKey: keys.backups, queryFn: api.backups });
  const client = useQueryClient();
  const [restoring, setRestoring] = useState<BackupInfo | null>(null);
  const [restarting, setRestarting] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const all = list.data ?? [];
  // Manual backups are never rotated: they always show, with the newest automatic ones.
  const shown = showAll ? all : all.filter((b, i) => i < 15 || b.reason === "manual");
  const when = (b: BackupInfo) => new Date(b.createdAt).toLocaleString();
  const why = (b: BackupInfo) => s.reasons[b.reason] ?? b.reason;
  const [integrity, setIntegrity] = useState<string | null>(null);
  const run = async <T,>(f: () => Promise<T>, ok?: (r: T) => string | null) => {
    try {
      const r = await f();
      const msg = ok?.(r);
      if (msg) toast(msg, { duration: 6000 });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <Section id="data" title={s.sections.data} intro={s.dataIntro}>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={() => run(api.createBackup, () => { void client.invalidateQueries({ queryKey: keys.backups }); return s.backedUp; })}>{s.backupNow}</Button>
        <Button variant="ghost" onClick={() => run(api.integrityCheck, (r) => { setIntegrity(r ?? s.integrityOk); return null; })}>
          {s.checkIntegrity}
        </Button>
      </div>
      {integrity && (
        <p role="status" className={cn("mt-2 text-sm", integrity === s.integrityOk ? "text-ink-2" : "text-danger")}>
          {integrity}
        </p>
      )}
      <h3 className="mt-6 mb-1 text-2xs font-medium text-ink-3">{titleCase(s.backups)}</h3>
      <ul className="border-t border-line">
        {shown.map((b) => (
          <li key={b.fileName} className="flex h-9 items-center gap-4 border-b border-line text-sm">
            <span className="tabular w-44 shrink-0 text-ink">{when(b)}</span>
            <span className="min-w-0 flex-1 truncate text-ink-3">{why(b)}</span>
            <span className="tabular text-ink-3">{bytes(b.bytes)}</span>
            <Button variant="ghost" size="sm" disabled={restarting} aria-label={s.restoreFor(when(b), why(b))} onClick={() => setRestoring(b)}>
              {s.restore}
            </Button>
          </li>
        ))}
        {list.data && list.data.length === 0 && <li className="py-3 text-sm text-ink-3">{s.noBackups}</li>}
      </ul>
      {!showAll && shown.length < all.length && (
        <button type="button" className="mt-2 text-xs text-ink-2 hover:text-ink" onClick={() => setShowAll(true)}>
          {s.showOlder(all.length - shown.length)}
        </button>
      )}
      {restarting && (
        <p role="status" className="mt-2 text-sm text-ink-2">
          {s.restoring}
        </p>
      )}
      <h3 className="mt-6 mb-2 text-2xs font-medium text-ink-3">{titleCase(s.exchange)}</h3>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={() => run(api.exportLibraryJson, (p) => (p ? strings.menu.exported(p) : null))}>{s.exportJson}</Button>
        <Button
          variant="secondary"
          onClick={() =>
            run(api.importLibraryJson, (r) => {
              if (!r) return null;
              void client.invalidateQueries();
              return s.imported(r.imagesMatched, r.imagesNotFound, r.boxesAdded);
            })
          }
        >
          {s.importJson}
        </Button>
        <Button variant="secondary" onClick={() => run(() => api.exportCsv(""), (p) => (p ? strings.menu.exported(p) : null))}>{s.exportCsv}</Button>
      </div>
      <p className="mt-2 text-sm text-ink-3">{s.exchangeHint}</p>
      <h3 className="mt-6 mb-2 text-2xs font-medium text-ink-3">{titleCase(s.folders)}</h3>
      <div className="flex flex-wrap gap-2">
        {(["data", "backups", "logs"] as const).map((w) => (
          <Button key={w} variant="ghost" onClick={() => void api.openAppFolder(w).catch((e) => toast.error(errorMessage(e)))}>
            {s.openFolder[w]}
          </Button>
        ))}
      </div>
      <Dialog open={!!restoring} onOpenChange={(o) => !o && setRestoring(null)} title={s.restoreTitle} description={restoring ? s.restoreBody(when(restoring), why(restoring)) : undefined}>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setRestoring(null)}>
            {strings.collections.cancel}
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              const name = restoring!.fileName;
              setRestoring(null);
              setRestarting(true);
              // The app restarts when this succeeds; on failure the buttons come back.
              void run(() => api.restoreBackup(name)).finally(() => setRestarting(false));
            }}
          >
            {s.restoreConfirm}
          </Button>
        </div>
      </Dialog>
    </Section>
  );
}

// ---- About ------------------------------------------------------------------------------------

function About() {
  const info = useAppInfo();
  const update = useUpdateStatus();
  const d = info.data;
  const u = update.data;
  const up = strings.update;
  return (
    <Section id="about" title={s.sections.about}>
      <dl className="grid grid-cols-[160px_minmax(0,1fr)] gap-x-6 gap-y-2 text-sm">
        <dt className="text-ink-3">{s.version}</dt>
        <dd className="tabular text-ink">{d ? `${d.name} ${d.version}` : " "}</dd>
        <dt className="text-ink-3">{up.build}</dt>
        <dd className="tabular text-ink">{d?.build}</dd>
        <dt className="text-ink-3">{up.updates}</dt>
        <dd className="text-ink">
          {!u ? " " : !u.enabled ? up.unavailable : u.ready ? up.waiting : up.upToDate}
          {u?.ready && (
            <Button variant="primary" size="sm" className="ml-3" onClick={() => void restartToUpdate()}>
              {up.restart}
            </Button>
          )}
        </dd>
        <dt className="text-ink-3">{s.dataFolder}</dt>
        <dd className="text-ink [overflow-wrap:anywhere]">{d?.dataDir}</dd>
        <dt className="text-ink-3">{s.cacheFolder}</dt>
        <dd className="text-ink [overflow-wrap:anywhere]">{d?.cacheDir}</dd>
      </dl>
      <p className="mt-4 max-w-2xl text-sm text-ink-3">
        {s.privacy} {up.how}
      </p>
      <Button variant="secondary" className="mt-5" onClick={() => useUiStore.getState().set({ tourOpen: true })}>
        {strings.tour.open}
      </Button>
    </Section>
  );
}
