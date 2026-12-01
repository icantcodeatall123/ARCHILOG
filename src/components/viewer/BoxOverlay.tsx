import { motion, useTransform, type MotionValue } from "motion/react";
import type { RegionView } from "@/ipc/types";

/** Above this many boxes, only the hovered or selected box shows its label. */
const LABELS_ALL = 40;

/** Element group color token → CSS color. */
export function groupColor(token: string | null | undefined): string {
  return token ? `var(--al-group-${token})` : "var(--al-group-other)";
}

/** Text color on a group color (the same in light and dark themes). */
export function groupInk(token: string | null | undefined): string {
  return token ? `var(--al-on-group-${token}, var(--al-on-group))` : "var(--al-on-group)";
}

/**
 * Snip outlines inside the image transform. Strokes keep a constant screen width; labels are
 * counter-scaled so they stay legible at any zoom.
 *
 * Two states. With a snip selected it is in focus: the rest of the photo is ghosted and the
 * other snips step aside, so only the one being looked at is marked. With none selected every
 * snip is outlined, and hovering one dims the rest lightly as a preview of picking it.
 */
export function BoxOverlay({
  regions,
  width,
  height,
  scale,
  hovered,
  selected,
  onHover,
  onSelect,
  filter,
}: {
  regions: RegionView[];
  width: number;
  height: number;
  scale: MotionValue<number>;
  hovered: string | null;
  selected: string | null;
  onHover: (id: string | null) => void;
  onSelect: (id: string) => void;
  filter?: (r: RegionView) => boolean;
}) {
  const inv = useTransform(scale, (v) => 1 / Math.max(0.0001, v));
  const all = filter ? regions.filter(filter) : regions;
  const focused = all.find((r) => r.id === selected) ?? null;
  const shown = focused ? [focused] : all;
  const focus = focused ?? all.find((r) => r.id === hovered);
  const rx = (r: RegionView) => ({ x: (r.rect.x ?? 0) * width, y: (r.rect.y ?? 0) * height, w: (r.rect.w ?? 0) * width, h: (r.rect.h ?? 0) * height });
  return (
    <>
      <svg className="pointer-events-none absolute inset-0 overflow-visible" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden>
        {focus && (
          <path
            fillRule="evenodd"
            style={{ fill: focused ? "var(--al-viewer-ghost)" : "var(--al-viewer-dim)" }}
            d={`M0 0H${width}V${height}H0Z M${rx(focus).x} ${rx(focus).y}h${rx(focus).w}v${rx(focus).h}h${-rx(focus).w}Z`}
          />
        )}
        {shown.map((r) => {
          const b = rx(r);
          const active = r.id === hovered || r.id === selected;
          return (
            <rect
              key={r.id}
              x={b.x}
              y={b.y}
              width={b.w}
              height={b.h}
              fill="none"
              style={{ stroke: groupColor(r.color) }}
              strokeWidth={active ? 2.5 : 1.5}
              vectorEffect="non-scaling-stroke"
              strokeDasharray={r.needsReview ? "6 4" : undefined}
            />
          );
        })}
      </svg>
      {[...shown].sort((a, b) => (b.rect.w ?? 0) * (b.rect.h ?? 0) - (a.rect.w ?? 0) * (a.rect.h ?? 0)).map((r) => {
        // Largest first, so a small box inside a big one stays clickable.
        const b = rx(r);
        const active = r.id === hovered || r.id === selected;
        const label = shown.length <= LABELS_ALL || active ? (r.tags.find((t) => t.facetKey === "elements")?.name ?? r.label ?? r.tags[0]?.name ?? "") : "";
        const name = r.tags.find((t) => t.facetKey === "elements")?.name ?? r.label ?? r.tags[0]?.name ?? "";
        return (
          <div key={r.id} className="absolute" style={{ left: b.x, top: b.y, width: b.w, height: b.h }}>
            <div
              className="absolute inset-0 cursor-pointer"
              onPointerEnter={() => onHover(r.id)}
              onPointerLeave={() => onHover(null)}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onSelect(r.id);
              }}
              role="button"
              aria-label={name}
            />
            {label && (
              <motion.span
                className={active ? "caps pointer-events-none absolute top-0 left-0 px-1 py-px text-2xs whitespace-nowrap" : "caps pointer-events-none absolute top-0 left-0 max-w-[14em] truncate px-1 py-px text-2xs whitespace-nowrap"}
                style={{ scale: inv, transformOrigin: "0 100%", y: "-100%", backgroundColor: groupColor(r.color), color: groupInk(r.color) }}
              >
                {label}
              </motion.span>
            )}
          </div>
        );
      })}
    </>
  );
}
