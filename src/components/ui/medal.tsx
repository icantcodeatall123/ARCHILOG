import { IconMedal } from "@/components/icons";
import { strings } from "@/strings";

/**
 * Prominent architecture (D-151): the medal on a work's title image, first in the row of chips at
 * the image's top right, the same on a cover, a card and the timeline.
 */
export function Medal() {
  return (
    <span title={strings.grid.prominent} aria-hidden className="flex size-7 items-center justify-center rounded-sm bg-on-image text-[var(--al-accent)]">
      <IconMedal />
    </span>
  );
}
