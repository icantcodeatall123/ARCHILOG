import { ContextMenu as C, DropdownMenu as D } from "radix-ui";
import { motion } from "motion/react";
import { motionTokens, useReduceMotion } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { Kbd } from "./kbd";

export type MenuItem =
  | { type?: "item"; label: string; shortcut?: string; onSelect: () => void; disabled?: boolean; danger?: boolean }
  | { type: "separator" }
  | { type: "label"; label: string }
  | { type: "sub"; label: string; items: MenuItem[] };

const itemClass =
  "relative flex h-8 cursor-default select-none items-center justify-between gap-6 rounded-xs px-2 text-base text-ink outline-none data-[disabled]:opacity-40 data-[highlighted]:bg-hover";

function Panel({ children, origin }: { children: React.ReactNode; origin: string }) {
  const reduce = useReduceMotion();
  const m = motionTokens();
  return (
    <motion.div
      className="z-50 min-w-[220px] rounded-sm border border-line bg-raised p-1 shadow-popover"
      style={{ transformOrigin: origin }}
      initial={reduce ? { opacity: 0 } : { opacity: 0, scale: m.popoverScaleFrom }}
      animate={{ opacity: 1, scale: 1, transition: { duration: m.durFast, ease: m.easeOut } }}
    >
      {children}
    </motion.div>
  );
}

function renderItems(items: MenuItem[], kind: "context" | "dropdown") {
  const M = kind === "context" ? C : D;
  return items.map((it, i) => {
    if (it.type === "separator") return <M.Separator key={i} className="my-1 h-px bg-line" />;
    if (it.type === "label") return <M.Label key={i} className="caps px-2 py-1.5 text-2xs text-ink-3">{it.label}</M.Label>;
    if (it.type === "sub")
      return (
        <M.Sub key={i}>
          <M.SubTrigger className={itemClass}>
            <span>{it.label}</span>
            <span aria-hidden className="text-ink-3">›</span>
          </M.SubTrigger>
          <M.Portal>
            <M.SubContent sideOffset={4} asChild>
              <Panel origin={`var(--radix-${kind === "context" ? "context-menu" : "dropdown-menu"}-content-transform-origin)`}>{renderItems(it.items, kind)}</Panel>
            </M.SubContent>
          </M.Portal>
        </M.Sub>
      );
    return (
      <M.Item key={i} disabled={it.disabled} onSelect={it.onSelect} className={cn(itemClass, it.danger && "text-danger")}>
        <span>{it.label}</span>
        {it.shortcut && <Kbd keys={it.shortcut} />}
      </M.Item>
    );
  });
}

/** Right-click menu for any element. */
export function ContextMenu({ items, children, onOpenChange }: { items: MenuItem[]; children: React.ReactNode; onOpenChange?: (open: boolean) => void }) {
  return (
    <C.Root onOpenChange={onOpenChange}>
      <C.Trigger asChild>{children}</C.Trigger>
      <C.Portal>
        <C.Content asChild collisionPadding={8}>
          <Panel origin="var(--radix-context-menu-content-transform-origin)">{renderItems(items, "context")}</Panel>
        </C.Content>
      </C.Portal>
    </C.Root>
  );
}

export function DropdownMenu({ items, children, align = "end" }: { items: MenuItem[]; children: React.ReactNode; align?: "start" | "end" | "center" }) {
  return (
    <D.Root>
      <D.Trigger asChild>{children}</D.Trigger>
      <D.Portal>
        <D.Content asChild align={align} sideOffset={6} collisionPadding={8}>
          <Panel origin="var(--radix-dropdown-menu-content-transform-origin)">{renderItems(items, "dropdown")}</Panel>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
