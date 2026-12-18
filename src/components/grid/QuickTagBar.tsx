import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useQueryClient } from "@tanstack/react-query";
import { holdResults } from "@/ipc/keys";
import { useEditState, useExecute, useSettings, useTags } from "@/ipc/queries";
import { applyQuickTag, QUICK_TAGS, quickTagIds, setQuickTags } from "@/lib/quickTags";
import { motionTokens, useReduceMotion } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { selectedAssetIds, useUiStore } from "@/state/ui";
import { strings } from "@/strings";
import { Kbd } from "@/components/ui/kbd";
import { PopoverContent, PopoverRoot, PopoverTrigger } from "@/components/ui/popover";
import { TagChooser } from "@/components/tagging/TagChooser";
import { IconPlus } from "@/components/icons";

/**
 * While images are selected, the quick tags float over the foot of the grid (D-152): each with
 * its key, ringed in red when every selected image has it, dashed when some do. A click does what
 * its key does; the plus adds a quick tag.
 */
export function QuickTagBar() {
  const selection = useUiStore((s) => s.selection);
  const reduce = useReduceMotion();
  const m = motionTokens();
  const ids = selection.size > 0 ? selectedAssetIds() : [];
  const client = useQueryClient();
  // Quick tagging holds the results still; clearing the selection (or leaving) lets them catch up.
  const active = ids.length > 0;
  useEffect(() => {
    if (!active) holdResults(client, false);
  }, [active, client]);
  useEffect(() => () => holdResults(client, false), [client]);
  return (
    <AnimatePresence>
      {ids.length > 0 && (
        <motion.div
          className="pointer-events-none absolute inset-x-0 bottom-5 z-20 flex justify-center px-6"
          initial={reduce ? { opacity: 0 } : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0, transition: { duration: m.durBase, ease: m.easeOut } }}
          exit={{ opacity: 0, y: reduce ? 0 : 12, transition: { duration: m.durExit, ease: m.easeExit } }}
        >
          <Bar assetIds={ids} />
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function Bar({ assetIds }: { assetIds: string[] }) {
  const client = useQueryClient();
  const execute = useExecute();
  const settings = useSettings();
  const tags = useTags();
  const state = useEditState(assetIds).data;
  const [adding, setAdding] = useState(false);
  const s = strings.quick;
  const quick = quickTagIds(settings.data);
  const byId = new Map((tags.data ?? []).map((t) => [t.id, t]));
  const count = new Map((state?.tags ?? []).map((t) => [t.tag.id, t.count]));
  const total = state?.total ?? assetIds.length;
  return (
    <div role="toolbar" aria-label={s.title} className="pointer-events-auto flex max-w-full flex-wrap items-center gap-1.5 rounded-lg border border-line bg-raised p-1.5 shadow-popover">
      <span className="px-2 text-xs text-ink-3">{s.title}</span>
      {quick.map((id, i) => {
        const tag = byId.get(id);
        if (!tag) return null;
        const n = count.get(id) ?? 0;
        const on = n > 0 && n >= total;
        const some = n > 0 && !on;
        return (
          <button
            key={id}
            type="button"
            aria-pressed={some ? "mixed" : on}
            aria-keyshortcuts={String(i + 1)}
            title={on ? s.takeOff(tag.name) : s.put(tag.name)}
            onClick={() => void applyQuickTag(client, (cmd) => execute.mutateAsync(cmd), i + 1, assetIds)}
            className={cn(
              "flex h-8 items-center gap-2 rounded-md border pr-3 pl-1.5 text-sm transition-colors duration-[var(--al-dur-fast)]",
              on ? "al-redline text-ink" : some ? "border-dashed border-brand text-ink" : "border-line text-ink-2 hover:border-line-strong hover:text-ink",
            )}
          >
            <Kbd keys={String(i + 1)} />
            <span className="max-w-40 truncate">{tag.name}</span>
          </button>
        );
      })}
      {quick.length < QUICK_TAGS && (
        <PopoverRoot open={adding} onOpenChange={setAdding}>
          <PopoverTrigger asChild>
            <button type="button" aria-label={s.add} title={s.add} className="flex h-8 items-center gap-1.5 rounded-md px-2.5 text-sm text-ink-2 hover:bg-hover hover:text-ink [&_svg]:size-3.5">
              <IconPlus />
              {quick.length === 0 && s.add}
            </button>
          </PopoverTrigger>
          <PopoverContent open={adding} side="top" align="end">
            <TagChooser
              exclude={quick}
              onChoose={(t) => {
                setQuickTags(client, [...quick, t.id]);
                setAdding(false);
              }}
            />
          </PopoverContent>
        </PopoverRoot>
      )}
    </div>
  );
}
