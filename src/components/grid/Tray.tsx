import { AnimatePresence, animate, motion, useMotionValue, usePresence, useTransform } from "motion/react";
import { useEffect, useLayoutEffect, useRef } from "react";
import { TRAY_ARROW, TRAY_PAD, type LayoutItem, type LayoutRow, type LayoutTray } from "@/lib/layout";
import type { MotionTokens } from "@/lib/motion";

type TrayRow = Extract<LayoutRow, { kind: "items" }>;

/** The box's corners follow its images': their radius plus the padding between. */
const RADIUS = `calc(var(--al-radius-md) + ${TRAY_PAD}px)`;
const ARROW_SIDE = TRAY_ARROW * Math.SQRT2;

/**
 * The open work's images, in a box outlined in the accent like the open cover's ring, with an
 * arrow pointing up at that cover (D-119).
 *
 * The box grows out of its cover and closes back into it: it starts as wide as the cover with no
 * height, and its left edge, width and height run to their places together. When another cover in
 * the same row is opened the box stays and runs to its new place and size, and the arrow slides.
 * Its edges are values animated here, started in the same moment as the rows it pushes (see
 * SlideRow), so box and rows keep one clock. The images stay where the layout puts them in the
 * page; the box only uncovers them.
 */
export function Tray({
  tray,
  top,
  width,
  label,
  rows,
  renderItem,
  fresh,
  motionTokens: m,
  reduce,
}: {
  tray: LayoutTray;
  /** Where the tray starts, measured from its row of covers. */
  top: number;
  /** The width of the list the images are laid out in. */
  width: number;
  label: string;
  /** The tray's rows that are in view. */
  rows: TrayRow[];
  renderItem: (it: LayoutItem) => React.ReactNode;
  /** The work was opened just now: its images come out of the cover. */
  fresh: boolean;
  motionTokens: MotionTokens;
  reduce: boolean;
}) {
  const [present, done] = usePresence();
  const h = useMotionValue(reduce ? tray.h : 0);
  const x = useMotionValue(reduce ? tray.x : tray.cover.x);
  const w = useMotionValue(reduce ? tray.w : tray.cover.w);
  const pointer = useMotionValue(tray.pointer);
  const unshift = useTransform(x, (v) => -v);
  const arrowX = useTransform(pointer, (v) => v - TRAY_ARROW);

  // Only a change of where the box is going starts it again: a re-render part-way must not.
  const onGone = useRef(done);
  useLayoutEffect(() => {
    onGone.current = done;
  });
  const to = present ? tray : { h: 0, x: tray.cover.x, w: tray.cover.w, pointer: tray.pointer };
  useLayoutEffect(() => {
    if (reduce) {
      h.set(to.h);
      x.set(to.x);
      w.set(to.w);
      pointer.set(to.pointer);
      if (!present) onGone.current?.();
      return;
    }
    animate(h, to.h, { ...m.glideMove, onComplete: present ? undefined : () => onGone.current?.() });
    animate(x, to.x, m.glideMove);
    animate(w, to.w, m.glideMove);
    animate(pointer, to.pointer, m.glideMove);
  }, [to.h, to.x, to.w, to.pointer, present, reduce, m, h, x, w, pointer]);
  useEffect(() => () => [h, x, w, pointer].forEach((v) => v.stop()), [h, x, w, pointer]);

  return (
    <motion.div role="region" aria-label={label} className="pointer-events-none absolute inset-x-0 overflow-hidden" style={{ top, height: h }}>
      <motion.div className="absolute bottom-0 overflow-hidden bg-canvas" style={{ top: TRAY_ARROW, left: x, width: w, borderRadius: RADIUS }}>
        <motion.div className="absolute top-0 left-0" style={{ x: unshift, y: -TRAY_ARROW, width }}>
          <AnimatePresence>
            {rows.map((row) => {
              const wait = reduce ? 0 : m.durFast * 0.3 + Math.min(row.tray ?? 0, 5) * m.durFast * 0.2;
              return (
                <motion.div
                  key={row.key}
                  role="row"
                  className="absolute inset-x-0"
                  style={{ top: row.top - tray.y, height: row.height, transformOrigin: `${tray.pointer}px 0px` }}
                  initial={!fresh ? false : reduce ? { opacity: 0 } : { opacity: 0, scale: 0.88, y: -Math.min(48, (row.top - tray.y) * 0.12) }}
                  animate={present ? { opacity: 1, scale: 1, y: 0 } : { opacity: 0, scale: reduce ? 1 : 0.94 }}
                  exit={{ opacity: 0, transition: { duration: m.durExit } }}
                  transition={!present ? { duration: m.durFast, ease: m.easeExit } : reduce ? { duration: m.durBase } : { ...m.glideMove, delay: wait, opacity: { duration: m.durBase, ease: m.easeOut, delay: wait } }}
                >
                  {row.items.map(renderItem)}
                </motion.div>
              );
            })}
          </AnimatePresence>
        </motion.div>
        <div aria-hidden className="al-redline pointer-events-none absolute inset-0" style={{ borderRadius: RADIUS }} />
      </motion.div>
      {/* A square on its corner, centred on the box's top edge. Only its upper half shows, plus
          the strip of the box's own line under it: the edge opens into the arrow and nothing
          covers the images. */}
      <motion.span aria-hidden className="absolute top-0 left-0 block overflow-hidden" style={{ x: arrowX, width: TRAY_ARROW * 2, height: `calc(${TRAY_ARROW}px + var(--al-accent-line))` }}>
        <span className="absolute block rotate-45 rounded-tl-xs border-t-(length:--al-accent-line) border-l-(length:--al-accent-line) border-brand bg-canvas" style={{ width: ARROW_SIDE, height: ARROW_SIDE, left: TRAY_ARROW - ARROW_SIDE / 2, top: TRAY_ARROW - ARROW_SIDE / 2 }} />
      </motion.span>
    </motion.div>
  );
}
