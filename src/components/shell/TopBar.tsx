import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { Count } from "@/components/ui/count";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/ipc";
import { useIndexCounts, useJobs, useSearch } from "@/ipc/queries";
import { apply, FIELDS, suggest, type Suggestion } from "@/lib/querySuggest";
import type { QueryError } from "@/ipc/types";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/state/ui";
import { strings } from "@/strings";
import { Tooltip } from "@/components/ui/tooltip";
import { IconClose, IconContrast, IconGear, IconPlus, IconSearch } from "@/components/icons";
import { themeSwitchAttr, toggleTheme, useIsDark } from "@/lib/theme";
import { Button } from "@/components/ui/button";
import { isTauri } from "@/lib/platform";
import { JobsButton } from "./JobsPanel";
import { UpdateButton } from "./UpdateButton";
import { systemButtons } from "./WindowBar";
import { WindowControls } from "./WindowControls";
import { HistoryButtons } from "./HistoryButtons";
import { DomainSwitch } from "./DomainSwitch";

/** Focus the search field from anywhere (/ or Ctrl+F). */
export const searchFieldId = "archilog-search";

/** A top bar item fills the bar's height; the marked one carries a 2px accent rule on the bar's bottom edge. */
const navItem =
  "relative flex h-full items-center text-xs font-medium text-ink-2 transition-colors duration-[var(--al-dur-fast)] hover:text-ink after:absolute after:inset-x-0 after:-bottom-px after:h-(--al-accent-line) after:bg-brand after:opacity-0 after:transition-opacity after:duration-[var(--al-dur-fast)]";

