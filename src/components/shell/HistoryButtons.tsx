import { useCanGoBack, useRouter, useRouterState } from "@tanstack/react-router";
import { useEffect } from "react";
import { isMac } from "@/lib/platform";
import { strings } from "@/strings";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { IconArrow } from "@/components/icons";

/** On a Mac Alt+Left moves through the words of a text field, and ⌘[ goes back in every browser. */
const KEYS = isMac ? { back: "Ctrl+[", forward: "Ctrl+]" } : { back: "Alt+←", forward: "Alt+→" };

/** -1 back, 1 forward, 0 for any other key. */
function direction(e: KeyboardEvent): -1 | 0 | 1 {
  if (e.ctrlKey || e.shiftKey || (isMac ? !e.metaKey || e.altKey : !e.altKey)) return 0;
  const key = isMac ? e.code : e.key;
  return key === (isMac ? "BracketLeft" : "ArrowLeft") ? -1 : key === (isMac ? "BracketRight" : "ArrowRight") ? 1 : 0;
}

/** Back and forward through the pages visited: the buttons, their keys, and a mouse's side buttons. */
export function HistoryButtons() {
  const router = useRouter();
  const canBack = useCanGoBack();
  const index = useRouterState({ select: (s) => (s.location.state as { __TSR_index?: number }).__TSR_index ?? 0 });
  const canForward = index < router.history.length - 1;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const to = direction(e);
      if (to === 0) return;
      e.preventDefault();
      if (to < 0) router.history.back();
      else router.history.forward();
    };
    const mouse = (e: MouseEvent) => {
      if (e.button === 3) {
        e.preventDefault();
        router.history.back();
      } else if (e.button === 4) {
        e.preventDefault();
        router.history.forward();
      }
    };
    window.addEventListener("keydown", key);
    window.addEventListener("mouseup", mouse);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("mouseup", mouse);
    };
  }, [router]);
  return (
    <div className="no-drag mr-5 flex shrink-0 items-center gap-1 self-center" data-tauri-drag-region="false">
      <Tooltip label={strings.shell.back} shortcut={KEYS.back}>
        <Button variant="secondary" size="iconSm" aria-label={strings.shell.back} disabled={!canBack} onClick={() => router.history.back()}>
          <IconArrow dir="left" />
        </Button>
      </Tooltip>
      <Tooltip label={strings.shell.forward} shortcut={KEYS.forward}>
        <Button variant="secondary" size="iconSm" aria-label={strings.shell.forward} disabled={!canForward} onClick={() => router.history.forward()}>
          <IconArrow dir="right" />
        </Button>
      </Tooltip>
    </div>
  );
}
