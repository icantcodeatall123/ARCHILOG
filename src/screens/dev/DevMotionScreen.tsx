import { animate, motion, useMotionValue } from "motion/react";
import { useState } from "react";
import { motionTokens, resetMotionTokens } from "@/lib/motion";
import { strings } from "@/strings";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/controls";

const TOKENS = [
  "--al-ease-out",
  "--al-ease-in-out",
  "--al-ease-exit",
  "--al-dur-press",
  "--al-dur-fast",
  "--al-dur-base",
  "--al-dur-slow",
  "--al-dur-exit",
  "--al-spring-default-duration",
  "--al-spring-default-bounce",
  "--al-spring-move-duration",
  "--al-spring-move-bounce",
  "--al-spring-sheet-duration",
  "--al-spring-sheet-bounce",
  "--al-spring-momentum-duration",
  "--al-spring-momentum-bounce",
  "--al-popover-scale-from",
  "--al-press-scale",
  "--al-deceleration",
  "--al-skeleton-delay",
  "--al-skeleton-min",
  "--al-hover-intent",
  "--al-hint-delay",
];

function current(name: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/** Every motion token, editable live (for this session), with a demo of each kind. */
export function DevMotionScreen() {
  const [, force] = useState(0);
  const x = useMotionValue(0);
  const m = motionTokens();
  const run = (which: "default" | "move" | "sheet" | "momentum") => {
    const spring = { default: m.springDefault, move: m.springMove, sheet: m.springSheet, momentum: m.springMomentum }[which];
    void animate(x, x.get() > 100 ? 0 : 320, spring);
  };
  return (
    <div className="al-scroll h-full px-10 py-8">
      <h1 className="display text-3xl font-medium">{strings.dev.motionTitle}</h1>
      <p className="mt-2 max-w-xl text-md text-ink-2">Values come from src/styles/tokens.css and the apple-design skill. Edits here apply for this session; copy them into tokens.css to keep them.</p>
      <div className="mt-6 flex gap-3">
        {(["default", "move", "sheet", "momentum"] as const).map((k) => (
          <Button key={k} onClick={() => run(k)}>
            Spring: {k}
          </Button>
        ))}
      </div>
      <div className="relative mt-4 h-16 w-[420px] border border-line">
        <motion.div className="absolute top-3 left-3 size-10 bg-brand" style={{ x }} />
      </div>
      <table className="mt-8 w-full max-w-3xl text-base">
        <tbody>
          {TOKENS.map((t) => (
            <tr key={t} className="border-b border-line">
              <td className="py-2 pr-6 font-mono text-sm text-ink-2">{t}</td>
              <td className="py-1">
                <Input
                  defaultValue={current(t)}
                  aria-label={t}
                  onBlur={(e) => {
                    document.documentElement.style.setProperty(t, e.target.value);
                    resetMotionTokens();
                    force((n) => n + 1);
                  }}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