export function TopBar() {
  const navigate = useNavigate();
  const location = useRouterState({ select: (s) => s.location });
  const filtered = location.pathname === "/browse";
  const currentQ = filtered ? ((location.search as { q?: string }).q ?? "") : "";
  const [text, setText] = useState(currentQ);
  // The check result belongs to the text it checked (a stale error must not block Enter).
  const [checked, setChecked] = useState<{ text: string; error: QueryError | null } | null>(null);
  const indexOpen = useUiStore((s) => s.indexOpen);
  const set = useUiStore((s) => s.set);
  const inbox = useSearch({ query: "is:untagged" });
  const jobs = useJobs();
  const inputRef = useRef<HTMLInputElement>(null);
  const counts = useIndexCounts();
  const [focused, setFocused] = useState(false);
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(-1);
  const [dismissed, setDismissed] = useState(false);
  const suggestions = useMemo(() => (focused && !dismissed ? suggest(text, caret, counts.data ?? []) : []), [focused, dismissed, text, caret, counts.data]);
  const showHelp = focused && !dismissed && !text.trim();
  const accept = (s: Suggestion) => {
    const r = apply(text, caret, s);
    setText(r.text);
    setCaret(r.caret);
    setActive(-1);
    requestAnimationFrame(() => inputRef.current?.setSelectionRange(r.caret, r.caret));
  };
  const insertExample = (example: string) => {
    const next = `${text.trim()} ${example}`.trim();
    setText(next);
    setCaret(next.length);
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  // Follow the URL when it changes (derived state, not an effect).
  const [lastQ, setLastQ] = useState(currentQ);
  if (lastQ !== currentQ) {
    setLastQ(currentQ);
    setText(currentQ);
  }
  useEffect(() => {
    if (!text.trim()) return;
    const t = setTimeout(() => {
      void api.checkQuery(text).then(
        (error) => setChecked({ text, error }),
        () => setChecked({ text, error: null }),
      );
    }, 180);
    return () => clearTimeout(t);
  }, [text]);
  const current = text.trim() && checked?.text === text ? checked.error : null;
  // While typing a quoted phrase, an open quote at the end is not an error yet.
  const error = current && focused && current.span.end >= text.length && text.split(`"`).length % 2 === 0 ? null : current;

  const submit = () => {
    // Only a confirmed error for this exact text blocks; the results page reports the rest.
    if (current) return;
    set({ indexOpen: false });
    void navigate({ to: "/browse", search: { q: text.trim(), title: undefined } });
    inputRef.current?.blur();
  };

  // Empties the field; a search that is applied is dropped too, back to the whole library.
  const clear = () => {
    setText("");
    setCaret(0);
    setActive(-1);
    if (filtered) {
      set({ indexOpen: false });
      void navigate({ to: "/" });
    } else inputRef.current?.focus();
  };

  const isDark = useIsDark();
  const native = isTauri();
  // A route's underline steps aside while the index menu is open, so only one item is marked.
  const routeItem = cn(navItem, !indexOpen && "[&.active]:text-ink [&.active]:after:opacity-100");

  return (
    // The window has no system frame: this bar is the title bar. Empty areas drag the window
    // (double-click maximizes); links, buttons, and the search field don't.
    <header className="drag-region relative z-30 flex shrink-0 items-stretch border-b border-line bg-canvas pl-[max(24px,var(--al-lights-w))]" style={{ height: "var(--al-topbar-h)" }} data-tauri-drag-region="deep">
      <Link to="/" aria-label={strings.app.name} className="no-drag display mr-4 flex shrink-0 items-center gap-2.5 self-center min-[1100px]:mr-5 min-[1440px]:mr-7 text-logo leading-none font-bold tracking-[-0.02em] text-ink" onClick={() => set({ indexOpen: false })}>
        <span aria-hidden className="block size-3.5 bg-brand" />
        {/* The mark stands for the name where the bar is too narrow for both the name and the switch. */}
        <span className="hidden min-[1360px]:inline">{strings.app.name}</span>
      </Link>
      <HistoryButtons />
      <DomainSwitch className="mr-3 self-center" />
      <div className="no-drag relative mr-4 flex h-9 min-w-28 flex-1 items-center self-center min-[1100px]:mr-5 min-[1440px]:mr-7" style={{ maxWidth: 560 }} data-tauri-drag-region="false">
        <span className="pointer-events-none absolute left-3 text-ink-3">
          <IconSearch />
        </span>
        <input
          id={searchFieldId}
          ref={inputRef}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setCaret(e.target.selectionStart ?? e.target.value.length);
            setActive(-1);
            setDismissed(false);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? text.length)}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            setDismissed(false);
          }}
          onKeyDown={(e) => {
            const n = suggestions.length;
            if (n && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
              e.preventDefault();
              setActive((a) => (e.key === "ArrowDown" ? (a + 1) % n : (a - 1 + n) % n));
            } else if (n && e.key === "Tab" && !e.shiftKey) {
              e.preventDefault();
              accept(suggestions[Math.max(0, active)]!);
            } else if (e.key === "Enter") {
              if (n && active >= 0) {
                e.preventDefault();
                accept(suggestions[active]!);
              } else submit();
            } else if (e.key === "Escape") {
              if (n || showHelp) setDismissed(true);
              else {
                setText(currentQ);
                inputRef.current?.blur();
              }
            }
          }}
          role="combobox"
          aria-expanded={suggestions.length > 0}
          aria-controls="search-suggestions"
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? `search-s-${active}` : undefined}
          placeholder={strings.shell.searchPlaceholder}
          aria-label={strings.shell.search}
          aria-invalid={!!error}
          aria-describedby={error ? "search-error" : undefined}
          spellCheck={false}
          className={cn(
            "h-9 w-full rounded-lg border bg-surface pl-9 text-base text-ink placeholder:text-ink-4 focus:bg-canvas focus:outline-none",
            text ? "pr-10" : "pr-3",
            error ? "border-danger" : "border-transparent focus:border-line-strong",
          )}
        />
        {text && (
          <Tooltip label={strings.grid.clear} hint={false}>
            {/* Pressing it must not take focus from the field first (that would close the list under it). */}
            <button type="button" aria-label={strings.grid.clear} onPointerDown={(e) => e.preventDefault()} onClick={clear} className="absolute right-1.5 flex size-6 items-center justify-center rounded-sm text-ink-3 hover:bg-hover hover:text-ink">
              <IconClose />
            </button>
          </Tooltip>
        )}
        {suggestions.length > 0 ? (
          <ul id="search-suggestions" role="listbox" aria-label={strings.search.suggestions} className="absolute top-full left-0 z-40 mt-2 w-max max-w-[min(44rem,calc(100vw-32px))] min-w-full rounded-lg border border-line bg-raised p-inset-list shadow-popover">
            {suggestions.map((sg, i) => (
              <li
                key={`${sg.insert}-${i}`}
                id={`search-s-${i}`}
                role="option"
                aria-selected={i === active}
                // Keep focus in the field.
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => accept(sg)}
                onPointerEnter={() => setActive(i)}
                className={cn("flex h-9 cursor-default items-center gap-3 rounded-sm px-3", i === active && "bg-hover")}
              >
                <span className="flex min-w-0 items-baseline text-base">
                  <span className="min-w-0 truncate text-ink">{sg.label}</span>
                  {sg.count !== undefined && <Count value={sg.count} />}
                </span>
                <span className="min-w-12 flex-1 shrink-[100] truncate text-2xs text-ink-3">{sg.detail}</span>
              </li>
            ))}
          </ul>
        ) : showHelp ? (
          <div className="absolute top-full left-0 z-40 mt-2 w-[max(100%,36rem)] rounded-lg border border-line bg-raised p-5 shadow-popover" onPointerDown={(e) => e.preventDefault()}>
            <div className="mb-3 text-2xs font-medium text-ink-3">{strings.search.help}</div>
            <ul className="grid grid-cols-2 gap-x-8 gap-y-0.5">
              {[...FIELDS.slice(0, 8).map((f) => [f.example, ""] as const), ["element:beam,column", strings.search.either], ["element:arch+ceiling", strings.search.both], ["-material:glass", strings.search.exclude], ["year:1960..1975", strings.search.range], [`"${strings.search.phraseExample}"`, strings.search.phrase]].map(([ex, note]) => (
                <li key={ex}>
                  <button type="button" className="-mx-2 flex w-[calc(100%+16px)] items-baseline gap-2 rounded-sm px-2 py-1 text-left text-sm text-ink hover:bg-hover" onClick={() => insertExample(ex)}>
                    <span className="whitespace-nowrap">{ex}</span>
                    {note && <span className="truncate text-xs text-ink-3">{note}</span>}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : error ? (
          <div id="search-error" role="status" className="absolute top-full left-0 mt-2 rounded-md bg-ink px-3 py-1.5 text-sm text-ink-inverse shadow-popover">
            {error.message}
          </div>
        ) : null}
      </div>
      <nav className="no-drag flex shrink-0 items-stretch gap-3 min-[1100px]:gap-4 min-[1440px]:gap-6" aria-label={strings.shell.nav} data-tauri-drag-region="false">
        {/* Marked on the library and on any filter of it. */}
        <Tooltip label={strings.shell.library} shortcut="Ctrl+1">
          <Link to="/" activeOptions={{ exact: true }} className={cn(routeItem, filtered && !indexOpen && "text-ink after:opacity-100")} onClick={() => set({ indexOpen: false })}>
            {strings.shell.library}
          </Link>
        </Tooltip>
        <Tooltip label={strings.shell.index} shortcut="Ctrl+2">
          <button type="button" aria-expanded={indexOpen} aria-controls="index-menu" onClick={() => set({ indexOpen: !indexOpen })} className={cn(navItem, indexOpen && "text-ink after:opacity-100")}>
            {strings.shell.index}
          </button>
        </Tooltip>
        <Tooltip label={strings.shell.map} shortcut="Ctrl+7">
          <Link to="/map" className={routeItem} onClick={() => set({ indexOpen: false })}>
            {strings.shell.map}
          </Link>
        </Tooltip>
        <Tooltip label={strings.shell.insights} shortcut="Ctrl+8">
          <Link to="/insights" className={routeItem} onClick={() => set({ indexOpen: false })}>
            {strings.shell.insights}
          </Link>
        </Tooltip>
        {/* Only while something waits in it (D-149); Ctrl+3 still opens it. */}
        {inbox.data && inbox.data.imageCount > 0 && (
          <Tooltip label={strings.shell.inbox} shortcut="Ctrl+3">
            <Link to="/inbox" className={routeItem} onClick={() => set({ indexOpen: false })}>
              {/* The count stands on the word's baseline, at its size. */}
              <span className="flex items-baseline">
                {strings.shell.inbox}
                <Count value={inbox.data.imageCount} />
              </span>
            </Link>
          </Tooltip>
        )}
      </nav>
      <div className={cn("ml-auto flex shrink-0 items-stretch pl-3 min-[1100px]:pl-4 min-[1440px]:pl-6", !native && "pr-6", systemButtons() && "pr-2")}>
        <div className="no-drag flex items-center gap-3 self-center pr-3 min-[1100px]:gap-4 min-[1100px]:pr-4" data-tauri-drag-region="false">
          {!native && <span className="hidden text-xs text-ink-3 min-[1440px]:inline">{strings.shell.browserMode}</span>}
          <JobsButton jobs={jobs.data ?? []} />
          <Tooltip label={isDark ? strings.shell.toLight : strings.shell.toDark} shortcut="Ctrl+Shift+L">
            <Button variant="ghost" size="iconSm" aria-label={isDark ? strings.shell.toLight : strings.shell.toDark} onClick={toggleTheme} className="text-ink-2 hover:text-ink" {...{ [themeSwitchAttr]: "" }}>
              <IconContrast className={cn("transition-transform duration-[var(--al-dur-slow)] ease-out motion-reduce:transition-none", isDark && "rotate-180")} />
            </Button>
          </Tooltip>
          {/* Settings: a gear beside light and dark, out of the row of places (D-149). */}
          <Tooltip label={strings.shell.settingsHint} shortcut="Ctrl+,">
            <Link
              to="/settings"
              aria-label={strings.shell.settings}
              onClick={() => set({ indexOpen: false })}
              className="flex size-7 items-center justify-center rounded-md text-ink-2 transition-colors duration-[var(--al-dur-fast)] hover:bg-hover hover:text-ink focus-visible:outline-(length:--al-accent-line) focus-visible:outline-offset-1 focus-visible:outline-[var(--al-focus)] [&.active]:text-brand"
            >
              <IconGear />
            </Link>
          </Tooltip>
          <UpdateButton />
          <Tooltip label={strings.add.openHint} shortcut="Ctrl+O">
            <Button size="sm" className="gap-1.5 px-2 min-[1200px]:pr-3" aria-label={strings.add.open} onClick={() => set({ add: [], indexOpen: false })}>
              <IconPlus />
              <span className="hidden min-[1200px]:inline">{strings.add.open}</span>
            </Button>
          </Tooltip>
        </div>
        <WindowControls />
      </div>
    </header>
  );
}
