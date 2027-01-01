import { tagQuery, useBrowse } from "@/components/Links";
import { titleCase } from "@/lib/titleCase";
import { Count } from "@/components/ui/count";
import { useMemo, useState } from "react";
import type { AssetCreditRole, Domain, EditState, TagRef, ViewerItem } from "@/ipc/types";
import { useEditState, useExecute, useIndexCounts } from "@/ipc/queries";
import { revealInExplorer } from "@/lib/actions";
import { scoreAll } from "@/lib/fuzzy";
import { useIdentify } from "@/lib/identify";
import { generatedName, itemName } from "@/lib/names";
import { command } from "@/lib/platform";
import { cn, formatBytes } from "@/lib/utils";
import { useUiStore, type EditSection } from "@/state/ui";
import { strings } from "@/strings";
import { Input, Segmented } from "@/components/ui/controls";
import { Tooltip } from "@/components/ui/tooltip";
import { Swatch, swatchWord } from "@/components/ui/swatch";
import { IconEdit, IconFolder } from "@/components/icons";
import { TagPicker } from "@/components/tagging/TagPicker";
import { DomainChoice } from "./ArtFields";
import { PersonField } from "./PersonField";
import { AddButton, Chip, Inline, Section } from "./shared";
import { Suggestion } from "./Suggestion";
import { WorkSection } from "./WorkSection";

const e = strings.edit;
/** The tag facet of the colors an image is seen to have (D-146). */
const COLOR_FACET = "colors";

/**
 * The image's name, with a way to give it a title. Without one it is named after what it shows
 * (its main tags) and its work; the file name only appears under File.
 */
function ItemTitle({ item }: { item: ViewerItem }) {
  const execute = useExecute();
  const [text, setText] = useState<string | null>(null);
  const n = strings.names;
  const save = () => {
    const title = (text ?? "").trim();
    if (text !== null && title !== (item.title ?? "")) execute.mutate({ type: "updateAsset", assetId: item.id, patch: { title: title || null } });
    setText(null);
  };
  if (text !== null) {
    return (
      <div>
        <Input
          autoFocus
          value={text}
          onChange={(ev) => setText(ev.target.value)}
          onBlur={save}
          onKeyDown={(ev) => {
            if (ev.key === "Enter") save();
            else if (ev.key === "Escape") {
              // Cancels the rename; the viewer stays open.
              ev.stopPropagation();
              setText(null);
            }
          }}
          aria-label={n.title}
          placeholder={generatedName(item.subjects, item.buildings[0]?.name)}
          spellCheck={false}
          className="text-md"
        />
        <p className="mt-1.5 text-xs text-ink-3">{n.titleHint}</p>
      </div>
    );
  }
  return (
    <div className="flex items-start justify-between gap-3">
      <h2 className="min-w-0 text-md [overflow-wrap:anywhere] text-ink">{itemName(item)}</h2>
      <Tooltip label={n.rename}>
        <button type="button" aria-label={n.rename} className="-mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md text-ink-3 hover:bg-hover hover:text-ink" onClick={() => setText(item.title ?? "")}>
          <IconEdit />
        </button>
      </Tooltip>
    </div>
  );
}

function TagChips({ tags, total, onRemove, onAddToAll, onOpen }: { tags: { tag: TagRef; count: number }[]; total: number; onRemove: (t: TagRef) => void; onAddToAll: (t: TagRef) => void; onOpen?: (t: TagRef) => void }) {
  const byFacet = new Map<string, { tag: TagRef; count: number }[]>();
  for (const t of tags) byFacet.set(t.tag.facetName, [...(byFacet.get(t.tag.facetName) ?? []), t]);
  return (
    <>
      {[...byFacet].map(([facet, ts]) => (
        <div key={facet} className="mb-2.5">
          <div className="mb-1 text-sm text-ink-3">{titleCase(facet)}</div>
          <div className="flex flex-wrap gap-1.5">
            {ts.map(({ tag, count }) => {
              const partial = count < total;
              return (
                <Chip
                  key={tag.id}
                  label={tag.name}
                  note={partial ? `${count}/${total}` : undefined}
                  partial={partial}
                  title={partial ? e.onSome(count, total) : undefined}
                  onClick={partial ? () => onAddToAll(tag) : onOpen ? () => onOpen(tag) : undefined}
                  removeLabel={e.removeTag(tag.name)}
                  onRemove={() => onRemove(tag)}
                />
              );
            })}
          </div>
        </div>
      ))}
    </>
  );
}

