import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useFacets, useSettings, useTags } from "@/ipc/queries";
import { QUICK_TAGS, quickTagIds, setQuickTags } from "@/lib/quickTags";
import { titleCase } from "@/lib/titleCase";
import { strings } from "@/strings";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { MoveButtons } from "@/components/ui/rail";
import { Tooltip } from "@/components/ui/tooltip";
import { PopoverContent, PopoverRoot, PopoverTrigger } from "@/components/ui/popover";
import { TagChooser } from "@/components/tagging/TagChooser";
import { IconClose, IconPlus } from "@/components/icons";

/** Settings, Tags: the quick tags on the keys 1 to 9, in order (D-152). */
export function QuickTagsSettings() {
  const client = useQueryClient();
  const settings = useSettings();
  const tags = useTags();
  const facets = useFacets();
  const [adding, setAdding] = useState(false);
  const s = strings.quick;
  const quick = quickTagIds(settings.data);
  const byId = new Map((tags.data ?? []).map((t) => [t.id, t]));
  const facetName = new Map((facets.data ?? []).map((f) => [f.id, f.name]));
  const move = (i: number, by: -1 | 1) => {
    const next = [...quick];
    const j = i + by;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j]!, next[i]!];
    setQuickTags(client, next);
  };
  return (
    <div className="mt-8">
      <h3 className="font-display text-md font-bold text-ink">{titleCase(s.title)}</h3>
      <p className="mt-1 max-w-2xl text-sm text-ink-2">{s.intro}</p>
      {quick.length === 0 ? (
        <p className="mt-3 text-sm text-ink-3">{s.empty}</p>
      ) : (
        <ol className="mt-3 divide-y divide-line border-y border-line">
          {quick.map((id, i) => {
            const t = byId.get(id);
            const name = t?.name ?? id;
            return (
              <li key={id} className="group flex items-center gap-3 py-1.5">
                <Kbd keys={String(i + 1)} />
                <span className="min-w-0 flex-1 truncate text-base text-ink">{name}</span>
                {t && <span className="shrink-0 text-sm text-ink-3">{facetName.get(t.facetId)}</span>}
                <MoveButtons upLabel={s.up(name)} downLabel={s.down(name)} first={i === 0} last={i === quick.length - 1} onMove={(by) => move(i, by)} />
                <Tooltip label={s.remove(name)} hint={false}>
                  <Button variant="ghost" size="iconSm" aria-label={s.remove(name)} onClick={() => setQuickTags(client, quick.filter((x) => x !== id))}>
                    <IconClose />
                  </Button>
                </Tooltip>
              </li>
            );
          })}
        </ol>
      )}
      {quick.length < QUICK_TAGS && (
        <PopoverRoot open={adding} onOpenChange={setAdding}>
          <PopoverTrigger asChild>
            <Button variant="secondary" className="mt-4 gap-1.5 [&_svg]:size-3.5">
              <IconPlus />
              {s.add}
            </Button>
          </PopoverTrigger>
          <PopoverContent open={adding}>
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
