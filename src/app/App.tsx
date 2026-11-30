import { useEffect } from "react";
import { commands } from "@/ipc/bindings";
import { TitleBar } from "@/components/shell/TitleBar";
import { isTauri } from "@/lib/platform";
import { strings } from "@/strings";

/** Phase 0 placeholder shell. Replaced by the router shell in Phase 3. */
export function App() {
  useEffect(() => {
    // Tell the backend the first screen rendered (used by the smoke start in `pnpm check`).
    requestAnimationFrame(() => void commands.appReady().catch(() => {}));
  }, []);

  return (
    <div className="flex h-full flex-col bg-canvas text-ink">
      <TitleBar>
        <span className="caps-wide pl-4 text-2xs text-ink-3">{isTauri() ? "" : strings.shell.browserMode}</span>
      </TitleBar>
      <header
        className="flex shrink-0 items-center gap-6 border-b border-line px-6"
        style={{ height: "var(--al-topbar-h)" }}
      >
        <span className="caps-wide text-sm font-semibold">{strings.app.name}</span>
      </header>
      <main className="flex flex-1 items-center justify-center p-10">
        <div className="max-w-xl">
          <div className="mb-6 h-1 w-12 bg-brand" />
          <h1 className="display text-3xl font-medium">{strings.shell.placeholderTitle}</h1>
          <p className="mt-4 text-md text-ink-2">{strings.shell.placeholderBody}</p>
        </div>
      </main>
    </div>
  );
}
