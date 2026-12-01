import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { tinykeys } from "tinykeys";
import { redo, undo, useExecute, useSettings } from "@/ipc/queries";
import { copyFilePath, copyImage, openWithDefaultApp, revealInExplorer } from "@/lib/actions";
import { motionTokens } from "@/lib/motion";
import { EDITABLE, effectiveKeys, toTinykeys, typing } from "@/lib/shortcuts";
import { useUiStore } from "@/state/ui";
import { openEditor } from "@/components/edit/BulkEdit";
import { searchFieldId } from "./TopBar";

/** True when the key comes from inside an open dialog or menu: grid keys don't reach through it. */
function inOverlay(e: KeyboardEvent): boolean {
  const t = e.target as Element | null;
  return !!t?.closest?.('[role="dialog"], [role="alertdialog"], [role="menu"]');
}

/** The focused (or first selected) grid item: { id, assetId, regionId }. */
function focusedItem() {
  const s = useUiStore.getState();
  const id = s.focus ?? [...s.selection][0];
  if (!id || !s.result) return null;
  const i = s.result.ids.indexOf(id);
  if (i < 0) return null;
  return { id, assetId: s.result.assetIds[i]!, regionId: s.result.kinds[i] === "r" ? id : null, index: i };
}

/** The selection as compare items, when it holds 2 to 4 images or snips. */
export function compareItems(): { assetId: string; regionId: string | null }[] | null {
  const s = useUiStore.getState();
  if (!s.result) return null;
  const items: { assetId: string; regionId: string | null }[] = [];
  s.result.ids.forEach((id, i) => {
    if (s.selection.has(id)) items.push({ assetId: s.result!.assetIds[i]!, regionId: s.result!.kinds[i] === "r" ? id : null });
  });
  return items.length >= 2 && items.length <= 4 ? items : null;
}

function selectedAssets(): string[] {
  const s = useUiStore.getState();
  if (!s.result) return [];
  const out = new Set<string>();
  s.result.ids.forEach((id, i) => {
    if (s.selection.has(id)) out.add(s.result!.assetIds[i]!);
  });
  const f = focusedItem();
  if (out.size === 0 && f) out.add(f.assetId);
  return [...out];
}

