import { useQueryClient } from "@tanstack/react-query";
import { strings } from "@/strings";
import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { tinykeys } from "tinykeys";
import { events, type MenuChoice } from "@/ipc/bindings";
import { redo, undo, useExecute, useSettings } from "@/ipc/queries";
import { copyFilePath, copyImage, openWithDefaultApp, revealInExplorer } from "@/lib/actions";
import { motionTokens } from "@/lib/motion";
import { isMac, isTauri } from "@/lib/platform";
import { toggleTheme } from "@/lib/theme";
import { EDITABLE, effectiveKeys, toTinykeys, typing } from "@/lib/shortcuts";
import { useUiStore, selectedAssetIds } from "@/state/ui";
import { openEditor } from "@/components/edit/BulkEdit";
import { applyQuickTag } from "@/lib/quickTags";
import { searchFieldId } from "./TopBar";

/** True when the key comes from inside an open dialog or menu: grid keys don't reach through it. */
function inOverlay(e: KeyboardEvent): boolean {
  const t = e.target as Element | null;
  return !!t?.closest?.('[role="dialog"], [role="alertdialog"], [role="menu"]');
}

/** The focused (or first selected) grid item. */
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

/** The selection's images, or the focused one when nothing is selected. */
function selectedAssets(): string[] {
  const ids = selectedAssetIds();
  const f = ids.length ? null : focusedItem();
  return f ? [f.assetId] : ids;
}

/** App-wide shortcuts. Single-key ones are ignored while typing or while the viewer is open. */
export function GlobalKeys() {
  const navigate = useNavigate();
  const client = useQueryClient();
  const { mutate, mutateAsync } = useExecute();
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
      goFavorites: go("/browse", { q: "is:favorite", title: strings.index.favorites }),
      goMissing: go("/missing"),
      goMap: go("/map"),
      goInsights: go("/insights"),
      settings: go("/settings"),
      add: (e) => {
        e.preventDefault();
        if (st().add === null) set({ add: [] });
      },
      theme: (e) => {
        e.preventDefault();
        toggleTheme();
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
        if (ids.length) mutate({ type: "setFavorite", assetIds: ids, favorite: true });
      }),
      tag: grid((e) => {
        e.preventDefault();
        // A focused snip on its own: its own tags, in the panel beside it.
        const f = focusedItem();
        if (f?.regionId && st().selection.size <= 1) {
          set({ viewer: { assetId: f.assetId, regionId: f.regionId, from: "snip" }, infoOpen: true, infoEditing: true, editSection: "snip" });
          return;
        }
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
    // Quick tags (D-152): 1 to 9 put a tag on the selected images, or take it off.
    for (let n = 1; n <= 9; n++) {
      byId[String(n)] = grid((e) => {
        const ids = selectedAssets();
        if (!ids.length) return;
        e.preventDefault();
        void applyQuickTag(client, mutateAsync, n, ids).catch(() => {});
      });
    }
    const bindings: Record<string, (e: KeyboardEvent) => void> = {};
    for (const [id, f] of Object.entries(byId)) bindings[EDITABLE.has(id) ? toTinykeys(effectiveKeys(id, overrides)) : id] = f;
    const off = tinykeys(window, bindings);
    // The menu bar of a Mac has some of them too (src-tauri/src/mac.rs).
    const inField = () => document.activeElement?.matches("input, textarea, [contenteditable]");
    const byMenu: Record<MenuChoice, () => void> = {
      settings: () => byId.settings!(new KeyboardEvent("keydown")),
      add: () => byId.add!(new KeyboardEvent("keydown")),
      shortcuts: () => byId.sheet!(new KeyboardEvent("keydown")),
      // In a text field they undo the typing, as the keys do.
      undo: () => void (inField() ? document.execCommand("undo") : undo(client)),
      redo: () => void (inField() ? document.execCommand("redo") : redo(client)),
    };
    const menu = isMac && isTauri() ? events.archilogMenu.listen((e) => byMenu[e.payload.choice]()) : null;
    // Hold Ctrl (⌘) for a moment: shortcut hints appear on visible actions.
    const held = isMac ? "Meta" : "Control";
    let hintTimer: ReturnType<typeof setTimeout> | undefined;
    const down = (e: KeyboardEvent) => {
      if (e.key === held && !e.repeat) hintTimer = setTimeout(() => set({ hints: true }), motionTokens().hintDelay);
      else if (e.key !== held) clearTimeout(hintTimer);
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === held) {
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
      void menu?.then((stop) => stop());
      clearTimeout(hintTimer);
      window.removeEventListener("pointerdown", pointer, true);
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, [navigate, client, mutate, mutateAsync, overrides]);
  return null;
}