/**
 * The colors the images are seen to have, set by hand (D-146): a swatch for each color of the
 * Color facet, on when every image has it. Nothing is picked from the pixels.
 */
function ColorsSection({ assetIds, state }: { assetIds: string[]; state: EditState | undefined }) {
  const execute = useExecute();
  const colors = useIndexCounts(null).data?.find((f) => f.key === COLOR_FACET)?.values ?? [];
  const total = state?.total ?? assetIds.length;
  const have = new Map((state?.tags ?? []).filter((t) => t.tag.facetKey === COLOR_FACET).map((t) => [t.tag.id, t.count]));
  const targets = assetIds.map((id) => ({ kind: "asset" as const, id }));
  if (colors.length === 0) return null;
  return (
    <Section title={e.colors}>
      <div role="group" aria-label={e.colors} className="-ml-1 flex flex-wrap gap-1">
        {colors.map((c) => {
          const n = have.get(c.id) ?? 0;
          const on = n > 0 && n >= total;
          const some = n > 0 && !on;
          const label = on ? e.colorOn(c.label) : some ? e.colorOnSome(c.label, n, total) : e.colorOff(c.label);
          return (
            <Tooltip key={c.id} label={label} hint={false}>
              <button
                type="button"
                aria-label={c.label}
                aria-pressed={some ? "mixed" : on}
                disabled={execute.isPending}
                onClick={() => execute.mutate({ type: on ? "removeTags" : "addTags", targets, tagIds: [c.id] })}
                className={cn(
                  "flex size-8 items-center justify-center rounded-full transition-[scale] duration-[var(--al-dur-press)] ease-out hover:bg-hover active:scale-[var(--al-press-scale)]",
                  on && "al-redring",
                  some && "al-redring outline-dashed",
                )}
              >
                <Swatch word={swatchWord(c.label)} className="size-5" />
              </button>
            </Tooltip>
          );
        })}
      </div>
    </Section>
  );
}

function TagsSection({ assetIds, state, inherited, open, onOpen, navigable }: { assetIds: string[]; state: EditState | undefined; inherited: TagRef[]; open: boolean; onOpen: (open: boolean) => void; navigable: boolean }) {
  const execute = useExecute();
  const browse = useBrowse();
  // Colors have their own swatches below; they are not said twice (D-146).
  const tags = useMemo(() => (state?.tags ?? []).filter((t) => t.tag.facetKey !== COLOR_FACET), [state?.tags]);
  const total = state?.total ?? assetIds.length;
  const counts = useMemo(() => new Map(tags.map((t) => [t.tag.id, t.count])), [tags]);
  const targets = useMemo(() => assetIds.map((id) => ({ kind: "asset" as const, id })), [assetIds]);
  const change = (type: "addTags" | "removeTags", tag: TagRef) => execute.mutate({ type, targets, tagIds: [tag.id] });
  return (
    <Section title={e.tags}>
      {tags.length + inherited.length === 0 && !open && <p className="mb-1 text-sm text-ink-3">{e.noTags}</p>}
      <TagChips tags={tags} total={total} onRemove={(t) => change("removeTags", t)} onAddToAll={(t) => change("addTags", t)} onOpen={navigable ? (t) => browse(tagQuery(t.name), t.name) : undefined} />
      {inherited.length > 0 && (
        <div className="mb-2.5">
          <div className="mb-1 text-sm text-ink-3">{titleCase(e.fromWork)}</div>
          <div className="flex flex-wrap gap-1.5">
            {inherited.map((t) => (
              <Chip key={t.id} label={t.name} partial title={t.source ? strings.viewer.inheritedFrom(t.source.name) : undefined} onClick={navigable ? () => browse(tagQuery(t.name), t.name) : undefined} />
            ))}
          </div>
        </div>
      )}
      {open ? (
        <Inline>
          <TagPicker targets={targets} counts={counts} appliesTo="asset" onDone={() => onOpen(false)} />
        </Inline>
      ) : (
        <AddButton onClick={() => onOpen(true)}>{e.addTags}</AddButton>
      )}
    </Section>
  );
}

