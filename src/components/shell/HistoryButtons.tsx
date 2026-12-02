import { useCanGoBack, useRouter, useRouterState } from "@tanstack/react-router";
import { useEffect } from "react";
import { strings } from "@/strings";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { IconArrow } from "@/components/icons";

/**
 * Back and forward through the pages visited, like a browser: two buttons at the start of the top
 * bar, Alt+Left and Alt+Right, and the side buttons of a mouse.
 */
export function HistoryButtons() {
  const router = useRouter();
  const canBack = useCanGoBack();
  const index = useRouterState({ select: (s) => (s.location.state as { __TSR_index?: number }).__TSR_index ?? 0 });
  const canForward = index < router.history.length - 1;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.shiftKey) return;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        router.history.back();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        router.history.forward();
      }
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
      <Tooltip label={strings.shell.back} shortcut="Alt+←">
        <Button variant="secondary" size="iconSm" aria-label={strings.shell.back} disabled={!canBack} onClick={() => router.history.back()}>
          <IconArrow dir="left" />
        </Button>
      </Tooltip>
      <Tooltip label={strings.shell.forward} shortcut="Alt+→">
        <Button variant="secondary" size="iconSm" aria-label={strings.shell.forward} disabled={!canForward} onClick={() => router.history.forward()}>
          <IconArrow dir="right" />
        </Button>
      </Tooltip>
    </div>
  );
}
