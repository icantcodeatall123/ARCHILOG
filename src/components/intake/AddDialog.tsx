import { open as openFileDialog } from "@tauri-apps/plugin-dialog";
import { DomainChoice } from "@/components/edit/ArtFields";
import { Chip } from "@/components/edit/shared";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { api, errorMessage } from "@/ipc";
import { keys } from "@/ipc/keys";
import { useProjects, useTags } from "@/ipc/queries";
import type { Domain, IntakeItem } from "@/ipc/types";
import { scoreAll } from "@/lib/fuzzy";
import { isTauri } from "@/lib/platform";
import { useScope } from "@/lib/scope";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/state/ui";
import { strings } from "@/strings";
import { IconClose, IconFolder, IconImage } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/controls";
import { Dialog } from "@/components/ui/dialog";

const s = strings.add;

/** Open the Add dialog, optionally with paths already staged (a drop, a file dialog). */
export function openAdd(paths: string[] = []) {
  const st = useUiStore.getState();
  st.set({ add: [...new Set([...(st.add ?? []), ...paths])] });
}

async function choose(directory: boolean): Promise<string[]> {
  if (!isTauri()) return [];
  const types = directory
    ? []
    : await api.getSettings().then(
        (x) => x.fileTypes,
        () => [],
      );
  const picked = await openFileDialog({
    directory,
    multiple: true,
    title: directory ? s.chooseFolders : s.choosePhotos,
    filters: !directory && types.length ? [{ name: s.imageFiles, extensions: types }] : undefined,
  });
  return Array.isArray(picked) ? picked : picked ? [picked] : [];
}

/**
 * The one way in: stage folders and single photos (chosen here or dropped on the window), see
 * what each would add, optionally file everything under a building and tags, then add.
 */
export function AddDialog() {
  const staged = useUiStore((st) => st.add);
  const set = useUiStore((st) => st.set);
  return (
    <Dialog open={staged !== null} onOpenChange={(o) => !o && set({ add: null })} title={s.title} description={s.intro} className="al-scroll max-h-[calc(100vh-32px)] w-[min(640px,calc(100vw-48px))] overflow-y-auto">
      {staged !== null && <AddForm paths={staged} />}
    </Dialog>
  );
}

