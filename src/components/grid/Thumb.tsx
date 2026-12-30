import { useState } from "react";
import { useReduceMotion } from "@/lib/motion";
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
 * An image that crossfades in when decoded, over a skeleton until then. `fit`: cover for
 * justified/snips, contain for uniform tiles. On dark stages (present mode) pass
 * `skeleton={false}` and `fade={false}` when a parent already fades.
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
  const pct = (v: number) => `${v * 100}%`;
  const style = {
    width: "100%",
    height: "100%",
    objectFit: fit,
    // The part of the image that `fit` then works with, as if the file held nothing else.
    ...(rect && { objectViewBox: `inset(${pct(rect.y)} ${pct(1 - rect.x - rect.w)} ${pct(1 - rect.y - rect.h)} ${pct(rect.x)})` }),
  } as React.CSSProperties;
  return (
    <div className={cn("relative overflow-hidden", skeleton && "bg-skeleton", className)}>
      {skeleton && !loaded && !failed && <Skeleton className="absolute inset-0" />}
      {src && !failed && (
        // The fade is a CSS transition on the opacity set here, not a Motion animation: a cached
        // picture can finish loading while Motion is still setting up, and the animation to 1
        // was then lost, leaving a loaded image invisible (D-146). The style is the end state,
        // so the picture always shows.
        <img
          key={url}
          src={url}
          alt={alt}
          draggable={false}
          decoding="async"
          loading="lazy"
          style={{ ...style, opacity: loaded || !fade ? 1 : 0, transition: fade && !reduce ? "opacity var(--al-dur-base) var(--al-ease-out)" : undefined }}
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
