import { useEffect, useRef, useState } from "react";
import { motionTokens, useReduceMotion } from "@/lib/motion";
import { cn } from "@/lib/utils";

/**
 * Skeleton timing: show only when loading takes longer than ~150 ms, and once shown keep it
 * for at least ~300 ms so it never flashes.
 */
export function useSkeleton(loading: boolean): boolean {
  const m = motionTokens();
  const [show, setShow] = useState(false);
  const shownAt = useRef(0);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    if (loading) {
      t = setTimeout(() => {
        shownAt.current = performance.now();
        setShow(true);
      }, m.skeletonDelay);
    } else if (show) {
      const left = m.skeletonMin - (performance.now() - shownAt.current);
      t = setTimeout(() => setShow(false), Math.max(0, left));
    }
    return () => clearTimeout(t);
  }, [loading, show, m.skeletonDelay, m.skeletonMin]);
  return show;
}

/** A placeholder block. Shimmers unless motion is reduced. */
export function Skeleton({ className, style }: { className?: string; style?: React.CSSProperties }) {
  const reduce = useReduceMotion();
  return <div aria-hidden className={cn("bg-skeleton", !reduce && "al-shimmer", className)} style={style} />;
}
