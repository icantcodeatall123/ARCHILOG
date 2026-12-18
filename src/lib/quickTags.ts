// Quick tags (D-152): up to nine tags, in order, on the keys 1 to 9. A key adds its tag to the
// selected images, or takes it off when every one of them already has it. They are the pinned
// tags of the settings, which the tag picker also lists first.
import type { QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@/ipc";
import { holdResults, keys } from "@/ipc/keys";
import { saveSettings } from "@/ipc/queries";
import type { AppSettings, Command, TagInfo } from "@/ipc/types";
import { strings } from "@/strings";

export const QUICK_TAGS = 9;

/** The quick tags' ids, in key order. */
export function quickTagIds(settings: AppSettings | undefined): string[] {
  return (settings?.pinnedTags ?? []).slice(0, QUICK_TAGS);
}

/** Save a new list of quick tags: shown at once, then saved. */
export function setQuickTags(client: QueryClient, ids: string[]): void {
  const pinnedTags = [...new Set(ids)].slice(0, QUICK_TAGS);
  const current = client.getQueryData<AppSettings>(keys.settings);
  if (current) client.setQueryData<AppSettings>(keys.settings, { ...current, pinnedTags });
  saveSettings(client, { pinnedTags }).catch(() => void client.invalidateQueries({ queryKey: keys.settings }));
}

/**
 * Key `n` (1 to 9) on these images: its tag goes on all of them, or comes off when all of them
 * have it. Says what it did in a toast. The results hold still until the selection is cleared, so
 * several keys can be pressed in a row on the same images.
 */
export async function applyQuickTag(client: QueryClient, execute: (cmd: Command) => Promise<unknown>, n: number, assetIds: string[]): Promise<void> {
  if (!assetIds.length) return;
  const settings = client.getQueryData<AppSettings>(keys.settings) ?? (await client.fetchQuery({ queryKey: keys.settings, queryFn: api.getSettings }));
  const tagId = quickTagIds(settings)[n - 1];
  if (!tagId) {
    toast(strings.quick.none(n), { duration: 3000 });
    return;
  }
  const tags = client.getQueryData<TagInfo[]>(keys.tags) ?? (await client.fetchQuery({ queryKey: keys.tags, queryFn: () => api.tags(null) }));
  const name = (tags ?? []).find((t) => t.id === tagId)?.name ?? "";
  const state = await client.fetchQuery({ queryKey: keys.editState(assetIds), queryFn: () => api.editState(assetIds) });
  const have = state.tags.find((t) => t.tag.id === tagId)?.count ?? 0;
  const off = have >= assetIds.length;
  // The images stay in view for the next key, even if the tag takes them out of the results.
  holdResults(client, true);
  await execute({ type: off ? "removeTags" : "addTags", targets: assetIds.map((id) => ({ kind: "asset" as const, id })), tagIds: [tagId] });
  toast(off ? strings.quick.removed(name, assetIds.length) : strings.quick.added(name, assetIds.length), { duration: 2500 });
}
