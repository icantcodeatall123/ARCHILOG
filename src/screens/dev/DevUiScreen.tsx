import { useQueryClient } from "@tanstack/react-query";
import { motion } from "motion/react";
import { useState } from "react";
import { api } from "@/ipc";
import { keys } from "@/ipc/keys";
import { useSettings } from "@/ipc/queries";
import { concentric } from "@/lib/utils";
import { motionTokens, useReduceMotion } from "@/lib/motion";
import { useUiStore, type MotionPref, type ThemePref } from "@/state/ui";
import { strings } from "@/strings";
import { Button } from "@/components/ui/button";
import { Segmented, Switch } from "@/components/ui/controls";
import { PopoverContent, PopoverRoot, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton, useSkeleton } from "@/components/ui/skeleton";
import { Tooltip } from "@/components/ui/tooltip";
import { DropdownMenu } from "@/components/ui/menu";

function Section({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-line py-8">
      <h2 className="caps mb-4 text-xs font-semibold text-ink-2">
        {n}. {title}
      </h2>
      {children}
    </section>
  );
}

/** Every UI engineering detail from the brief, live, so it can be checked and tuned. */
export function DevUiScreen() {
  const ui = useUiStore();
  const settings = useSettings();
  const client = useQueryClient();
  const [pop, setPop] = useState<"top" | "bottom" | "left" | "right" | null>(null);
  const [loading, setLoading] = useState(false);
  const showSkeleton = useSkeleton(loading);
  const reduce = useReduceMotion();
  const m = motionTokens();
  const [pressed, setPressed] = useState(0);
  const setLatency = async (ms: number) => {
    if (!settings.data) return;
    await api.setSettings({ ...settings.data, devLatencyMs: ms });
    void client.invalidateQueries({ queryKey: keys.settings });
  };
  return (
    <div className="al-scroll h-full px-10 py-8">
      <h1 className="display text-3xl font-medium">{strings.dev.uiTitle}</h1>
      <div className="mt-6 flex flex-wrap items-center gap-8">
        <label className="flex items-center gap-3 text-base">
          Theme
          <Segmented<ThemePref> label="Theme" value={ui.theme} onChange={(theme) => ui.set({ theme })} options={[{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }, { value: "system", label: "System" }]} />
        </label>
        <label className="flex items-center gap-3 text-base">
          Motion
          <Segmented<MotionPref> label="Motion" value={ui.reducedMotion} onChange={(reducedMotion) => ui.set({ reducedMotion })} options={[{ value: "system", label: "System" }, { value: "reduce", label: "Reduce" }, { value: "full", label: "Full" }]} />
        </label>
        <label className="flex items-center gap-3 text-base">
          {strings.dev.latency}
          <Segmented<string> label={strings.dev.latency} value={String(settings.data?.devLatencyMs ?? 0)} onChange={(v) => void setLatency(Number(v))} options={["0", "300", "800", "2000"].map((v) => ({ value: v, label: `${v} ms` }))} />
        </label>
      </div>

      <Section n={1} title="Alpha borders">
        <div className="flex gap-4">
          <div className="h-20 w-40 border border-line bg-canvas" />
          <div className="h-20 w-40 border border-line bg-surface" />
          <div className="flex h-20 w-40 items-center justify-center border border-viewer-line bg-viewer text-xs text-viewer-ink-2">on black</div>
        </div>
      </Section>

      <Section n={2} title="Concentric radius">
        <div className="inline-block border border-line p-3" style={{ borderRadius: 14 }}>
          <div className="h-16 w-48 bg-brand-tint" style={{ borderRadius: concentric(14, 12) }} />
        </div>
        <p className="mt-2 text-sm text-ink-3">Inner radius = outer (14) − padding (12) = 2. The app itself uses radius near 0.</p>
      </Section>

      <Section n={3} title="Origin-aware popovers">
        <div className="flex gap-3">
          {(["top", "bottom", "left", "right"] as const).map((side) => (
            <PopoverRoot key={side} open={pop === side} onOpenChange={(o) => setPop(o ? side : null)}>
              <PopoverTrigger asChild>
                <Button>{side}</Button>
              </PopoverTrigger>
              <PopoverContent open={pop === side} side={side} className="w-56 p-4 text-sm">
                Scales from {side} (from {m.popoverScaleFrom}, never 0).
              </PopoverContent>
            </PopoverRoot>
          ))}
          <DropdownMenu items={[{ label: "Open", shortcut: "Enter", onSelect: () => {} }, { label: "Show in Explorer", shortcut: "E", onSelect: () => {} }, { type: "separator" }, { label: "Remove from library", danger: true, onSelect: () => {} }]}>
            <Button>Menu</Button>
          </DropdownMenu>
        </div>
      </Section>

      <Section n={4} title="Balanced headings, pretty paragraphs">
        <h3 className="display max-w-md text-2xl font-medium">A long heading about thresholds, light, and the tectonics of the overhang</h3>
        <p className="mt-3 max-w-md text-md text-ink-2">Paragraphs use text-wrap: pretty, so the last line of a paragraph is not left with a single word on it at common widths.</p>
      </Section>

      <Section n={5} title="Ease-out curve, exit faster than enter">
        <p className="text-sm text-ink-3">
          ease-out {JSON.stringify(m.easeOut)}, enter {Math.round(m.durBase * 1000)} ms, exit {Math.round(m.durExit * 1000)} ms.
        </p>
      </Section>

      <Section n={6} title="Motion only from Motion (transform and opacity)">
        <motion.button
          type="button"
          className="bg-brand px-4 py-2 text-on-brand"
          whileTap={reduce ? undefined : { scale: m.pressScale }}
          transition={{ duration: m.durPress }}
          onClick={() => setPressed((p) => p + 1)}
        >
          Press ({pressed})
        </motion.button>
      </Section>

      <Section n={7} title="Skeletons (after 150 ms, kept 300 ms, real aspect ratios)">
        <Button onClick={() => { setLoading(true); setTimeout(() => setLoading(false), 600); }}>Load for 600 ms</Button>
        <div className="mt-4 flex gap-1.5">
          {[1.5, 0.75, 1, 1.78].map((a, i) => (showSkeleton ? <Skeleton key={i} style={{ width: 120 * a, height: 120 }} /> : <div key={i} className="bg-surface-2" style={{ width: 120 * a, height: 120 }} />))}
        </div>
      </Section>

      <Section n={8} title="Shortcut hints (hold Ctrl), Ctrl+/ for the sheet">
        <div className="flex gap-3">
          <Tooltip label="Show in Explorer" shortcut="E">
            <Button>Explorer</Button>
          </Tooltip>
          <Tooltip label="Command palette" shortcut="Ctrl+K">
            <Button onClick={() => ui.set({ paletteOpen: true })}>Palette</Button>
          </Tooltip>
        </div>
      </Section>

      <Section n={9} title="Pre-rendering">
        <p className="max-w-xl text-sm text-ink-2">Route data preloads on hover and focus; the viewer prefetches 2 next and 2 previous previews; the grid prefetches one screen of thumbnails ahead; the last 4 screens stay mounted with React Activity.</p>
      </Section>

      <Section n={10} title="Shared element transitions">
        <p className="max-w-xl text-sm text-ink-2">Grid card → viewer, snip → its place in the full image, index value → result title (Motion layoutId), interruptible. Try them in the library.</p>
      </Section>

      <Section n={11} title="Safe triangle">
        <p className="max-w-xl text-sm text-ink-2">Open the index (Ctrl+2), hover a facet, and move diagonally to the values: the facets you cross do not take over.</p>
      </Section>

      <Section n={12} title="Title bar insets">
        <p className="text-sm text-ink-2">The top bar is the title bar: its empty areas drag the window, and the caption buttons fill its height at the right edge.</p>
      </Section>

      <Section n={13} title="Native scrolling, contained overscroll, stable gutter">
        <div className="al-scroll h-32 w-80 border border-line p-3 text-sm text-ink-2">
          {Array.from({ length: 30 }, (_, i) => (
            <div key={i}>Row {i + 1}</div>
          ))}
        </div>
      </Section>

      <Section n={14} title="Repeated keyboard actions are instant">
        <p className="text-sm text-ink-2">Arrow keys in the grid, next and previous in the viewer, and opening the palette do not animate.</p>
      </Section>

      <Section n={15} title="Reduced motion">
        <label className="flex items-center gap-3 text-base">
          <Switch checked={ui.reducedMotion === "reduce"} onChange={(v) => ui.set({ reducedMotion: v ? "reduce" : "system" })} label="Reduce motion" />
          Movement becomes opacity or nothing. Currently {reduce ? "reduced" : "full"}.
        </label>
      </Section>
    </div>
  );
}
