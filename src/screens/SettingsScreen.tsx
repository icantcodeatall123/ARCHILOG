import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { api, errorMessage } from "@/ipc";
import { saveSettings, useAppInfo, useExecute, useRoots, useSettings, useTags } from "@/ipc/queries";
import type { AppSettings } from "@/ipc/types";
import { EDITABLE, SHORTCUTS, comboFromEvent, effectiveKeys } from "@/lib/shortcuts";
import { isTauri } from "@/lib/platform";
import { cn } from "@/lib/utils";
import { useUiStore, type MotionPref, type ThemePref } from "@/state/ui";
import { strings } from "@/strings";
import { Button } from "@/components/ui/button";
import { Input, Segmented, Slider, Switch } from "@/components/ui/controls";
import { Dialog } from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";
import { pickFolders } from "./WelcomeScreen";

const s = strings.settings;

const SECTIONS = [
  { id: "folders", label: s.sections.folders },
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
        <h1 className="display px-6 pb-5 text-2xl font-medium uppercase" style={{ letterSpacing: "var(--al-tracking-display)" }}>
          {s.title}
        </h1>
        {SECTIONS.map((sec) => (
          <button
            key={sec.id}
            type="button"
            aria-current={active === sec.id || undefined}
            onClick={() => scrollRef.current?.querySelector(`#settings-${sec.id}`)?.scrollIntoView({ block: "start" })}
            className={cn("caps flex w-full px-6 text-left text-sm transition-colors duration-[var(--al-dur-fast)]", active === sec.id ? "text-ink underline decoration-brand decoration-2 underline-offset-4" : "text-ink-2 hover:text-ink")}
            style={{ height: "var(--al-index-row-h)" }}
          >
            {sec.label}
          </button>
        ))}
      </nav>
      <div ref={scrollRef} className="al-scroll min-w-0 flex-1 px-10 pb-24">
        <div className="max-w-3xl">
          <Folders />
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
      <h2 id={`settings-${id}-h`} className="caps text-md font-semibold text-ink">
        {title}
      </h2>
      {intro && <p className="mt-1.5 max-w-2xl text-md text-ink-2">{intro}</p>}
      <div className="mt-5">{children}</div>
    </section>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-6 py-2.5">
      <div className="min-w-0">
        <div className="text-base text-ink">{label}</div>
        {hint && <div className="text-sm text-ink-3">{hint}</div>}
      </div>
      <div className="flex items-center gap-3">{children}</div>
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
                  <span className="tabular">{s.files(r.fileCount)}</span>
                  {r.missingCount > 0 && <span className="tabular text-danger">{s.missing(r.missingCount)}</span>}
                  {r.cloudCount > 0 && <span className="tabular">{s.cloud(r.cloudCount)}</span>}
                  {r.errorCount > 0 && <span className="tabular">{s.errors(r.errorCount)}</span>}
                  {r.lastScanAt && <span>{s.lastScan(new Date(r.lastScanAt).toLocaleString())}</span>}
                </div>
              </div>
              <div className="flex shrink-0 gap-1">
                <Button variant="ghost" size="sm" onClick={() => act(() => api.rescanRoot(r.id))}>
                  {s.rescan}
                </Button>
                <Button variant="ghost" size="sm" className="text-danger hover:text-danger" onClick={() => setRemoving({ id: r.id, path: r.path })}>
                  {s.remove}
                </Button>
              </div>
            </div>
            <div className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-x-8 gap-y-2">
              <label className="flex items-center gap-3 text-sm text-ink-2">
                {s.watch}
                <select
                  value={r.watchMode}
                  onChange={(e) => act(() => api.updateRoot(r.id, { watchMode: e.target.value }))}
                  className="h-7 border border-line-strong bg-canvas px-1.5 text-sm text-ink"
                >
                  <option value="events">{s.watchModes.events}</option>
                  <option value="polling">{s.watchModes.polling}</option>
                  <option value="paused">{s.watchModes.paused}</option>
                </select>
              </label>
              <label className="flex items-center gap-3 text-sm text-ink-2">
                <Switch checked={r.readCloudOnly} onChange={(v) => act(() => api.updateRoot(r.id, { readCloudOnly: v }))} label={s.readCloud} />
                {s.readCloud}
              </label>
              <Exclusions value={r.exclusions} onSave={(ex) => act(() => api.updateRoot(r.id, { exclusions: ex }))} />
            </div>
          </li>
        ))}
      </ul>
      <div className="mt-4 flex items-center gap-3">
        <Button variant="primary" onClick={() => void pickFolders(client)} disabled={!isTauri()}>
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
  return (
    <Section id="browsing" title={s.sections.browsing}>
      <Row label={strings.grid.padding} hint={strings.grid.paddingHint}>
        <Segmented<string>
          label={strings.grid.padding}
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
        <Slider label={s.duplicates} min={0} max={16} step={1} value={16 - (d?.duplicateThreshold ?? 8)} onChange={(v) => void save({ duplicateThreshold: 16 - v })} className="w-40" />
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
  const [conflict, setConflict] = useState<string | null>(null);
  useEffect(() => {
    if (!recording) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") {
        setRecording(null);
        return;
      }
      const combo = comboFromEvent(e);
      if (!combo) return;
      const taken = SHORTCUTS.find((x) => x.id !== recording && effectiveKeys(x.id, overrides).toLowerCase() === combo.toLowerCase());
      if (taken) {
        setConflict(s.conflict(combo, taken.label));
        return;
      }
      setConflict(null);
      setRecording(null);
      void save({ shortcuts: { ...overrides, [recording]: combo } });
    };
    // Capture: the app's own shortcuts must not fire while recording.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [recording, overrides, save]);
  const groups = [...new Set(SHORTCUTS.map((x) => x.group))];
  return (
    <Section id="keyboard" title={s.sections.keyboard} intro={s.keyboardIntro}>
      {conflict && (
        <p role="alert" className="mb-3 text-sm text-danger">
          {conflict}
        </p>
      )}
      {groups.map((g) => (
        <div key={g} className="mb-5">
          <h3 className="caps mb-1 text-2xs font-semibold text-ink-3">{g}</h3>
          <ul>
            {SHORTCUTS.filter((x) => x.group === g).map((x) => {
              const keys = effectiveKeys(x.id, overrides);
              const editable = EDITABLE.has(x.id);
              return (
                <li key={x.id} className="flex h-9 items-center gap-4 border-b border-line">
                  <span className="min-w-0 flex-1 truncate text-base text-ink">{x.label}</span>
                  {recording === x.id ? <span className="caps text-xs text-brand">{s.pressKeys}</span> : <Kbd keys={keys} />}
                  {editable ? (
                    <span className="flex w-36 justify-end gap-1">
                      <Button variant="ghost" size="sm" onClick={() => { setConflict(null); setRecording(recording === x.id ? null : x.id); }}>
                        {recording === x.id ? strings.collections.cancel : s.change}
                      </Button>
                      {overrides[x.id] && recording !== x.id && (
                        <Button
                          variant="ghost"
                          size="sm"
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
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </Section>
  );
}

// ---- Keyword mapping ---------------------------------------------------------------------------

function Keywords() {
  const mappings = useQuery({ queryKey: ["keywordMappings"], queryFn: api.keywordMappings });
  const tags = useTags();
  const execute = useExecute();
  const client = useQueryClient();
  const [keyword, setKeyword] = useState("");
  const [tagName, setTagName] = useState("");
  const byId = useMemo(() => new Map((tags.data ?? []).map((t) => [t.id, t])), [tags.data]);
  const byName = useMemo(() => new Map((tags.data ?? []).map((t) => [t.name.toLowerCase(), t])), [tags.data]);
  const done = { onSuccess: () => void client.invalidateQueries({ queryKey: ["keywordMappings"] }) };
  const add = () => {
    const tag = byName.get(tagName.trim().toLowerCase());
    if (!keyword.trim() || !tag) return;
    execute.mutate({ type: "setKeywordMapping", keyword: keyword.trim(), tagId: tag.id }, done);
    setKeyword("");
    setTagName("");
  };
  return (
    <Section id="keywords" title={s.sections.keywords} intro={s.keywordsIntro}>
      {(mappings.data ?? []).length > 0 && (
        <ul className="mb-4 border-t border-line">
          {mappings.data!.map((m) => (
            <li key={m.keyword} className="flex h-9 items-center gap-4 border-b border-line">
              <span className="min-w-0 flex-1 truncate text-base text-ink">{m.keyword}</span>
              <span className="min-w-0 flex-1 truncate text-sm text-ink-2">→ {m.tagId ? (byId.get(m.tagId)?.name ?? "?") : s.ignored}</span>
              <Button variant="ghost" size="sm" onClick={() => execute.mutate({ type: "setKeywordMapping", keyword: m.keyword, tagId: null }, done)}>
                {s.remove}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <Input value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder={s.keyword} aria-label={s.keyword} className="w-48" />
        <span className="text-ink-3">→</span>
        <Input value={tagName} onChange={(e) => setTagName(e.target.value)} placeholder={s.tag} aria-label={s.tag} list="settings-tag-names" className="w-56" />
        <datalist id="settings-tag-names">
          {(tags.data ?? []).map((t) => (
            <option key={t.id} value={t.name} />
          ))}
        </datalist>
        <Button type="submit" disabled={!keyword.trim() || !byName.has(tagName.trim().toLowerCase())}>
          {s.addMapping}
        </Button>
      </form>
    </Section>
  );
}

// ---- Storage ----------------------------------------------------------------------------------

function Storage() {
  const info = useQuery({ queryKey: ["cacheInfo"], queryFn: api.cacheInfo });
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
        <Button onClick={() => api.clearCache().then(() => { toast(s.cacheCleared); refresh(); }, (e) => toast.error(errorMessage(e)))}>{s.clearCache}</Button>
        <Button variant="ghost" onClick={() => void api.openAppFolder("cache").catch((e) => toast.error(errorMessage(e)))}>
          {s.openCache}
        </Button>
      </div>
    </Section>
  );
}

// ---- Backups and data --------------------------------------------------------------------------

function Data() {
  const list = useQuery({ queryKey: ["backups"], queryFn: api.backups });
  const client = useQueryClient();
  const [restoring, setRestoring] = useState<string | null>(null);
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
        <Button onClick={() => run(api.createBackup, () => { void client.invalidateQueries({ queryKey: ["backups"] }); return s.backedUp; })}>{s.backupNow}</Button>
        <Button variant="ghost" onClick={() => run(api.integrityCheck, (r) => { setIntegrity(r ?? s.integrityOk); return null; })}>
          {s.checkIntegrity}
        </Button>
      </div>
      {integrity && (
        <p role="status" className={cn("mt-2 text-sm", integrity === s.integrityOk ? "text-ink-2" : "text-danger")}>
          {integrity}
        </p>
      )}
      <h3 className="caps mt-6 mb-1 text-2xs font-semibold text-ink-3">{s.backups}</h3>
      <ul className="border-t border-line">
        {(list.data ?? []).slice(0, 30).map((b) => (
          <li key={b.fileName} className="flex h-9 items-center gap-4 border-b border-line text-sm">
            <span className="tabular w-44 shrink-0 text-ink">{new Date(b.createdAt).toLocaleString()}</span>
            <span className="min-w-0 flex-1 truncate text-ink-3">{s.reasons[b.reason] ?? b.reason}</span>
            <span className="tabular text-ink-3">{bytes(b.bytes)}</span>
            <Button variant="ghost" size="sm" onClick={() => setRestoring(b.fileName)}>
              {s.restore}
            </Button>
          </li>
        ))}
        {list.data && list.data.length === 0 && <li className="py-3 text-sm text-ink-3">{s.noBackups}</li>}
      </ul>
      <h3 className="caps mt-6 mb-2 text-2xs font-semibold text-ink-3">{s.exchange}</h3>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => run(api.exportLibraryJson, (p) => (p ? strings.menu.exported(p) : null))}>{s.exportJson}</Button>
        <Button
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
        <Button onClick={() => run(() => api.exportCsv(""), (p) => (p ? strings.menu.exported(p) : null))}>{s.exportCsv}</Button>
      </div>
      <p className="mt-2 text-sm text-ink-3">{s.exchangeHint}</p>
      <h3 className="caps mt-6 mb-2 text-2xs font-semibold text-ink-3">{s.folders}</h3>
      <div className="flex flex-wrap gap-2">
        {(["data", "backups", "logs"] as const).map((w) => (
          <Button key={w} variant="ghost" onClick={() => void api.openAppFolder(w).catch((e) => toast.error(errorMessage(e)))}>
            {s.openFolder[w]}
          </Button>
        ))}
      </div>
      <Dialog open={!!restoring} onOpenChange={(o) => !o && setRestoring(null)} title={s.restoreTitle} description={s.restoreBody}>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setRestoring(null)}>
            {strings.collections.cancel}
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              const name = restoring!;
              setRestoring(null);
              void run(() => api.restoreBackup(name));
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
  const d = info.data;
  return (
    <Section id="about" title={s.sections.about}>
      <dl className="grid grid-cols-[160px_minmax(0,1fr)] gap-x-6 gap-y-2 text-sm">
        <dt className="text-ink-3">{s.version}</dt>
        <dd className="tabular text-ink">{d ? `${d.name} ${d.version}` : " "}</dd>
        <dt className="text-ink-3">{s.dataFolder}</dt>
        <dd className="text-ink [overflow-wrap:anywhere]">{d?.dataDir}</dd>
        <dt className="text-ink-3">{s.cacheFolder}</dt>
        <dd className="text-ink [overflow-wrap:anywhere]">{d?.cacheDir}</dd>
      </dl>
      <p className="mt-4 max-w-2xl text-sm text-ink-3">{s.privacy}</p>
    </Section>
  );
}
