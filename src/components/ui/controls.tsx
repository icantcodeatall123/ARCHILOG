import { forwardRef } from "react";
import { Checkbox as Cb, Slider as Sl, Switch as Sw } from "radix-ui";
import { cn } from "@/lib/utils";
import { IconChevron } from "@/components/icons";

export const Input = forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...props }, ref) {
  return (
    <input
      ref={ref}
      className={cn(
        "h-8 w-full rounded-md border border-line-strong bg-canvas px-3 text-base text-ink placeholder:text-ink-4 focus-visible:al-redring-inset",
        className,
      )}
      {...props}
    />
  );
});

/** Native select restyled to match Input: the OS list opens on click, keys work as usual. */
export const Select = forwardRef<HTMLSelectElement, Omit<React.SelectHTMLAttributes<HTMLSelectElement>, "size"> & { size?: "sm" | "md"; wrapperClassName?: string }>(function Select({ className, wrapperClassName, size = "md", children, ...props }, ref) {
  return (
    <span className={cn("relative inline-flex min-w-0", wrapperClassName)}>
      <select
        ref={ref}
        className={cn(
          "w-full min-w-0 cursor-default appearance-none rounded-md border border-line-strong bg-canvas pr-8 text-ink focus-visible:al-redring-inset disabled:opacity-40",
          size === "sm" ? "h-7 pl-2.5 text-sm" : "h-8 pl-3 text-base",
          className,
        )}
        {...props}
      >
        {children}
      </select>
      <span aria-hidden className="pointer-events-none absolute top-1/2 right-2.5 flex -translate-y-1/2 text-ink-3 [&_svg]:size-3">
        <IconChevron dir="down" />
      </span>
    </span>
  );
});

/** `value` is null when what it speaks for is mixed: nothing is marked until one is picked. */
export function Segmented<T extends string>({ value, options, onChange, label, size = "sm" }: { value: T | null; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string; size?: "sm" | "xs" }) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="flex items-center gap-3"
      onKeyDown={(e) => {
        const d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
        if (!d) return;
        e.preventDefault();
        e.stopPropagation();
        const i = options.findIndex((o) => o.value === value);
        const next = options[(i + d + options.length) % options.length]!;
        onChange(next.value);
        (e.currentTarget.querySelector(`[data-value="${CSS.escape(next.value)}"]`) as HTMLElement | null)?.focus();
      }}
    >
      {options.map((o, i) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            data-value={o.value}
            aria-checked={active}
            tabIndex={active || (value === null && i === 0) ? 0 : -1}
            onClick={() => onChange(o.value)}
            className={cn(
              "relative py-1 transition-colors duration-[var(--al-dur-fast)]",
              size === "xs" ? "text-2xs" : "text-xs",
              active ? "text-ink" : "text-ink-3 hover:text-ink-2",
            )}
          >
            {o.label}
            <span aria-hidden className={cn("absolute right-0 -bottom-px left-0 h-(--al-accent-line) bg-brand transition-opacity duration-[var(--al-dur-fast)]", active ? "opacity-100" : "opacity-0")} />
          </button>
        );
      })}
    </div>
  );
}

/** `onCommit` fires once when the user lets go (or after a key press), for expensive updates. */
export function Slider({
  value,
  min,
  max,
  step = 1,
  onChange,
  onCommit,
  label,
  className,
  resetTo,
  title,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  onCommit?: (v: number) => void;
  label: string;
  className?: string;
  /** A double-click goes back to this value. */
  resetTo?: number;
  title?: string;
}) {
  const reset =
    resetTo === undefined
      ? undefined
      : () => {
          onChange(resetTo);
          onCommit?.(resetTo);
        };
  return (
    <Sl.Root className={cn("relative flex h-5 w-28 touch-none items-center select-none", className)} title={title} onDoubleClick={reset} value={[value]} min={min} max={max} step={step} onValueChange={(v) => onChange(v[0] ?? value)} onValueCommit={onCommit ? (v) => onCommit(v[0] ?? value) : undefined} aria-label={label}>
      <Sl.Track className="relative h-px grow bg-line-strong">
        <Sl.Range className="absolute h-full bg-ink" />
      </Sl.Track>
      <Sl.Thumb aria-label={label} className="block size-3 rounded-full border border-ink bg-canvas focus-visible:outline-(length:--al-accent-line) focus-visible:outline-[var(--al-focus)]" />
    </Sl.Root>
  );
}

export function Checkbox({ checked, onChange, label, indeterminate }: { checked: boolean; onChange: (v: boolean) => void; label: string; indeterminate?: boolean }) {
  return (
    <Cb.Root
      checked={indeterminate ? "indeterminate" : checked}
      onCheckedChange={(v) => onChange(v === true)}
      aria-label={label}
      className="flex size-4 items-center justify-center rounded-xs border border-line-strong bg-canvas data-[state=checked]:border-brand data-[state=checked]:bg-brand data-[state=indeterminate]:border-brand data-[state=indeterminate]:bg-brand"
    >
      <Cb.Indicator className="text-on-brand">
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
          {indeterminate ? <path d="M2 5h6" /> : <path d="M2 5.2l2 2 4-4.4" />}
        </svg>
      </Cb.Indicator>
    </Cb.Root>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <Sw.Root checked={checked} onCheckedChange={onChange} aria-label={label} className="relative h-[18px] w-8 rounded-full bg-line-strong transition-colors duration-[var(--al-dur-fast)] data-[state=checked]:bg-brand">
      <Sw.Thumb className="block size-[14px] translate-x-[2px] rounded-full bg-canvas shadow-sm transition-transform duration-[var(--al-dur-fast)] ease-out data-[state=checked]:translate-x-[16px]" />
    </Sw.Root>
  );
}