function CreditsSection({ assetIds, state, open, onOpen }: { assetIds: string[]; state: EditState | undefined; open: boolean; onOpen: (open: boolean) => void }) {
  const execute = useExecute();
  const [role, setRole] = useState<AssetCreditRole>("photographer");
  const t = strings.tagging;
  const credits = state?.credits ?? [];
  const total = state?.total ?? assetIds.length;
  return (
    <Section title={e.credits}>
      {credits.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {credits.map((c) => (
            <Chip
              key={`${c.personId}:${c.role}`}
              label={c.name}
              note={[t.roles[c.role as AssetCreditRole] ?? c.role, c.count < total ? `${c.count}/${total}` : null].filter(Boolean).join(" ")}
              partial={c.count < total}
              title={c.count < total ? e.onSome(c.count, total) : undefined}
              onClick={c.count < total ? () => execute.mutate({ type: "addAssetCredit", assetIds, personId: c.personId, role: c.role as AssetCreditRole }) : undefined}
              removeLabel={e.removeCredit(c.name)}
              onRemove={() => execute.mutate({ type: "removeAssetCredit", assetIds, personId: c.personId, role: c.role as AssetCreditRole })}
            />
          ))}
        </div>
      )}
      {open ? (
        <Inline className="p-3">
          <Segmented<AssetCreditRole>
            label={t.role}
            value={role}
            onChange={setRole}
            options={[
              { value: "photographer", label: t.roles.photographer },
              { value: "drawing_author", label: t.roles.drawing_author },
              { value: "source", label: t.roles.source },
            ]}
          />
          <div className="mt-2.5">
            <PersonField
              autoFocus
              placeholder={t.personPlaceholder}
              professions={role === "photographer" ? ["photographer"] : []}
              onCancel={() => onOpen(false)}
              onPick={(personId) => execute.mutate({ type: "addAssetCredit", assetIds, personId, role }, { onSuccess: () => onOpen(false) })}
            />
          </div>
        </Inline>
      ) : (
        <AddButton onClick={() => onOpen(true)}>{e.addCredit}</AddButton>
      )}
    </Section>
  );
}

/** Find a collection by typing, or start one. */
export function CollectionPicker({ items, onDone }: { items: ({ kind: "asset"; id: string } | { kind: "region"; id: string })[]; onDone: () => void }) {
  const counts = useIndexCounts(null);
  const execute = useExecute();
  const [q, setQ] = useState("");
  const t = strings.tagging;
  const collections = (counts.data?.find((f) => f.key === "collections")?.values ?? []).filter((c) => scoreAll(q, c.label) > 0);
  const add = (collectionId: string) => execute.mutate({ type: "addToCollection", collectionId, items }, { onSuccess: onDone });
  const create = () => execute.mutate({ type: "createCollection", name: q.trim(), kind: "manual", query: null }, { onSuccess: (r) => r.created[0] && add(r.created[0]) });
  return (
    <div className="p-3">
      <Input
        autoFocus
        value={q}
        onChange={(ev) => setQ(ev.target.value)}
        placeholder={t.collectionPlaceholder}
        aria-label={t.collectionPlaceholder}
        spellCheck={false}
        onKeyDown={(ev) => {
          if (ev.key === "Enter") {
            ev.preventDefault();
            if (collections[0]) add(collections[0].id);
            else if (q.trim()) create();
          } else if (ev.key === "Escape") {
            ev.stopPropagation();
            if (q) setQ("");
            else onDone();
          }
        }}
      />
      <ul className="al-scroll mt-2 max-h-[240px]">
        {collections.map((c) => (
          <li key={c.id}>
            <button type="button" className="flex min-h-8 w-full items-baseline rounded-sm px-2.5 py-1.5 text-left text-sm hover:bg-hover" onClick={() => add(c.id)}>
              <span className="min-w-0 [overflow-wrap:anywhere]">{c.label}</span>
              <Count value={c.count} />
            </button>
          </li>
        ))}
        {q.trim() && !collections.some((c) => c.label.toLowerCase() === q.trim().toLowerCase()) && (
          <li>
            <button type="button" className="flex min-h-8 w-full items-center gap-2 rounded-sm px-2.5 py-1 text-left text-sm hover:bg-hover" onClick={create}>
              <span aria-hidden className="text-brand">
                +
              </span>
              <span className="min-w-0 [overflow-wrap:anywhere]">{t.newCollection(q.trim())}</span>
            </button>
          </li>
        )}
      </ul>
    </div>
  );
}

