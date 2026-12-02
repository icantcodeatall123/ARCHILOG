import { imageUrls } from "@/ipc/images";
import { useSearch } from "@/ipc/queries";
import { useCards } from "@/components/grid/useCards";
import { IconEdit } from "@/components/icons";
import { Tooltip } from "@/components/ui/tooltip";
import { titleCase } from "@/lib/titleCase";
import { cn } from "@/lib/utils";

/**
 * The opening of a page about one thing: a work, a person, a place, a tag, a collection (D-113).
 * Its image runs the full width of the page and is cut straight across at its foot (D-117). Into
 * its bottom-left corner the page rises as a white tab, square on the page's edge and rounded at
 * its top right like the tray, and on it sit what the thing is, its name, set large, and its
 * count; the page's actions stand on the white at the right. Everything is flat and hard-edged,
 * as the rest of the app is: no fade, no shadow. The band grows to fill whatever the first screen
 * leaves, so that a page opens on this and its facts alone. The image is a backdrop, not a tile:
 * it does not answer the pointer, and the only control on it is the pencil that changes it, where
 * it can be changed.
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
    <div className={cn("group/hero relative flex flex-col", assetId ? "min-h-[360px] flex-1" : "pt-10")}>
      {assetId && (
        // The stage: the image edge to edge, cut straight across at its foot.
        <div className="relative min-h-[220px] flex-1 overflow-hidden bg-surface">
          <HeroImage assetId={assetId} />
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
        </div>
      )}
      <div className="relative flex items-end justify-between gap-8 px-6">
        {/* The white tab: the page rising into the image's corner, flush with the page's left edge. */}
        {/* The name keeps its width (up to three quarters of the row); the buttons beside it wrap first. */}
        <div className={cn("relative max-w-[75%] min-w-0 shrink-0", assetId && "-mt-[var(--al-hero-notch)] -ml-6 rounded-tr-xl bg-canvas pt-6 pr-10 pl-6")}>
          {kind && <div className="mb-2 font-display text-md font-bold text-ink">{typeof kind === "string" ? titleCase(kind) : kind}</div>}
          <div className="flex items-start gap-1">
            {titleSlot ?? (
              <h1 className="display line-clamp-2 min-w-0 pb-[0.16em] text-display leading-[1.02] font-bold [overflow-wrap:break-word]" style={{ letterSpacing: "var(--al-tracking-display)" }} title={title}>
                {title}
              </h1>
            )}
            {count}
          </div>
        </div>
        {actions && <div className="flex min-w-0 flex-wrap items-center justify-end gap-2 pb-1.5">{actions}</div>}
      </div>
    </div>
  );
}

/**
 * The image, filling the stage. It arrives once, settling from slightly large as it fades in (the
 * page's one entrance); with reduced motion it only fades.
 */
function HeroImage({ assetId }: { assetId: string }) {
  const [c] = useCards("a", [assetId]);
  if (!c || c.width === 0) return null;
  const src = imageUrls.preview(c.assetId, c.contentHash).split("#")[0]!;
  // A CSS entrance, run whenever the image is put on screen (a new banner, or a page shown again):
  // nothing waits on a load event, so the image can never be left hidden.
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      <img key={src} src={src} alt="" draggable={false} decoding="async" className="al-hero-in absolute inset-0 h-full w-full object-cover select-none" />
    </div>
  );
}

/** The first image of a search, for a page with no image of its own: the same one each visit. */
export function useFirstImage(query: string, enabled = true): string | null {
  const first = useSearch({ query, mode: "fullImages" }, enabled && query.length > 0);
  return first.data?.assetIds[0] ?? null;
}
