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

/** URLs already decoded in this session: a card remounted by the virtualizer shows them at once. */
const decoded = new Set<string>();

/**
 * An image that crossfades in when decoded. Shows a skeleton until then (never shimmer with
 * reduced motion). `fit`: cover for justified/snips, contain for uniform tiles. On dark stages
 * (present mode) pass `skeleton={false}` and `fade={false}` when a parent already fades.
 */
export function Thumb({ src, alt, fit = "cover", className, onError, skeleton = true, fade = true }: { src: string | null; alt: string; fit?: "cover" | "contain"; className?: string; onError?: () => void; skeleton?: boolean; fade?: boolean }) {
  const { url, rect } = parseCrop(src ?? "");
  // No probe request here: it would start every fetch at once and defeat lazy loading.
  const [cached] = useState(() => decoded.has(url));
  // Loaded state belongs to a URL: a new URL shows its skeleton until it decodes.
  const [loadedUrl, setLoadedUrl] = useState<string | null>(cached ? url : null);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const loaded = loadedUrl === url;
  const failed = failedUrl === url;
  const reduce = useReduceMotion();
  const m = motionTokens();
  const style: React.CSSProperties = rect
    ? { position: "absolute", width: `${100 / rect.w}%`, height: `${100 / rect.h}%`, left: `${(-rect.x / rect.w) * 100}%`, top: `${(-rect.y / rect.h) * 100}%`, maxWidth: "none" }
    : { width: "100%", height: "100%", objectFit: fit };
  return (
    <div className={cn("relative overflow-hidden", skeleton && "bg-skeleton", className)}>
      {skeleton && !loaded && !failed && <Skeleton className="absolute inset-0" />}
      {src && !failed && (
        <motion.img
          key={url}
          src={url}
          alt={alt}
          draggable={false}
          decoding="async"
          loading="lazy"
          style={style}
          initial={(cached && loaded) || !fade ? false : { opacity: 0 }}
          animate={{ opacity: loaded || !fade ? 1 : 0 }}
          transition={{ duration: reduce ? 0 : m.durBase, ease: m.easeOut }}
          onLoad={() => {
            decoded.add(url);
            setLoadedUrl(url);
          }}
          onError={() => {
            setFailedUrl(url);
            onError?.();
          }}
        />
      )}
    </div>
  );
}
