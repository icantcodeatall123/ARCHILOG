import { motion } from "motion/react";
import { useMemo, useState } from "react";
import type { RegionView, ViewerItem } from "@/ipc/types";
import { copyImage, exportSnip } from "@/lib/actions";
import { useExecute } from "@/ipc/queries";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/state/ui";
import { strings } from "@/strings";
import { CollectionPicker, EditPanel } from "@/components/edit/EditPanel";
import { Tooltip } from "@/components/ui/tooltip";
import { IconCheck, IconEdit } from "@/components/icons";
import { motionTokens, useReduceMotion } from "@/lib/motion";
import { InfoView } from "./InfoView";
import { AddButton, Chip, Inline, Section, usePanelGo } from "@/components/edit/shared";
import { TagPicker } from "@/components/tagging/TagPicker";
import { groupColor } from "./BoxOverlay";
import { WHOLE_RECT, isWhole, wholeSnip } from "@/lib/snips";

const e = strings.edit;

/**
 * The snip in focus: what it marks, with the same controls an image has for its own tags. A
 * snip's tags are its own (searching one shows the snip, not the photo around it).
 */
function SnipSection({ item, snip }: { item: ViewerItem; snip: RegionView }) {
  const execute = useExecute();
  const go = usePanelGo();
  const set = useUiStore((s) => s.set);
  // The snip's tag picker is one of the panel's pickers (T on a snip card opens straight into it).
  const tagging = useUiStore((s) => s.editSection) === "snip";
  const [collecting, setCollecting] = useState(false);
  const open = tagging ? "tags" : collecting ? "collection" : null;
  const setOpen = (o: "tags" | "collection" | null) => {
    set({ editSection: o === "tags" ? "snip" : null });
    setCollecting(o === "collection");
  };
  const v = strings.viewer;
  const targets = useMemo(() => [{ kind: "region" as const, id: snip.id }], [snip.id]);
  const counts = useMemo(() => new Map(snip.tags.map((t) => [t.id, 1])), [snip.tags]);
  const element = snip.tags.find((t) => t.facetKey === "elements");
  const padding = () => useUiStore.getState().cropPadding;
  const link = "h-7 text-sm text-ink-2 hover:text-ink";
  return (
    <Section title={e.snip}>
      {snip.tags.length === 0 && open !== "tags" && <p className="mb-1 text-sm text-ink-3">{v.untaggedBox}</p>}
      {snip.tags.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {snip.tags.map((t) => (
            <Chip key={t.id} label={t.name} onClick={() => go.browse(`tag:"${t.name}"`, t.name)} removeLabel={e.removeTag(t.name)} onRemove={() => execute.mutate({ type: "removeTags", targets, tagIds: [t.id] })} />
          ))}
        </div>
      )}
      {open === "tags" && (
        <Inline>
          <TagPicker targets={targets} counts={counts} appliesTo="region" onDone={() => setOpen(null)} />
        </Inline>
      )}
      {open === "collection" && (
        <Inline>
          <CollectionPicker items={targets} onDone={() => setOpen(null)} />
        </Inline>
      )}
      {!open && (
        <>
          <AddButton onClick={() => setOpen("tags")}>{e.addTags}</AddButton>
          <div className="mt-1 flex flex-wrap gap-x-4">
            {element && (
              <button type="button" className="h-7 text-sm text-brand hover:underline" onClick={() => go.browse(`element:"${element.name}"`, element.name)}>
                {v.allOf(element.name)}
              </button>
            )}
            <button type="button" className={link} onClick={() => setOpen("collection")}>
              {e.addCollection}
            </button>
            <button type="button" className={link} onClick={() => void copyImage(item.id, snip.id, padding())}>
              {strings.menu.copyImage}
            </button>
            <button type="button" className={link} onClick={() => void exportSnip(snip.id, padding(), element?.name ?? snip.label ?? null)}>
              {strings.menu.exportSnip}
            </button>
            <button type="button" className="h-7 text-sm text-ink-3 hover:text-danger" onClick={() => execute.mutate({ type: "deleteRegions", regionIds: [snip.id] })}>
              {e.deleteSnip}
            </button>
          </div>
        </>
      )}
    </Section>
  );
}

/**
 * The right sidebar of an open image. It reads first: what the image shows, who made it, where it
 * is, its tags and snips, the file. The pencil at its bottom right opens the editor in the same
 * place (T and B open it on the tag or work picker), and Done (or Esc) goes back to reading.
 * The viewer is always black, so the panel takes the dark tokens whatever the app's theme.
 */
