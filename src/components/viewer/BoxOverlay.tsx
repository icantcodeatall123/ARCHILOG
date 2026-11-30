import { motion, useTransform, type MotionValue } from "motion/react";
import type { RegionView } from "@/ipc/types";
import { cn } from "@/lib/utils";

/** Element group color token → CSS color. */
export function groupColor(token: string | null | undefined): string {
  return token ? `var(--al-group-${token})` : "var(--al-group-other)";
}

/**
 * Box outlines inside the image transform. Strokes keep a constant screen width; labels are
 * counter-scaled so they stay legible at any zoom. Hovering a box dims the rest of the image.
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
  const shown = filter ? regions.filter(filter) : regions;
  const focus = shown.find((r) => r.id === (hovered ?? selected));
  const rx = (r: RegionView) => ({ x: (r.rect.x ?? 0) * width, y: (r.rect.y ?? 0) * height, w: (r.rect.w ?? 0) * width, h: (r.rect.h ?? 0) * height });
  return (
    <>
      <svg className="pointer-events-none absolute inset-0 overflow-visible" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden>
        {focus && (
          <path
            fillRule="evenodd"
            style={{ fill: "var(--al-viewer-dim)" }}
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
      {shown.map((r) => {
        const b = rx(r);
        const label = r.tags.find((t) => t.facetKey === "elements")?.name ?? r.label ?? r.tags[0]?.name ?? "";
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
              aria-label={label}
            />
            {label && (
              <motion.span
                className={cn("caps pointer-events-none absolute top-0 left-0 px-1 py-px text-2xs whitespace-nowrap text-ink-inverse")}
                style={{ scale: inv, transformOrigin: "0 100%", y: "-100%", backgroundColor: groupColor(r.color), color: "var(--al-ink-inverse)" }}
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
