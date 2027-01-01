import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Chip } from "@/components/edit/shared";
import { titleCase } from "@/lib/titleCase";
import { IconArrow, IconClose } from "@/components/icons";
import { useState } from "react";
import { api, errorMessage } from "@/ipc";
import { keys } from "@/ipc/keys";
import { useExecute, useProjects, useRoots, useTags } from "@/ipc/queries";
import type { RuleActions } from "@/ipc/bindings";
import { scoreAll } from "@/lib/fuzzy";
import { shownPath } from "@/lib/platform";
import { strings } from "@/strings";
import { Button } from "@/components/ui/button";
import { Input, Select, Switch } from "@/components/ui/controls";

/** Folder rules: map a folder (glob) to a building, tags, and credits. Preview before applying. */
export function RulesScreen() {
  const rules = useQuery({ queryKey: keys.folderRules, queryFn: api.folderRules });
  const suggestions = useQuery({ queryKey: keys.ruleSuggestions, queryFn: api.suggestRules });
  const roots = useRoots();
  const projects = useProjects();
  const tags = useTags();
  const execute = useExecute();
  const client = useQueryClient();
  const s = strings.rules;
  const [draft, setDraft] = useState<{ rootId: string; glob: string; projectId: string | null; tagIds: string[] } | null>(null);
  const refresh = () => {
    void client.invalidateQueries({ queryKey: keys.folderRules });
    void client.invalidateQueries({ queryKey: keys.ruleSuggestions });
  };
  const name = (id: string | null | undefined) => projects.data?.find((p) => p.id === id)?.name;
  const tagName = (id: string) => tags.data?.find((t) => t.id === id)?.name ?? id;
  const summary = (a: RuleActions) => [a.projectId ? `${s.building}: ${name(a.projectId) ?? "?"}` : null, a.tagIds?.length ? `${s.tags}: ${a.tagIds.map(tagName).join(", ")}` : null].filter(Boolean).join(" / ");

  return (
    <div className="al-scroll h-full px-6 pt-7 pb-12">
      <h1 className="display text-3xl font-bold">{titleCase(s.title)}</h1>
      <p className="mt-2 max-w-2xl text-md text-ink-2">{s.intro}</p>
      <div className="mt-6">
        <Button variant="primary" onClick={() => setDraft({ rootId: roots.data?.[0]?.id ?? "", glob: "", projectId: null, tagIds: [] })} disabled={!roots.data?.length}>
          {s.newRule}
        </Button>
      </div>
      {draft && <RuleForm draft={draft} setDraft={setDraft} onSaved={() => { setDraft(null); refresh(); }} />}

      <section className="mt-10">
        <h2 className="mb-3 font-display text-md font-bold text-ink">{titleCase(s.rules)}</h2>
        {(rules.data ?? []).length === 0 && <p className="text-sm text-ink-3">{s.none}</p>}
        <ul>
          {(rules.data ?? []).map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-4 border-b border-line py-3">
              <Switch checked={r.enabled} onChange={(v) => execute.mutate({ type: "updateFolderRule", ruleId: r.id, pathGlob: null, actions: null, enabled: v }, { onSuccess: refresh })} label={s.enabled} />
              <span className="text-2xs text-ink-3">{r.rootLabel}</span>
              <code className="text-sm">{shownPath(r.pathGlob)}</code>
              <span className="flex-1 text-sm text-ink-2">{summary(r.actions)}</span>
              <RulePreviewCount rootId={r.rootId} glob={r.pathGlob} />
              <Button size="sm" onClick={() => execute.mutate({ type: "applyFolderRule", ruleId: r.id })}>
                {s.apply}
              </Button>
              <Button size="sm" variant="dangerQuiet" onClick={() => execute.mutate({ type: "deleteFolderRule", ruleId: r.id }, { onSuccess: refresh })}>
                {s.delete}
              </Button>
            </li>
          ))}
        </ul>
      </section>

      <section className="mt-10">
        <h2 className="mb-3 font-display text-md font-bold text-ink">{titleCase(s.suggestions)}</h2>
        {(suggestions.data ?? []).length === 0 && <p className="text-sm text-ink-3">{s.noSuggestions}</p>}
        <ul>
          {(suggestions.data ?? []).map((sg) => (
            <li key={`${sg.rootId}-${sg.folder}`} className="flex flex-wrap items-center gap-4 border-b border-line py-2.5">
              <span className="text-2xs text-ink-3">{sg.rootLabel}</span>
              <code className="text-sm">{shownPath(sg.folder)}</code>
              <span className="flex flex-1 items-center gap-1.5 text-sm text-ink-2">
                <span className="shrink-0 text-ink-3">
                  <IconArrow />
                </span>
                {sg.project ? sg.project.name : sg.person?.name}
              </span>
              <span className="tabular text-xs text-ink-3">{s.files(sg.fileCount)}</span>
              <Button
                size="sm"
                onClick={() =>
                  sg.project
                    ? setDraft({ rootId: sg.rootId, glob: shownPath(sg.pathGlob), projectId: sg.project.id, tagIds: [] })
                    : setDraft({ rootId: sg.rootId, glob: shownPath(sg.pathGlob), projectId: null, tagIds: [] })
                }
              >
                {s.useSuggestion}
              </Button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function RulePreviewCount({ rootId, glob }: { rootId: string; glob: string }) {
  const p = useQuery({ queryKey: keys.rulePreview(rootId, glob), queryFn: () => api.previewRule(rootId, glob), enabled: !!glob.trim(), staleTime: 10_000 });
  return <span className="tabular text-xs text-ink-3">{p.data ? strings.rules.files(p.data.fileCount) : ""}</span>;
}

function RuleForm({ draft, setDraft, onSaved }: { draft: { rootId: string; glob: string; projectId: string | null; tagIds: string[] }; setDraft: (d: typeof draft | null) => void; onSaved: () => void }) {
  const roots = useRoots();
  const projects = useProjects();
  const tags = useTags();
  const execute = useExecute();
  const [tagQ, setTagQ] = useState("");
  const [buildingQ, setBuildingQ] = useState("");
  const preview = useQuery({ queryKey: keys.rulePreview(draft.rootId, draft.glob), queryFn: () => api.previewRule(draft.rootId, draft.glob), enabled: !!draft.glob.trim() && !!draft.rootId, retry: false });
  const s = strings.rules;
  const buildingHits = buildingQ ? (projects.data ?? []).filter((p) => scoreAll(buildingQ, p.name, p.aliases) > 0).slice(0, 6) : [];
  const tagHits = tagQ ? (tags.data ?? []).filter((t) => scoreAll(tagQ, t.name, t.aliases) > 0).slice(0, 8) : [];
  const save = (apply: boolean) =>
    execute.mutate(
      { type: "createFolderRule", rootId: draft.rootId, pathGlob: draft.glob, actions: { projectId: draft.projectId, tagIds: draft.tagIds, credits: [] } },
      {
        onSuccess: (r) => {
          if (apply && r.created[0]) execute.mutate({ type: "applyFolderRule", ruleId: r.created[0] });
          onSaved();
        },
      },
    );
  return (
    <div className="mt-6 max-w-3xl rounded-lg border border-line p-6">
      <div className="grid grid-cols-[160px_1fr] items-center gap-3">
        <span className="text-2xs text-ink-3">{s.root}</span>
        <Select aria-label={s.root} value={draft.rootId} onChange={(e) => setDraft({ ...draft, rootId: e.target.value })}>
          {(roots.data ?? []).map((r) => (
            <option key={r.id} value={r.id}>
              {r.label} ({r.path})
            </option>
          ))}
        </Select>
        <span className="text-2xs text-ink-3">{s.folder}</span>
        <Input value={draft.glob} onChange={(e) => setDraft({ ...draft, glob: e.target.value })} placeholder={s.globPlaceholder} aria-label={s.folder} />
        <span className="text-2xs text-ink-3">{s.building}</span>
        <div>
          {draft.projectId ? (
            <span className="text-base">
              {projects.data?.find((p) => p.id === draft.projectId)?.name}{" "}
              <Button variant="ghost" size="iconSm" className="ml-1 align-middle" aria-label={s.clearWork} onClick={() => setDraft({ ...draft, projectId: null })}>
                <IconClose />
              </Button>
            </span>
          ) : (
            <>
              <Input value={buildingQ} onChange={(e) => setBuildingQ(e.target.value)} placeholder={strings.tagging.buildingPlaceholder} aria-label={s.building} />
              {buildingHits.map((p) => (
                <button key={p.id} type="button" className="block w-full px-2 py-1 text-left text-base hover:bg-hover" onClick={() => { setDraft({ ...draft, projectId: p.id }); setBuildingQ(""); }}>
                  {p.name}
                </button>
              ))}
            </>
          )}
        </div>
        <span className="text-2xs text-ink-3">{s.tags}</span>
        <div>
          <div className="mb-1 flex flex-wrap gap-1">
            {draft.tagIds.map((id) => (
              <Chip key={id} label={tags.data?.find((t) => t.id === id)?.name ?? ""} removeLabel={strings.edit.removeTag(tags.data?.find((t) => t.id === id)?.name ?? "")} onRemove={() => setDraft({ ...draft, tagIds: draft.tagIds.filter((x) => x !== id) })} />
            ))}
          </div>
          <Input value={tagQ} onChange={(e) => setTagQ(e.target.value)} placeholder={strings.tagging.placeholder} aria-label={s.tags} />
          {tagHits.map((t) => (
            <button key={t.id} type="button" className="block w-full px-2 py-1 text-left text-base hover:bg-hover" onClick={() => { setDraft({ ...draft, tagIds: [...new Set([...draft.tagIds, t.id])] }); setTagQ(""); }}>
              {t.name} <span className="text-2xs text-ink-3">{t.facetKey}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="mt-5 border-t border-line pt-4">
        <p className="text-sm text-ink-2">{preview.isError ? errorMessage(preview.error) : preview.data ? s.previewLine(preview.data.fileCount, preview.data.assetCount) : s.previewHint}</p>
        {preview.data && preview.data.sample.length > 0 && (
          <ul className="mt-2 max-h-40 overflow-auto text-xs text-ink-3">
            {preview.data.sample.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        )}
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={() => setDraft(null)}>
          {strings.tagging.cancel}
        </Button>
        <Button disabled={!draft.glob.trim() || (!draft.projectId && !draft.tagIds.length)} onClick={() => save(false)}>
          {s.save}
        </Button>
        <Button variant="primary" disabled={!draft.glob.trim() || (!draft.projectId && !draft.tagIds.length)} onClick={() => save(true)}>
          {s.saveApply}
        </Button>
      </div>
    </div>
  );
}