function AddForm({ paths }: { paths: string[] }) {
  const set = useUiStore((st) => st.set);
  const client = useQueryClient();
  const navigate = useNavigate();
  const [projectId, setProjectId] = useState<string | null>(null);
  const [tagIds, setTagIds] = useState<string[]>([]);
  // What is on screen is most likely what is being added.
  const [domain, setDomain] = useState<Domain>(useScope() ?? "architecture");
  const [busy, setBusy] = useState(false);
  const preview = useQuery({ queryKey: keys.intakePreview(paths), queryFn: () => api.intakePreview(paths), enabled: paths.length > 0, placeholderData: keepPreviousData, staleTime: 0 });
  const data = paths.length ? preview.data : undefined;
  const items = data?.items ?? [];
  const addable = items.filter((i) => i.state === "new" || i.state === "widen");
  const folders = addable.filter((i) => i.kind === "folder");
  const photos = addable.filter((i) => i.kind === "photos").flatMap((i) => i.files);
  const filing = projectId !== null || tagIds.length > 0;

  const remove = (item: IntakeItem) => {
    const gone = new Set((item.kind === "folder" ? [item.path] : item.files).map((p) => p.toLowerCase()));
    set({ add: paths.filter((p) => !gone.has(p.toLowerCase())) });
  };
  const stage = async (directory: boolean) => {
    const picked = await choose(directory);
    if (picked.length) openAdd(picked);
  };
  const submit = async () => {
    setBusy(true);
    try {
      const r = await api.intakeAdd(
        folders.map((f) => f.path),
        photos,
        { projectId, tagIds, domain },
      );
      const show = () => {
        // Newest first: what was just added leads the library.
        useUiStore.getState().set({ sort: "added" });
        void navigate({ to: "/browse", search: { q: "", title: undefined } });
      };
      if (r.folders + r.photos > 0) toast(s.adding(r.folders, r.photos), { description: r.errors.join(" ") || undefined, action: { label: s.show, onClick: show } });
      else if (r.errors.length) toast.error(r.errors.join(" "));
      void client.invalidateQueries({ queryKey: keys.roots });
      set({ add: null });
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button onClick={() => void stage(true)} disabled={!isTauri()}>
          {s.chooseFolders}
        </Button>
        <Button onClick={() => void stage(false)} disabled={!isTauri()}>
          {s.choosePhotos}
        </Button>
        <span className="text-sm text-ink-3">{s.orDrop}</span>
      </div>

      {items.length > 0 && (
        <ul aria-label={s.staged} className="al-scroll mt-5 max-h-[208px] divide-y divide-line border-y border-line">
          {items.map((item) => (
            <Row key={`${item.kind}:${item.path}`} item={item} onRemove={() => remove(item)} />
          ))}
        </ul>
      )}
      {data && (data.known > 0 || data.skipped > 0) && (
        <p className="mt-3 text-sm text-ink-3">{[data.known > 0 ? s.known(data.known) : "", data.skipped > 0 ? s.skipped(data.skipped) : ""].filter(Boolean).join(" ")}</p>
      )}

      {addable.length > 0 && (
        <div className="mt-6 flex items-center gap-4">
          <span className="text-base font-medium text-ink">{strings.domain.of}</span>
          <DomainChoice value={domain} onChange={setDomain} />
        </div>
      )}

      {addable.length > 0 && (
        <fieldset className="mt-6">
          <legend className="text-base font-medium text-ink">{s.fileUnder}</legend>
          <p className="mt-1 text-sm text-ink-3">{folders.length > 0 ? s.fileUnderFolders : s.fileUnderPhotos}</p>
          <div className="mt-3 grid grid-cols-[5.5rem_minmax(0,1fr)] items-start gap-x-4 gap-y-3">
            <BuildingField value={projectId} onChange={setProjectId} />
            <TagsField value={tagIds} onChange={setTagIds} />
          </div>
        </fieldset>
      )}

      <div className="mt-7 flex flex-wrap items-center justify-end gap-2">
        <Button
          variant="ghost"
          className="mr-auto -ml-3.5"
          onClick={() => {
            set({ add: null, viewer: null, indexOpen: false });
            void navigate({ to: "/import" });
          }}
        >
          {strings.importing.open}
        </Button>
        <Button variant="ghost" onClick={() => set({ add: null })}>
          {s.cancel}
        </Button>
        <Button variant="primary" disabled={busy || addable.length === 0} onClick={() => void submit()}>
          {addable.length === 0 ? s.submitEmpty : s.submit(folders.length, photos.length, filing)}
        </Button>
      </div>
    </div>
  );
}

function Row({ item, onRemove }: { item: IntakeItem; onRemove: () => void }) {
  const folder = item.kind === "folder";
  const off = item.state === "inLibrary" || item.state === "blocked";
  const title = folder ? item.label : s.photosFrom(item.count, item.label);
  const detail =
    item.state === "inLibrary"
      ? s.inLibrary(item.note ?? "")
      : item.state === "blocked"
        ? s.blocked(item.note ?? "")
        : item.state === "widen"
          ? s.widen
          : folder
            ? s.folderHint
            : s.photosHint;
  return (
    <li className="flex items-start gap-3 py-3">
      <span className={cn("mt-0.5 shrink-0", off ? "text-ink-4" : "text-ink-2")}>{folder ? <IconFolder /> : <IconImage />}</span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-4">
          <span className={cn("truncate text-base", off ? "text-ink-3" : "text-ink")}>{title}</span>
          {folder && !off && <span className="tabular shrink-0 text-sm text-ink-2">{s.images(item.count, item.capped)}</span>}
        </div>
        <div className="mt-0.5 truncate text-xs text-ink-3" title={item.path}>
          {item.path}
        </div>
        <div className={cn("mt-1 text-sm", item.state === "blocked" ? "text-danger" : "text-ink-3")}>{detail}</div>
      </div>
      <Button variant="ghost" size="iconSm" aria-label={s.remove(title)} onClick={onRemove}>
        <IconClose />
      </Button>
    </li>
  );
}

/** A search field with a short list of matches under it; Enter takes the first or the marked one. */
function Finder<T extends { id: string }>({ label, placeholder, hits, render, onPick, query, setQuery }: { label: string; placeholder: string; hits: T[]; render: (t: T) => React.ReactNode; onPick: (t: T) => void; query: string; setQuery: (q: string) => void }) {
  const [active, setActive] = useState(0);
  const listId = useId();
  const open = query.trim().length > 0;
  const pick = (t: T) => {
    onPick(t);
    setQuery("");
    setActive(0);
  };
  return (
    <div className="relative">
      <Input
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (!open) return;
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (hits.length) setActive((a) => (a + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length);
          } else if (e.key === "Enter") {
            e.preventDefault();
            const hit = hits[active];
            if (hit) pick(hit);
          } else if (e.key === "Escape") {
            // Clears the search; the dialog stays open.
            e.preventDefault();
            e.stopPropagation();
            setQuery("");
          }
        }}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && hits[active] ? `${listId}-${active}` : undefined}
        aria-label={label}
        placeholder={placeholder}
        spellCheck={false}
      />
      {open && (
        <ul id={listId} role="listbox" aria-label={label} className="al-scroll absolute top-full left-0 z-10 mt-1.5 max-h-[216px] w-max max-w-[min(44rem,calc(100vw-32px))] min-w-full rounded-lg border border-line bg-raised p-inset-list shadow-popover">
          {hits.length === 0 && <li className="px-2.5 py-2 text-sm text-ink-3">{s.noMatch}</li>}
          {hits.map((t, i) => (
            <li
              key={t.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              // Keep focus in the field.
              onPointerDown={(e) => e.preventDefault()}
              onPointerEnter={() => setActive(i)}
              onClick={() => pick(t)}
              className={cn("flex h-9 cursor-default items-center justify-between gap-3 rounded-sm px-2.5 text-base", i === active && "bg-hover")}
            >
              {render(t)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Something chosen to apply: the same chip as a tag in the details panel (D-114). */
function Chosen({ label, onRemove }: { label: string; onRemove: () => void }) {
  return <Chip label={label} removeLabel={s.remove(label)} onRemove={onRemove} />;
}

function BuildingField({ value, onChange }: { value: string | null; onChange: (id: string | null) => void }) {
  const projects = useProjects();
  const [q, setQ] = useState("");
  const hits = useMemo(
    () =>
      q.trim()
        ? (projects.data ?? [])
            .map((p) => ({ p, score: scoreAll(q, p.name, p.aliases) }))
            .filter((x) => x.score > 0)
            .sort((a, b) => b.score - a.score)
            .slice(0, 6)
            .map((x) => x.p)
        : [],
    [q, projects.data],
  );
  const chosen = (projects.data ?? []).find((p) => p.id === value);
  return (
    <>
      <span className="pt-1.5 text-sm text-ink-2">{s.building}</span>
      {chosen ? (
        <div>
          <Chosen label={chosen.name} onRemove={() => onChange(null)} />
        </div>
      ) : (
        <Finder label={s.building} placeholder={s.buildingPlaceholder} hits={hits} query={q} setQuery={setQ} onPick={(p) => onChange(p.id)} render={(p) => <span className="truncate">{p.name}</span>} />
      )}
    </>
  );
}

function TagsField({ value, onChange }: { value: string[]; onChange: (ids: string[]) => void }) {
  const tags = useTags();
  const [q, setQ] = useState("");
  const all = useMemo(() => (tags.data ?? []).filter((t) => !t.hidden), [tags.data]);
  const hits = useMemo(
    () =>
      q.trim()
        ? all
            .filter((t) => !value.includes(t.id))
            .map((t) => ({ t, score: scoreAll(q, t.name, t.aliases) }))
            .filter((x) => x.score > 0)
            .sort((a, b) => b.score - a.score)
            .slice(0, 6)
            .map((x) => x.t)
        : [],
    [q, all, value],
  );
  return (
    <>
      <span className="pt-1.5 text-sm text-ink-2">{s.tags}</span>
      <div>
        {value.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {value.map((id) => (
              <Chosen key={id} label={all.find((t) => t.id === id)?.name ?? id} onRemove={() => onChange(value.filter((x) => x !== id))} />
            ))}
          </div>
        )}
        <Finder
          label={s.tags}
          placeholder={s.tagsPlaceholder}
          hits={hits}
          query={q}
          setQuery={setQ}
          onPick={(t) => onChange([...value, t.id])}
          render={(t) => (
            <>
              <span className="truncate">{t.name}</span>
              <span className="shrink-0 text-2xs text-ink-3">{t.facetKey}</span>
            </>
          )}
        />
      </div>
    </>
  );
}
