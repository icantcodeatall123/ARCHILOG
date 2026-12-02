import { useNavigate } from "@tanstack/react-router";
import { titleCase } from "@/lib/titleCase";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/state/ui";
import { IconClose, IconPlus } from "@/components/icons";

/** Leave the panel for another page: whatever holds the panel (the viewer, bulk edit) closes first. */
export function usePanelGo() {
  const navigate = useNavigate();
  const set = useUiStore((s) => s.set);
  return {
    browse: (q: string, title: string) => {
      set({ viewer: null, bulkEdit: null });
      void navigate({ to: "/browse", search: { q, title } });
    },
    work: (id: string) => {
      set({ viewer: null, bulkEdit: null });
      void navigate({ to: "/building/$id", params: { id } });
    },
    person: (id: string) => {
      set({ viewer: null, bulkEdit: null });
      void navigate({ to: "/person/$id", params: { id } });
    },
    collection: (id: string) => {
      set({ viewer: null, bulkEdit: null });
      void navigate({ to: "/collection/$id", params: { id } });
    },
  };
}

/** One part of the panel: a small heading, then what the images carry and the way to change it. */
export function Section({ title, hint, children, className }: { title: string; hint?: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("border-t border-line px-5 py-4", className)}>
      <h3 className="font-display text-md font-bold text-ink">{titleCase(title)}</h3>
      {hint && <p className="mt-1 text-xs text-ink-3">{hint}</p>}
      <div className="mt-2.5">{children}</div>
    </section>
  );
}

/** The quiet "add" row that opens a picker in place. */
export function AddButton({ children, onClick, autoFocus }: { children: React.ReactNode; onClick: () => void; autoFocus?: boolean }) {
  return (
    <button
      type="button"
      autoFocus={autoFocus}
      onClick={onClick}
      className="-ml-1.5 inline-flex h-7 items-center gap-1.5 rounded-sm px-1.5 text-sm text-ink-2 transition-colors duration-[var(--al-dur-fast)] hover:bg-hover hover:text-ink [&_svg]:size-3.5"
    >
      <IconPlus />
      {children}
    </button>
  );
}

/** A picker opened in place, under what it adds to. */
export function Inline({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("mt-2 overflow-hidden rounded-lg border border-line bg-raised", className)}>{children}</div>;
}

/**
 * Something the images carry, with a way to take it off. `partial`: only some of a selection
 * carries it (dashed); its label then puts it on all of them.
 */
export function Chip({
  label,
  note,
  title,
  partial,
  onClick,
  removeLabel,
  onRemove,
}: {
  label: string;
  /** Small text after the label (a role, a share of the selection). */
  note?: string;
  title?: string;
  partial?: boolean;
  onClick?: () => void;
  removeLabel?: string;
  onRemove?: () => void;
}) {
  const text = (
    <>
      <span className="[overflow-wrap:anywhere]">{label}</span>
      {note && <span className="shrink-0 text-2xs text-ink-3">{note}</span>}
    </>
  );
  return (
    <span className={cn("inline-flex min-h-6 max-w-full items-stretch rounded-sm text-sm", partial ? "border border-dashed border-line-strong text-ink-2" : "bg-press text-ink")}>
      {onClick ? (
        <button type="button" title={title} onClick={onClick} className={cn("flex min-w-0 items-center gap-1.5 rounded-l-sm py-0.5 pl-2.5 text-left hover:text-brand", onRemove ? "pr-1" : "rounded-r-sm pr-2.5")}>
          {text}
        </button>
      ) : (
        <span title={title} className={cn("flex min-w-0 items-center gap-1.5 py-0.5 pl-2.5", onRemove ? "pr-1" : "pr-2.5")}>
          {text}
        </span>
      )}
      {onRemove && (
        <button type="button" aria-label={removeLabel} title={removeLabel} onClick={onRemove} className="flex w-6 shrink-0 items-center justify-center rounded-r-sm text-ink-3 hover:bg-hover hover:text-ink [&_svg]:size-3">
          <IconClose />
        </button>
      )}
    </span>
  );
}
