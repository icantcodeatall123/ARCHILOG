import { imageUrls } from "@/ipc/images";
import type { CardView } from "@/ipc/types";
import { contextFrame, within } from "@/lib/snipFrame";
import { cn } from "@/lib/utils";
import { Thumb } from "./Thumb";

const pct = (v: number) => `${v * 100}%`;

/**
 * A snip in its photo: the surrounding image faded, the snip itself sharp and at full strength.
 * The surroundings come from the image's thumbnail (soft is fine under the veil); the snip is
 * its own crop laid exactly over its place. `context` is how much of the photo shows around it
 * (see `contextFrame`); 0 is the snip alone.
 *
 * `boxAspect` is the card's width / height. In rows the card has the frame's shape and is
 * filled; in square tiles the frame is fitted inside.
 */
export function SnipThumb({ card, context, alt, boxAspect, className }: { card: CardView; context: number; alt: string; boxAspect: number; className?: string }) {
  const rect = { x: card.rect?.x ?? 0, y: card.rect?.y ?? 0, w: card.rect?.w ?? 1, h: card.rect?.h ?? 1 };
  const snip = card.regionId ? imageUrls.crop(card.regionId, card.regionVersion ?? 1, 512, 0) : null;
  const frame = contextFrame(rect, context, card.width, card.height);
  const alone = frame.w <= rect.w && frame.h <= rect.h;
  const aspect = (frame.w * Math.max(1, card.width)) / (frame.h * Math.max(1, card.height));
  // The same shape as the card (within rounding): fill it. Otherwise fit inside, centered.
  const fills = Math.abs(aspect - boxAspect) / boxAspect < 0.02;
  const size: React.CSSProperties = fills ? { width: "100%", height: "100%" } : aspect > boxAspect ? { width: "100%", aspectRatio: String(aspect) } : { height: "100%", aspectRatio: String(aspect) };
  const hole = within(rect, frame);
  return (
    <div className={cn("flex items-center justify-center", className)}>
      <div className="relative overflow-hidden" style={size}>
        {alone ? (
          <Thumb src={snip} alt={alt} className="absolute inset-0" />
        ) : (
          <>
            <Thumb src={`${imageUrls.thumb(card.assetId, card.contentHash, 512)}#crop=${frame.x},${frame.y},${frame.w},${frame.h}`} alt="" className="absolute inset-0 saturate-50" />
            <div aria-hidden className="absolute inset-0 bg-ghost" />
            <div className="absolute ring-1 ring-line-strong" style={{ left: pct(hole.x), top: pct(hole.y), width: pct(hole.w), height: pct(hole.h) }}>
              <Thumb src={snip} alt={alt} skeleton={false} className="h-full w-full" />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
