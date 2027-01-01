import { Command } from "cmdk";
import { quoteValue } from "@/lib/queryText";
import { personQuery, workQuery } from "@/components/Links";
import { titleCase } from "@/lib/titleCase";
import { useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { usePeople, useProjects, useTags, redo, undo } from "@/ipc/queries";
import { useUiStore } from "@/state/ui";
import { useOpenClaudeSettings } from "@/lib/identify";
import { setScope } from "@/lib/scope";
import { REDO } from "@/lib/shortcuts";
import { toggleTheme, useIsDark } from "@/lib/theme";
import { strings } from "@/strings";
import { Dialog } from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";

/** Opens with Ctrl+K. */
export function CommandPalette() {
  const open = useUiStore((s) => s.paletteOpen);
  const set = useUiStore((s) => s.set);
  const navigate = useNavigate();
  const client = useQueryClient();
  const projects = useProjects();
  const people = usePeople();
  const tags = useTags();
  const isDark = useIsDark();
  const close = () => set({ paletteOpen: false });
  const openClaude = useOpenClaudeSettings();
  const go = (to: string, search?: Record<string, string>) => {
    close();
    set({ viewer: null, indexOpen: false });
    void navigate({ to, search: search as never });
  };
  const p = strings.palette;
  const group = "[&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:pb-1.5 [&_[cmdk-group-heading]]:text-2xs [&_[cmdk-group-heading]]:text-ink-3";
  const item = "flex h-10 cursor-default items-center justify-between gap-4 rounded-md px-3 text-base text-ink data-[selected=true]:bg-hover";
  return (
    <Dialog open={open} onOpenChange={(o) => set({ paletteOpen: o })} title={strings.shell.commandPalette} hideTitle instant flush className="top-[20%] w-[min(640px,calc(100vw-48px))] translate-y-0">
      <Command label={strings.shell.commandPalette} className="flex flex-col" loop>
        <Command.Input autoFocus placeholder={p.placeholder} className="h-14 border-b border-line bg-transparent px-5 text-md text-ink placeholder:text-ink-4 focus:outline-none" />
        <Command.List className="al-scroll max-h-[50vh] p-2">
          <Command.Empty className="px-3 py-8 text-base text-ink-3">{p.empty}</Command.Empty>
          <Command.Group heading={titleCase(p.navigation)} className={group}>
            <Command.Item className={item} onSelect={() => go("/")}>
              {strings.shell.library} <Kbd keys="Ctrl+1" />
            </Command.Item>
            <Command.Item className={item} onSelect={() => { close(); set({ indexOpen: true }); }}>
              {strings.shell.index} <Kbd keys="Ctrl+2" />
            </Command.Item>
            <Command.Item className={item} onSelect={() => go("/inbox")}>
              {strings.index.inbox} <Kbd keys="Ctrl+3" />
            </Command.Item>
            <Command.Item className={item} onSelect={() => go("/collections")}>
              {strings.index.curated} <Kbd keys="Ctrl+4" />
            </Command.Item>
            <Command.Item className={item} onSelect={() => go("/browse", { q: "is:favorite", title: strings.index.favorites })}>
              {strings.index.favorites} <Kbd keys="Ctrl+5" />
            </Command.Item>
            <Command.Item className={item} onSelect={() => go("/missing")}>
              {strings.index.missing} <Kbd keys="Ctrl+6" />
            </Command.Item>
            <Command.Item className={item} onSelect={() => go("/map")}>
              {strings.shell.map} <Kbd keys="Ctrl+7" />
            </Command.Item>
            <Command.Item className={item} onSelect={() => go("/insights")}>
              {strings.shell.insights} <Kbd keys="Ctrl+8" />
            </Command.Item>
            <Command.Item className={item} onSelect={() => go("/triage")}>
              {strings.shell.triage}
            </Command.Item>
            <Command.Item className={item} onSelect={() => go("/tags")}>
              {strings.shell.tagManager}
            </Command.Item>
            <Command.Item className={item} onSelect={() => go("/rules")}>
              {strings.shell.rules}
            </Command.Item>
            <Command.Item className={item} onSelect={() => go("/settings")}>
              {strings.shell.settings} <Kbd keys="Ctrl+," />
            </Command.Item>
          </Command.Group>
          <Command.Group heading={titleCase(p.actions)} className={group}>
            <Command.Item className={item} onSelect={() => { close(); void undo(client); }}>
              {strings.shell.undo} <Kbd keys="Ctrl+Z" />
            </Command.Item>
            <Command.Item className={item} onSelect={() => { close(); void redo(client); }}>
              {strings.shell.redo} <Kbd keys={REDO} />
            </Command.Item>
            <Command.Item className={item} onSelect={() => { close(); set({ shortcutsOpen: true }); }}>
              {strings.shell.shortcuts} <Kbd keys="Ctrl+/" />
            </Command.Item>
            <Command.Item className={item} onSelect={() => { close(); set({ add: [] }); }}>
              {strings.add.openHint} <Kbd keys="Ctrl+O" />
            </Command.Item>
            <Command.Item className={item} onSelect={() => go("/import")}>
              {strings.importing.palette}
            </Command.Item>
            <Command.Item className={item} onSelect={() => { close(); openClaude(); }}>
              {strings.claude.palette}
            </Command.Item>
            <Command.Item className={item} onSelect={() => { close(); toggleTheme(); }}>
              {isDark ? strings.shell.toLight : strings.shell.toDark} <Kbd keys="Ctrl+Shift+L" />
            </Command.Item>
            {([["architecture", strings.domain.showArchitecture], ["art", strings.domain.showArt], ["both", strings.domain.showBoth]] as const).map(([d, label]) => (
              <Command.Item key={d} className={item} onSelect={() => { close(); setScope(d); }}>
                {label}
              </Command.Item>
            ))}
            <Command.Item className={item} onSelect={() => { close(); set({ tourOpen: true }); }}>
              {strings.tour.open}
            </Command.Item>
          </Command.Group>
          <Command.Group heading={titleCase(p.buildings)} className={group}>
            {(projects.data ?? []).map((b) => (
              <Command.Item key={b.id} value={`building ${b.name} ${b.city ?? ""}`} className={item} onSelect={() => { close(); set({ viewer: null, indexOpen: false }); void navigate({ to: "/browse", search: { q: workQuery(b.name), title: b.name } }); }}>
                <span className="truncate">{b.name}</span>
                <span className="text-2xs text-ink-3">{[b.yearEnd, b.city].filter(Boolean).join(" / ")}</span>
              </Command.Item>
            ))}
          </Command.Group>
          <Command.Group heading={titleCase(p.people)} className={group}>
            {(people.data ?? []).map((pp) => (
              <Command.Item key={pp.id} value={`person ${pp.name} ${pp.aliases.join(" ")}`} className={item} onSelect={() => { close(); set({ viewer: null, indexOpen: false }); void navigate({ to: "/browse", search: { q: personQuery(pp.name), title: pp.name } }); }}>
                {pp.name}
              </Command.Item>
            ))}
          </Command.Group>
          <Command.Group heading={titleCase(p.tags)} className={group}>
            {(tags.data ?? []).filter((t) => !t.hidden).map((t) => (
              <Command.Item key={t.id} value={`tag ${t.name} ${t.aliases.join(" ")} ${t.facetKey}`} className={item} onSelect={() => { close(); set({ viewer: null, indexOpen: false }); void navigate({ to: "/browse", search: { q: `tag:${quoteValue(t.name)}`, title: t.name } }); }}>
                <span>{t.name}</span>
                <span className="text-2xs text-ink-3">{t.facetKey}</span>
              </Command.Item>
            ))}
          </Command.Group>
        </Command.List>
      </Command>
    </Dialog>
  );
}