function CollectionsSection({ assetIds, state, open, onOpen }: { assetIds: string[]; state: EditState | undefined; open: boolean; onOpen: (open: boolean) => void }) {
  const execute = useExecute();
  const collections = state?.collections ?? [];
  const total = state?.total ?? assetIds.length;
  const items = useMemo(() => assetIds.map((id) => ({ kind: "asset" as const, id })), [assetIds]);
  return (
    <Section title={e.collections}>
      {collections.length === 0 && !open && <p className="mb-1 text-sm text-ink-3">{e.noCollections}</p>}
      {collections.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {collections.map((c) => (
            <Chip
              key={c.id}
              label={c.name}
              note={c.count < total ? `${c.count}/${total}` : undefined}
              partial={c.count < total}
              title={c.count < total ? e.onSome(c.count, total) : undefined}
              onClick={c.count < total ? () => execute.mutate({ type: "addToCollection", collectionId: c.id, items }) : undefined}
              removeLabel={e.removeCollection(c.name)}
              onRemove={() => execute.mutate({ type: "removeFromCollection", collectionId: c.id, itemIds: c.itemIds })}
            />
          ))}
        </div>
      )}
      {open ? (
        <Inline>
          <CollectionPicker items={items} onDone={() => onOpen(false)} />
        </Inline>
      ) : (
        <AddButton onClick={() => onOpen(true)}>{e.addCollection}</AddButton>
      )}
    </Section>
  );
}

/** A text that saves when the field is left (or on Enter for one line). */
function SavedText({ value, label, placeholder, multiline, onSave }: { value: string; label: string; placeholder: string; multiline?: boolean; onSave: (v: string | null) => void }) {
  const [text, setText] = useState(value);
  // Follows the saved value (undo, another image) unless it is being typed in.
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    setText(value);
  }
  const save = () => {
    const next = text.trim();
    if (next !== value.trim()) onSave(next || null);
  };
  const cls = "w-full rounded-md border border-line-strong bg-canvas px-3 text-sm text-ink placeholder:text-ink-4 focus-visible:al-redring-inset";
  const onKeyDown = (ev: React.KeyboardEvent<HTMLElement>) => {
    if (ev.key === "Escape") {
      ev.stopPropagation();
      setText(value);
      (ev.target as HTMLElement).blur();
    } else if (ev.key === "Enter" && (!multiline || command(ev))) {
      ev.preventDefault();
      (ev.target as HTMLElement).blur();
    }
  };
  return multiline ? (
    <textarea value={text} rows={3} aria-label={label} placeholder={placeholder} className={cn(cls, "block resize-y py-2 leading-snug")} onChange={(ev) => setText(ev.target.value)} onBlur={save} onKeyDown={onKeyDown} />
  ) : (
    <input value={text} aria-label={label} placeholder={placeholder} spellCheck={false} className={cn(cls, "h-8")} onChange={(ev) => setText(ev.target.value)} onBlur={save} onKeyDown={onKeyDown} />
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[88px_1fr] gap-3 py-1 text-sm">
      <dt className="text-ink-3">{label}</dt>
      <dd className="min-w-0 break-words text-ink">{children}</dd>
    </div>
  );
}

/** Where the file is and what it is. Read only: Archilog never changes the file. */
export function FileSection({ item }: { item: ViewerItem }) {
  const v = strings.viewer;
  return (
    <Section title={e.file}>
      <dl>
        <Fact label={v.locations}>
          <ul className="space-y-1.5">
            {item.locations.map((l) => (
              <li key={l.fileId} className="flex items-start gap-2">
                <span className={cn("min-w-0 flex-1 text-xs [overflow-wrap:anywhere]", l.status === "missing" ? "text-danger line-through" : "text-ink-2")}>{l.path}</span>
                <Tooltip label={strings.grid.showInExplorer}>
                  <button type="button" aria-label={strings.grid.showInExplorer} className="shrink-0 text-ink-3 hover:text-ink" onClick={() => void revealInExplorer(item.id, l.fileId)}>
                    <IconFolder />
                  </button>
                </Tooltip>
              </li>
            ))}
          </ul>
        </Fact>
        {item.locations[0] && <Fact label={v.size}>{formatBytes(item.locations[0].size)}</Fact>}
        <Fact label={v.dimensions}>
          <span className="tabular">
            {item.width} × {item.height}
          </span>
        </Fact>
        {item.takenAt && <Fact label={v.taken}>{item.takenAt.replace("T", " ")}</Fact>}
        {item.camera && <Fact label={v.camera}>{[item.camera, item.lens].filter(Boolean).join(", ")}</Fact>}
      </dl>
    </Section>
  );
}

