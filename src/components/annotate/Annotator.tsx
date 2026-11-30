// Annotate mode (Phase 5): draw, select, move, and resize boxes. Placeholder until then.
import type { MotionValue } from "motion/react";
import type { ViewerItem } from "@/ipc/types";

export function Annotator(_props: { item: ViewerItem; scale: MotionValue<number>; selected: string | null; onSelect: (id: string | null) => void }) {
  return null;
}
