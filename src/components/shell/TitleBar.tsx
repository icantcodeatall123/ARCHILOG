import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauri } from "@/lib/platform";
import { strings } from "@/strings";

/**
 * Custom title bar. The whole bar is a drag region; the caption buttons sit in a fixed inset
 * (--al-caption-inset) so content never collides with them.
 */
export function TitleBar({ children }: { children?: React.ReactNode }) {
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

  return (
    <div
      className="drag-region relative flex shrink-0 items-center bg-canvas"
      style={{ height: "var(--al-titlebar-h)", paddingRight: "var(--al-caption-inset)" }}
      data-tauri-drag-region
      onDoubleClick={() => native && void getCurrentWindow().toggleMaximize()}
    >
      <div className="flex min-w-0 flex-1 items-center" data-tauri-drag-region>
        {children}
      </div>
      {native && (
        <div className="no-drag absolute top-0 right-0 flex h-full">
          <CaptionButton label={strings.titleBar.minimize} onClick={() => void getCurrentWindow().minimize()}>
            <path d="M0 5.5h10" />
          </CaptionButton>
          <CaptionButton
            label={maximized ? strings.titleBar.restore : strings.titleBar.maximize}
            onClick={() => void getCurrentWindow().toggleMaximize()}
          >
            {maximized ? (
              <>
                <path d="M2.5 2.5h7v7h-7z" />
                <path d="M2.5 2.5V.5h7v7h-2" transform="translate(0 0)" />
              </>
            ) : (
              <path d="M.5 .5h9v9h-9z" />
            )}
          </CaptionButton>
          <CaptionButton label={strings.titleBar.close} danger onClick={() => void getCurrentWindow().close()}>
            <path d="M.5 .5l9 9M9.5 .5l-9 9" />
          </CaptionButton>
        </div>
      )}
    </div>
  );
}

function CaptionButton({
  label,
  onClick,
  danger,
  children,
}: {
  label: string;
  onClick: () => void;
  danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={
        "flex h-full items-center justify-center text-ink-2 hover:text-ink " +
        (danger ? "hover:bg-danger hover:text-on-brand" : "hover:bg-hover active:bg-press")
      }
      style={{ width: "var(--al-caption-btn-w)" }}
    >
      <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1" aria-hidden>
        {children}
      </svg>
    </button>
  );
}
