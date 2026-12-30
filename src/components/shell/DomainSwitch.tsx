// Art, architecture, or both (D-169): the switch in the top bar that says which half of the
// library shows, on every screen.
import { motion } from "motion/react";
import { motionTokens, useReduceMotion } from "@/lib/motion";
import { setScope } from "@/lib/scope";
import { cn } from "@/lib/utils";
import { useUiStore, type LibraryDomain } from "@/state/ui";
import { strings } from "@/strings";

const s = strings.domain;
const OPTIONS: { value: LibraryDomain; label: string; title: string }[] = [
  { value: "art", label: s.art, title: s.showArt },
  { value: "architecture", label: s.architecture, title: s.showArchitecture },
  { value: "both", label: s.both, title: s.showBoth },
];

export function DomainSwitch({ className }: { className?: string }) {
  const value = useUiStore((st) => st.libraryDomain);
  const reduce = useReduceMotion();
  return (
    <div
      role="radiogroup"
      aria-label={s.label}
      className={cn("no-drag flex h-9 shrink-0 items-stretch rounded-lg bg-surface p-1", className)}
      data-tauri-drag-region="false"
      onKeyDown={(e) => {
        const d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
        if (!d) return;
        e.preventDefault();
        e.stopPropagation();
        const next = OPTIONS[(OPTIONS.findIndex((o) => o.value === value) + d + OPTIONS.length) % OPTIONS.length]!;
        setScope(next.value);
        e.currentTarget.querySelector<HTMLElement>(`[data-value="${next.value}"]`)?.focus();
      }}
    >
      {OPTIONS.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            data-value={o.value}
            aria-checked={active}
            title={o.title}
            tabIndex={active ? 0 : -1}
            onClick={() => setScope(o.value)}
            className={cn(
              "relative rounded-md px-2 text-xs font-medium transition-colors duration-[var(--al-dur-fast)] focus-visible:al-redring min-[1100px]:px-2.5",
              active ? "text-ink" : "text-ink-3 hover:text-ink",
            )}
          >
            {/* One marker for all three, so it travels to the option that was picked. */}
            {active && <motion.span aria-hidden layoutId={reduce ? undefined : "domain-switch"} transition={motionTokens().glide} className="absolute inset-0 rounded-md bg-raised shadow-raised" />}
            <span className="relative">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}
