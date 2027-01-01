import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauri } from "@/lib/platform";
import { cn } from "@/lib/utils";
import { strings } from "@/strings";
import { systemButtons, WindowBar } from "./WindowBar";

function useMaximized() {
  const [maximized, setMaximized] = useState(false);
  const native = isTauri();
  useEffect(() => {
    if (!native) return;
    const win = getCurrentWindow();
    let unlisten: (() => void) | undefined;
    void win.isMaximized().then(setMaximized);
    void win
      .onResized(() => {
        void win.isMaximized().then(setMaximized);
      })
      .then((u) => {
        unlisten = u;
      });
    return () => unlisten?.();
  }, [native]);
  return maximized;
}

/**
 * Minimize, maximize, close. The window has no system frame, so the bar that holds these is the
 * title bar. On a Mac the system draws them, at the other end of the bar. Renders nothing in
 * browser mode.
 */
export function WindowControls({ tone = "app" }: { tone?: "app" | "viewer" }) {
  const maximized = useMaximized();
  if (!isTauri()) return null;
  if (systemButtons()) return <WindowBar className="h-full" />;
  return (
    <div className="no-drag flex h-full shrink-0">
      <CaptionButton tone={tone} label={strings.titleBar.minimize} onClick={() => void getCurrentWindow().minimize()}>
        <path d="M0 5.5h10" />
      </CaptionButton>
      <CaptionButton tone={tone} label={maximized ? strings.titleBar.restore : strings.titleBar.maximize} onClick={() => void getCurrentWindow().toggleMaximize()}>
        {maximized ? (
          <>
            <path d="M.5 2.5h7v7h-7z" />
            <path d="M2.5 2.5v-2h7v7h-2" />
          </>
        ) : (
          <path d="M.5 .5h9v9h-9z" />
        )}
      </CaptionButton>
      <CaptionButton tone={tone} label={strings.titleBar.close} danger onClick={() => void getCurrentWindow().close()}>
        <path d="M.5 .5l9 9M9.5 .5l-9 9" />
      </CaptionButton>
    </div>
  );
}

function CaptionButton({ label, onClick, danger, tone, children }: { label: string; onClick: () => void; danger?: boolean; tone: "app" | "viewer"; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn(
        "flex h-full items-center justify-center transition-colors duration-[var(--al-dur-press)]",
        tone === "viewer" ? "text-viewer-ink-2 hover:text-viewer-ink" : "text-ink-2 hover:text-ink",
        danger ? "hover:bg-danger hover:text-on-brand" : tone === "viewer" ? "hover:bg-viewer-hover active:bg-viewer-press" : "hover:bg-hover active:bg-press",
      )}
      style={{ width: "var(--al-caption-btn-w)" }}
    >
      <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1" aria-hidden>
        {children}
      </svg>
    </button>
  );
}