/**
 * Everything that can be changed about an image. The same panel edits one image or a selection;
 * with several, each thing shows how many of them carry it, and a change goes to all of them.
 *
 * `item` is the one open image (its title, note, source, and file). `lead` sits under the
 * title and `children` after the notes: the viewer puts the image's snips there.
 */
export function EditPanel({ assetIds, item, lead, children, onRemoved, suggestionKey, onSuggestionUsed }: { assetIds: string[]; item?: ViewerItem; lead?: React.ReactNode; children?: React.ReactNode; onRemoved?: () => void; suggestionKey?: string; onSuggestionUsed?: () => void }) {
  const state = useEditState(assetIds).data;
  const execute = useExecute();
  // One picker is open at a time, and it is kept in the store so a shortcut can ask for one
  // (T for tags, B for the work). It stays open from one image to the next, for tagging a run.
  const identify = useIdentify();
  const open = useUiStore((s) => s.editSection);
  const set = useUiStore((s) => s.set);
  const toggle = (section: EditSection) => (on: boolean) => set({ editSection: on ? section : null });
  const many = !item;
  const half: Domain | null = !state || state.art === 0 ? "architecture" : state.art >= state.total ? "art" : null;
  return (
    <div className="al-scroll h-full text-ink">
      <div className="px-5 pt-5 pb-4">
        {item ? (
          <ItemTitle key={item.id} item={item} />
        ) : (
          <>
            <h2 className="text-md text-ink">{e.many(assetIds.length)}</h2>
            <p className="mt-1 text-xs text-ink-3">{e.manyHint}</p>
          </>
        )}
        {state && (
          <div className="mt-2">
            <DomainChoice value={half} onChange={(domain) => execute.mutate({ type: "setDomain", assetIds, domain })} />
          </div>
        )}
        {many && (
          <button type="button" className="mt-2 h-7 text-sm text-ink-2 hover:text-ink" onClick={() => void identify(assetIds)}>
            {strings.claude.identify}
          </button>
        )}
      </div>
      {lead}
      {item && <Suggestion item={item} shortcut={suggestionKey} onUsed={onSuggestionUsed} />}
      <WorkSection assetIds={assetIds} state={state} open={open === "work"} onOpen={toggle("work")} />
      <TagsSection assetIds={assetIds} state={state} inherited={item?.inheritedTags ?? []} open={open === "tags"} onOpen={toggle("tags")} navigable={!many} />
      <ColorsSection assetIds={assetIds} state={state} />
      <CreditsSection assetIds={assetIds} state={state} open={open === "credit"} onOpen={toggle("credit")} />
      <CollectionsSection assetIds={assetIds} state={state} open={open === "collection"} onOpen={toggle("collection")} />
      {item && (
        <Section title={e.note}>
          <SavedText key={`note-${item.id}`} multiline value={item.note ?? ""} label={e.note} placeholder={e.notePlaceholder} onSave={(note) => execute.mutate({ type: "updateAsset", assetId: item.id, patch: { note } })} />
          <div className="mt-3 mb-1.5 text-2xs text-ink-3">{e.source}</div>
          <SavedText key={`source-${item.id}`} value={item.sourceUrl ?? ""} label={e.source} placeholder={e.sourcePlaceholder} onSave={(sourceUrl) => execute.mutate({ type: "updateAsset", assetId: item.id, patch: { sourceUrl } })} />
        </Section>
      )}
      {children}
      {item && <FileSection item={item} />}
      <div className="border-t border-line px-5 pt-3 pb-6">
        <button
          type="button"
          className="h-7 text-sm text-danger hover:underline disabled:opacity-40"
          disabled={assetIds.length === 0 || execute.isPending}
          onClick={() => execute.mutate({ type: "removeFromLibrary", assetIds }, { onSuccess: onRemoved })}
        >
          {many ? e.removeMany(assetIds.length) : e.remove}
        </button>
        <p className="text-xs text-ink-3">{e.removeHint}</p>
      </div>
    </div>
  );
}
