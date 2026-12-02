import { SHORTCUTS, effectiveKeys, type ShortcutGroup } from "@/lib/shortcuts";
import { titleCase } from "@/lib/titleCase";
import { useSettings } from "@/ipc/queries";
import { useUiStore } from "@/state/ui";
import { strings } from "@/strings";
import { Dialog } from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";

export function ShortcutSheet() {
  const open = useUiStore((s) => s.shortcutsOpen);
  const set = useUiStore((s) => s.set);
  const groups: ShortcutGroup[] = ["General", "Grid", "Viewer", "Snips"];
  const overrides = useSettings().data?.shortcuts;
  return (
    <Dialog open={open} onOpenChange={(o) => set({ shortcutsOpen: o })} title={strings.shortcutsSheet.title} instant className="w-[min(880px,calc(100vw-48px))]">
      <div className="al-scroll grid max-h-[70vh] grid-cols-1 gap-x-10 gap-y-6 md:grid-cols-2">
        {groups.map((g) => (
          <section key={g}>
            <h3 className="mb-2 text-2xs font-medium text-ink-3">{titleCase(g)}</h3>
            <ul>
              {SHORTCUTS.filter((s) => s.group === g).map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-4 border-b border-line py-2 text-base">
                  <span>{s.label}</span>
                  <Kbd keys={effectiveKeys(s.id, overrides)} />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
