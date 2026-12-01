import { useRouterState } from "@tanstack/react-router";
import { Activity, Component, useEffect, useState } from "react";
import { commands } from "@/ipc/bindings";
import { api } from "@/ipc";
import { smokeCheck } from "@/lib/smoke";
import { isTauri } from "@/lib/platform";
import { strings } from "@/strings";
import { TitleBar } from "@/components/shell/TitleBar";
import { TopBar } from "@/components/shell/TopBar";
import { IndexMenu } from "@/components/shell/IndexMenu";
import { CommandPalette } from "@/components/shell/CommandPalette";
import { ShortcutSheet } from "@/components/shell/ShortcutSheet";
import { GlobalKeys } from "@/components/shell/GlobalKeys";
import { StarterPrompt } from "@/components/shell/StarterPrompt";
import { GettingStarted } from "@/components/shell/GettingStarted";
import { DropHandler } from "@/components/shell/DropHandler";
import { Viewer } from "@/components/viewer/Viewer";
import { QuickLook } from "@/components/grid/QuickLook";
import { Compare } from "@/components/compare/Compare";
import { Tagger } from "@/components/tagging/Tagger";
import { DragLayer } from "@/components/grid/drag";
import { Button } from "@/components/ui/button";
import { renderScreen } from "./screens";

/** Each screen gets its own error boundary. */
class ScreenBoundary extends Component<{ children: React.ReactNode }, { error: Error | null }> {
  override state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override render() {
    if (this.state.error) {
      return (
        <div className="flex h-full flex-col items-start justify-center px-10" role="alert">
          <div className="mb-5 h-1 w-10 bg-danger" />
          <h2 className="display text-2xl font-medium">{strings.errors.boundaryTitle}</h2>
          <p className="mt-2 max-w-xl text-md text-ink-2">{strings.errors.boundaryBody}</p>
          <pre className="mt-4 max-w-2xl text-sm whitespace-pre-wrap text-ink-3">{this.state.error.message}</pre>
          <Button className="mt-6" onClick={() => this.setState({ error: null })}>
            {strings.errors.tryAgain}
          </Button>
        </div>
      );
    }
    return this.props.children;
  }
}

const KEEP = 4;

/** Recent screens stay mounted (hidden with React Activity) so going back is instant. */
function ScreenHost() {
  const loc = useRouterState({ select: (s) => ({ pathname: s.location.pathname, search: s.location.search as Record<string, unknown>, href: s.location.href }) });
  const key = loc.href;
  const [stack, setStack] = useState<{ key: string; pathname: string; search: Record<string, unknown> }[]>([]);
  // Derived state: record each new location as it is rendered.
  if (stack.at(-1)?.key !== key) {
    setStack((s) => [...s.filter((e) => e.key !== key), { key, pathname: loc.pathname, search: loc.search }].slice(-KEEP));
  }
  const entries = stack.some((e) => e.key === key) ? stack : [...stack, { key, pathname: loc.pathname, search: loc.search }];
  return (
    <>
      {entries.map((e) => (
        <Activity key={e.key} mode={e.key === key ? "visible" : "hidden"}>
          <div className="absolute inset-0">
            <ScreenBoundary>{renderScreen(e.pathname, e.search)}</ScreenBoundary>
          </div>
        </Activity>
      ))}
    </>
  );
}

export function RootShell() {
  useEffect(() => {
    // Tell the backend the first screen rendered (the smoke start in `pnpm check` waits for it).
    // In smoke mode, first prove that a thumbnail loads through the archilog:// scheme.
    requestAnimationFrame(() => {
      void api
        .appInfo()
        .then(async (info) => commands.appReady(info.smoke ? await smokeCheck() : null))
        .catch(() => commands.appReady("image:fail appInfo"));
    });
  }, []);
  return (
    <div className="flex h-full flex-col bg-canvas text-ink">
      <TitleBar>
        {!isTauri() && <span className="caps-wide pl-4 text-2xs text-ink-3">{strings.shell.browserMode}</span>}
      </TitleBar>
      <TopBar />
      <main className="relative min-h-0 flex-1">
        <ScreenHost />
        <IndexMenu />
      </main>
      <Viewer />
      <QuickLook />
      <Compare />
      <CommandPalette />
      <ShortcutSheet />
      <Tagger />
      <StarterPrompt />
      <GettingStarted />
      <DropHandler />
      <GlobalKeys />
      <DragLayer />
    </div>
  );
}