export function InfoPanel({ item, hoveredBox, selectedBox, onHoverBox, onSelectBox }: { item: ViewerItem; hoveredBox: string | null; selectedBox: string | null; onHoverBox: (id: string | null) => void; onSelectBox: (r: RegionView) => void }) {
  const set = useUiStore((s) => s.set);
  const editing = useUiStore((s) => s.infoEditing);
  const reduce = useReduceMotion();
  const m = motionTokens();
  const v = strings.viewer;
  const ids = useMemo(() => [item.id], [item.id]);
  const selected = item.regions.find((r) => r.id === selectedBox) ?? null;
  const toggle = () => set({ infoEditing: !editing, editSection: null });
  const execute = useExecute();
  // A close-up of one element: the photo itself becomes a snip, selected with its tag picker open.
  const makeWhole = () =>
    void execute.mutateAsync({ type: "createRegion", assetId: item.id, rect: WHOLE_RECT, tagIds: [], label: null }).then((r) => {
      const id = r.created[0];
      if (!id) return;
      onSelectBox({ id, rect: WHOLE_RECT, label: null, note: null, zIndex: 0, version: 1, needsReview: false, tags: [], color: null });
      set({ editSection: "snip" });
    });
  return (
    <div data-theme="dark" className="relative h-full">
      {editing ? (
        <EditPanel assetIds={ids} item={item} lead={selected && <SnipSection key={selected.id} item={item} snip={selected} />} onRemoved={() => set({ viewer: null, infoEditing: false })}>
          <Section title={v.boxes} className="pb-20">
            {item.regions.length === 0 ? (
              <p className="mb-1 text-sm text-ink-3">{v.noBoxes}</p>
            ) : (
              <ul className="mb-1">
                {item.regions.map((r) => {
                  const label = r.tags.map((t) => t.name).join(", ") || r.label || v.untaggedBox;
                  return (
                    <li key={r.id}>
                      <button
                        type="button"
                        onPointerEnter={() => onHoverBox(r.id)}
                        onPointerLeave={() => onHoverBox(null)}
                        onClick={() => onSelectBox(r)}
                        aria-pressed={r.id === selectedBox}
                        className={cn("-mx-2 flex w-[calc(100%+16px)] items-center gap-2.5 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-hover", r.id === hoveredBox || r.id === selectedBox ? "text-ink" : "text-ink-2 hover:text-ink")}
                      >
                        <span aria-hidden className="block size-2.5 shrink-0 rounded-xs border-2" style={{ borderColor: groupColor(r.color) }} />
                        <span className="truncate">{label}</span>
                        {isWhole(r.rect) && <span className="shrink-0 text-ink-3">{v.wholePhoto}</span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            <AddButton onClick={() => set({ annotate: true, overlayOn: true })}>{e.drawSnip}</AddButton>
            {!wholeSnip(item.regions) && (
              <>
                <AddButton onClick={makeWhole}>{e.wholeSnip}</AddButton>
                <p className="mt-1 text-xs text-ink-3">{e.wholeSnipHint}</p>
              </>
            )}
          </Section>
        </EditPanel>
      ) : (
        <div className="al-scroll h-full">
          <InfoView item={item} selected={selected} hoveredBox={hoveredBox} onHoverBox={onHoverBox} onSelectBox={onSelectBox} />
        </div>
      )}
      {/* One button, one place: the pencil to edit, the check to go back to reading. */}
      <Tooltip label={editing ? strings.info.done : strings.info.edit} shortcut={editing ? "Esc" : "T"} side="left">
        <motion.button
          key={editing ? "done" : "edit"}
          type="button"
          aria-label={editing ? strings.info.done : strings.info.edit}
          aria-pressed={editing}
          aria-keyshortcuts={editing ? "Escape" : "T"}
          onClick={toggle}
          initial={reduce ? false : { scale: 0.85, opacity: 0 }}
          animate={{ scale: 1, opacity: 1, transition: { duration: m.durFast, ease: m.easeOut } }}
          className="absolute right-4 bottom-4 z-10 flex size-10 items-center justify-center rounded-full bg-brand text-on-brand shadow-popover transition-colors duration-[var(--al-dur-fast)] hover:bg-brand-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--al-focus)] [&_svg]:size-4"
        >
          {editing ? <IconCheck /> : <IconEdit />}
        </motion.button>
      </Tooltip>
    </div>
  );
}
