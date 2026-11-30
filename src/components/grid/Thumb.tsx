import { motion } from "motion/react";
import { useState } from "react";
import { motionTokens, useReduceMotion } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";

/** Parse the browser-mode crop suffix `#crop=x,y,w,h` (the real app serves real crops). */
function parseCrop(src: string): { url: string; rect: { x: number; y: number; w: number; h: number } | null } {
  const i = src.indexOf("#crop=");
  if (i < 0) return { url: src, rect: null };
  const [x, y, w, h] = src.slice(i + 6).split(",").map(Number);
  return { url: src.slice(0, i), rect: x !== undefined && y !== undefined && w && h ? { x, y, w, h } : null };
}

/**
 * An image that crossfades in when decoded. Shows a skeleton until then (never shimmer with
 * reduced motion). `fit`: cover for justified/snips, contain for uniform tiles.
 */
export function Thumb({ src, alt, fit = "cover", className, onError }: { src: string | null; alt: string; fit?: "cover" | "contain"; className?: string; onError?: () => void }) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const reduce = useReduceMotion();
  const m = motionTokens();
  const { url, rect } = parseCrop(src ?? "");
  const style: React.CSSProperties = rect
    ? { position: "absolute", width: `${100 / rect.w}%`, height: `${100 / rect.h}%`, left: `${(-rect.x / rect.w) * 100}%`, top: `${(-rect.y / rect.h) * 100}%`, maxWidth: "none" }
    : { width: "100%", height: "100%", objectFit: fit };
  return (
    <div className={cn("relative overflow-hidden bg-skeleton", className)}>
      {!loaded && !failed && <Skeleton className="absolute inset-0" />}
      {src && !failed && (
        <motion.img
          key={url}
          src={url}
          alt={alt}
          draggable={false}
          decoding="async"
          loading="lazy"
          style={style}
          initial={{ opacity: 0 }}
          animate={{ opacity: loaded ? 1 : 0 }}
          transition={{ duration: reduce ? 0 : m.durBase, ease: m.easeOut }}
          onLoad={() => setLoaded(true)}
          onError={() => {
            setFailed(true);
            onError?.();
          }}
        />
      )}
    </div>
  );
}