/** App-wide shortcuts. Single-key ones are ignored while typing or while the viewer is open. */
export function GlobalKeys() {
  const navigate = useNavigate();
  const client = useQueryClient();
  const execute = useExecute();
  const overrides = useSettings().data?.shortcuts;
  useEffect(() => {
    const st = useUiStore.getState;
    const set = st().set;
    const grid = (f: (e: KeyboardEvent) => void) => (e: KeyboardEvent) => {
      if (typing(e) || st().viewer || st().bulkEdit || st().presenting || inOverlay(e)) return;
      f(e);
    };
    const go = (to: string, search?: Record<string, string>) => (e: KeyboardEvent) => {
      e.preventDefault();
      set({ indexOpen: false, viewer: null });
      void navigate({ to, search: search as never });
    };
    // Actions by id (keys can be changed in Settings) and fixed key bindings.
    const byId: Record<string, (e: KeyboardEvent) => void> = {
      palette: (e) => {
        e.preventDefault();
        set({ paletteOpen: !st().paletteOpen });
      },
      search2: (e) => {
        e.preventDefault();
        document.getElementById(searchFieldId)?.focus();
      },
      // Shift allowed: some layouts need it to type "/".
      "[Shift]+/": grid((e) => {
        e.preventDefault();
        document.getElementById(searchFieldId)?.focus();
      }),
      goLibrary: go("/"),
      goIndex: (e) => {
        e.preventDefault();
        set({ indexOpen: !st().indexOpen, viewer: null });
      },
      goInbox: go("/inbox"),
      goCollections: go("/collections"),
      goFavorites: go("/browse", { q: "is:favorite", title: "Favorites" }),
      goMissing: go("/missing"),
      goMap: go("/map"),
      goInsights: go("/insights"),
      settings: go("/settings"),
      add: (e) => {
        e.preventDefault();
        if (st().add === null) set({ add: [] });
      },
      sheet: (e) => {
        e.preventDefault();
        set({ shortcutsOpen: !st().shortcutsOpen });
      },
      "$mod+z": (e) => {
        if (typing(e)) return;
        e.preventDefault();
        void undo(client);
      },
      "$mod+y": (e) => {
        if (typing(e)) return;
        e.preventDefault();
        void redo(client);
      },
      "$mod+Shift+z": (e) => {
        if (typing(e)) return;
        e.preventDefault();
        void redo(client);
      },
      Escape: (e) => {
        if (st().indexOpen) {
          e.preventDefault();
          set({ indexOpen: false });
        } else if (st().quickLook) set({ quickLook: null });
      },
      reveal: grid(() => {
        const f = focusedItem();
        if (f) void revealInExplorer(f.assetId);
      }),
      favorite: grid(() => {
        const ids = selectedAssets();
        if (ids.length) execute.mutate({ type: "setFavorite", assetIds: ids, favorite: true });
      }),
      tag: grid((e) => {
        e.preventDefault();
        // A focused snip on its own: its own tags, in the panel beside it.
        const f = focusedItem();
        if (f?.regionId && st().selection.size <= 1) {
          set({ viewer: { assetId: f.assetId, regionId: f.regionId, from: "snip" }, infoOpen: true, infoEditing: true, editSection: "snip" });
          return;
        }
        // One image opens with its panel on the tag picker; several open in bulk edit.
        openEditor(selectedAssets(), "tags");
      }),
      a: grid((e) => {
        const f = focusedItem();
        if (!f) return;
        e.preventDefault();
        set({ viewer: { assetId: f.assetId, regionId: f.regionId, from: f.regionId ? "snip" : "grid" }, annotate: true, overlayOn: true });
      }),
      compare: grid((e) => {
        const items = compareItems();
        if (!items) return;
        e.preventDefault();
        set({ compare: items });
      }),
      building: grid((e) => {
        e.preventDefault();
        openEditor(selectedAssets(), "work");
      }),
      openDefault: grid(() => {
        const f = focusedItem();
        if (f) void openWithDefaultApp(f.assetId);
      }),
      "$mod+c": grid((e) => {
        if (window.getSelection()?.toString()) return;
        const f = focusedItem();
        if (f) {
          e.preventDefault();
          void copyImage(f.assetId, f.regionId, useUiStore.getState().cropPadding);
        }
      }),
      copyPath: grid((e) => {
        const f = focusedItem();
        if (f) {
          e.preventDefault();
          void copyFilePath(f.assetId);
        }
      }),
    };
    // Entries named by action id use their (possibly overridden) keys; the rest are fixed keys.
    const bindings: Record<string, (e: KeyboardEvent) => void> = {};
    for (const [id, f] of Object.entries(byId)) bindings[EDITABLE.has(id) ? toTinykeys(effectiveKeys(id, overrides)) : id] = f;
    const off = tinykeys(window, bindings);
    // Hold Ctrl for a moment: shortcut hints appear on visible actions.
    let hintTimer: ReturnType<typeof setTimeout> | undefined;
    const down = (e: KeyboardEvent) => {
      if (e.key === "Control" && !e.repeat) hintTimer = setTimeout(() => set({ hints: true }), motionTokens().hintDelay);
      else if (e.key !== "Control") clearTimeout(hintTimer);
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === "Control") {
        clearTimeout(hintTimer);
        if (st().hints) set({ hints: false });
      }
    };
    const blur = () => {
      clearTimeout(hintTimer);
      set({ hints: false });
    };
    const pointer = () => clearTimeout(hintTimer);
    window.addEventListener("pointerdown", pointer, true);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      off();
      window.removeEventListener("pointerdown", pointer, true);
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, [navigate, client, execute, overrides]);
  return null;
}
