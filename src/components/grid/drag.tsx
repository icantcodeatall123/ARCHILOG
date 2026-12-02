// Drag cards onto a tag, a building, or a collection in the side panel. Pointer events, not
// HTML5 drag and drop: on Windows, Tauri's file-drop handler disables HTML5 DnD inside the
// WebView, and we need both (DECISIONS.md D-034).
import { create } from "zustand";
import { IconArrow } from "@/components/icons";
import type { Command } from "@/ipc/types";
import { strings } from "@/strings";

type Drag = { assetIds: string[]; x: number; y: number; over: string | null };

export const useDragStore = create<{ drag: Drag | null; set: (d: Drag | null) => void }>((set) => ({ drag: null, set: (drag) => set({ drag }) }));

/** Drop targets carry `data-drop="tag:<id>" | "building:<id>" | "collection:<id>"`. */
export function dropCommand(target: string, assetIds: string[]): Command | null {
  const [kind, id] = target.split(":") as [string, string];
  if (!id) return null;
  if (kind === "tag") return { type: "addTags", targets: assetIds.map((a) => ({ kind: "asset", id: a })), tagIds: [id] };
  if (kind === "building") return { type: "setBuilding", assetIds, projectId: id };
  if (kind === "collection") return { type: "addToCollection", collectionId: id, items: assetIds.map((a) => ({ kind: "asset", id: a })) };
  return null;
}

/** Start tracking a possible drag from a pointerdown on a card. */
export function startCardDrag(e: React.PointerEvent, assetIds: () => string[], onDrop: (cmd: Command) => void) {
  if (e.button !== 0) return;
  const x0 = e.clientX;
  const y0 = e.clientY;
  let active = false;
  const targetAt = (x: number, y: number) => (document.elementFromPoint(x, y)?.closest("[data-drop]") as HTMLElement | null)?.dataset.drop ?? null;
  const move = (ev: PointerEvent) => {
    if (!active && Math.hypot(ev.clientX - x0, ev.clientY - y0) > 8) active = true;
    if (active) useDragStore.getState().set({ assetIds: assetIds(), x: ev.clientX, y: ev.clientY, over: targetAt(ev.clientX, ev.clientY) });
  };
  const up = (ev: PointerEvent) => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    const d = useDragStore.getState().drag;
    useDragStore.getState().set(null);
    if (!active || !d) return;
    const t = targetAt(ev.clientX, ev.clientY);
    const cmd = t ? dropCommand(t, d.assetIds) : null;
    if (cmd) onDrop(cmd);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

/** The ghost that follows the pointer while dragging cards. */
export function DragLayer() {
  const drag = useDragStore((s) => s.drag);
  if (!drag) return null;
  return (
    <div className="pointer-events-none fixed z-50 flex items-center gap-2 rounded-md bg-ink px-3 py-1.5 text-sm text-ink-inverse shadow-drag" style={{ left: drag.x + 12, top: drag.y + 12 }}>
      {strings.grid.dragging(drag.assetIds.length)}
      {drag.over && (
        <span className="text-brand">
          <IconArrow />
        </span>
      )}
    </div>
  );
}
