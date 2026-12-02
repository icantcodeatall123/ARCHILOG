import { motion } from "motion/react";
import { useLayoutEffect, useRef, useState } from "react";
import { imageUrls } from "@/ipc/images";
import { useSearch } from "@/ipc/queries";
import { useCards } from "@/components/grid/useCards";
import { IconEdit } from "@/components/icons";
import { Tooltip } from "@/components/ui/tooltip";
import { motionTokens, useReduceMotion } from "@/lib/motion";
import { titleCase } from "@/lib/titleCase";
import { cn } from "@/lib/utils";

/**
 * The opening of a page about one thing: a work, a person, a place, a tag, a collection (D-113).
 * Its image runs the full width of the page and dissolves downward into it; over the faded foot
 * of the image sit what the thing is, its name, set large, and its count, with the page's actions
 * at the right. It grows to fill whatever the first screen leaves, so that a page opens on this
 * and its facts alone. The image is a backdrop, not a tile: it does not answer the pointer, and
 * the only control on it is the pencil that changes it, where it can be changed.
 */
export function HeroBand({
  assetId,
  kind,
  title,
  count,
  actions,
  onChangeImage,
  changeLabel,
  titleSlot,
}: {
  /** The image behind; none leaves the band plain. */
  assetId: string | null;
  /** What the thing is ("Building", "Architect", "City"), over its name. */
  kind?: React.ReactNode;
  title: string;
  /** The count beside the name (a raised Count). */
  count?: React.ReactNode;
  /** The page's own buttons, at the right of the name. */
  actions?: React.ReactNode;
  /** Change the image (a pencil at the top right, shown under the pointer). */
  onChangeImage?: () => void;
  changeLabel?: string;
  /** In place of the plain heading, for a title that moves in from elsewhere. */
  titleSlot?: React.ReactNode;
}) {
  return (
    // With no image the band is only the name, set where it would be, with no empty stage above it.
    <div className={cn("group/hero relative flex flex-col justify-end", assetId ? "min-h-[320px] flex-1" : "pt-10")}>
      {assetId && <HeroImage assetId={assetId} />}
      {onChangeImage && changeLabel && (
        <div className="absolute top-4 right-6">
          <Tooltip label={changeLabel}>
            <button
              type="button"
              aria-label={changeLabel}
              onClick={onChangeImage}
              className="flex size-8 items-center justify-center rounded-md bg-on-image text-viewer-ink opacity-0 transition-opacity duration-[var(--al-dur-fast)] group-hover/hero:opacity-100 hover:bg-on-image-strong focus-visible:opacity-100"
            >
              <IconEdit />
            </button>
          </Tooltip>
        </div>
      )}
      <div className={cn("relative flex items-end justify-between gap-8 px-6", assetId && "pt-32")}>
        <div className="min-w-0">
          {kind && <div className="mb-2 font-display text-md font-bold text-ink">{typeof kind === "string" ? titleCase(kind) : kind}</div>}
          <div className="flex items-start gap-1">
            {titleSlot ?? (
              <h1 className="display line-clamp-2 min-w-0 pb-[0.16em] text-display leading-[1.02] font-bold [overflow-wrap:anywhere]" style={{ letterSpacing: "var(--al-tracking-display)" }} title={title}>
                {title}
              </h1>
            )}
            {count}
          </div>
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2 pb-1.5">{actions}</div>}
      </div>
    </div>
  );
}

/**
 * The image, full width, masked so it fades from solid at the top to the page at the foot. It
 * arrives once, settling from slightly large as it fades in (the page's one entrance); with
 * reduced motion it only fades.
 */
function HeroImage({ assetId }: { assetId: string }) {
  const [c] = useCards("a", [assetId]);
  const reduce = useReduceMotion();
  const m = motionTokens();
  const [loaded, setLoaded] = useState<string | null>(null);
  const ref = useRef<HTMLImageElement>(null);
  const src = c && c.width > 0 ? imageUrls.preview(c.assetId, c.contentHash).split("#")[0]! : null;
  // An image the browser already has can finish before its load event is listened for.
  useLayoutEffect(() => {
    const el = ref.current;
    if (src && el?.complete && el.naturalWidth > 0) setLoaded(src);
  }, [src]);
  if (!src) return null;
  const shown = loaded === src;
  return (
    <div aria-hidden className="al-hero-fade pointer-events-none absolute inset-0 overflow-hidden">
      <motion.img
        key={src}
        ref={ref}
        src={src}
        alt=""
        draggable={false}
        decoding="async"
        className="absolute inset-0 h-full w-full object-cover select-none"
        initial={{ opacity: 0, scale: reduce ? 1 : 1.04 }}
        animate={shown ? { opacity: 1, scale: 1 } : { opacity: 0, scale: reduce ? 1 : 1.04 }}
        transition={{ duration: reduce ? m.durBase : 1.1, ease: m.easeOut }}
        onLoad={() => setLoaded(src)}
      />
    </div>
  );
}

/** The first image of a search, for a page with no image of its own: the same one each visit. */
export function useFirstImage(query: string, enabled = true): string | null {
  const first = useSearch({ query, mode: "fullImages" }, enabled && query.length > 0);
  return first.data?.assetIds[0] ?? null;
}
