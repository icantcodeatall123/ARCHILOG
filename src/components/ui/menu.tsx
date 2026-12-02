import { forwardRef } from "react";
import { ContextMenu as C, DropdownMenu as D } from "radix-ui";
import { motion, type HTMLMotionProps } from "motion/react";
import { motionTokens, useReduceMotion } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { Kbd } from "./kbd";

export type MenuItem =
  | { type?: "item"; label: string; shortcut?: string; onSelect: () => void; disabled?: boolean; danger?: boolean }
  | { type: "separator" }
  | { type: "label"; label: string }
  | { type: "sub"; label: string; items: MenuItem[] };

const itemClass =
  "relative flex h-9 cursor-default select-none items-center justify-between gap-8 rounded-sm px-3 text-base text-ink outline-none data-[disabled]:opacity-40 data-[highlighted]:bg-hover";

/** The menu surface. Radix passes its props (role, ids, keyboard handlers, ref) through asChild,
 *  so they are forwarded to the element. */
const Panel = forwardRef<HTMLDivElement, React.ComponentPropsWithoutRef<"div"> & { origin: string }>(function Panel({ children, origin, className, style, ...props }, ref) {
  const reduce = useReduceMotion();
  const m = motionTokens();
  return (
    <motion.div
      ref={ref}
      {...(props as HTMLMotionProps<"div">)}
      className={cn("z-50 min-w-[240px] rounded-lg border border-line bg-raised p-inset-list shadow-popover outline-none", className)}
      style={{ ...style, transformOrigin: origin }}
      initial={reduce ? { opacity: 0 } : { opacity: 0, scale: m.popoverScaleFrom }}
      animate={{ opacity: 1, scale: 1, transition: { duration: m.durFast, ease: m.easeOut } }}
    >
      {children}
    </motion.div>
  );
});

function renderItems(items: MenuItem[], kind: "context" | "dropdown") {
  const M = kind === "context" ? C : D;
  return items.map((it, i) => {
    if (it.type === "separator") return <M.Separator key={i} className="-mx-inset-list my-1.5 h-px bg-line" />;
    if (it.type === "label") return <M.Label key={i} className="px-3 pt-2 pb-1.5 text-2xs text-ink-3">{it.label}</M.Label>;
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

/** Rendered only while the menu is open, so items given as a function cost nothing until then. */
function ContextItems({ items }: { items: MenuItem[] | (() => MenuItem[]) }) {
  return <>{renderItems(typeof items === "function" ? items() : items, "context")}</>;
}

export function ContextMenu({ items, children, onOpenChange }: { items: MenuItem[] | (() => MenuItem[]); children: React.ReactNode; onOpenChange?: (open: boolean) => void }) {
  return (
    <C.Root onOpenChange={onOpenChange}>
      {/* A layout-neutral wrapper receives the trigger's handlers, so any child works (cards
          don't forward props); right-clicks bubble up to it. */}
      <C.Trigger asChild>
        <div className="contents">{children}</div>
      </C.Trigger>
      <C.Portal>
        <C.Content asChild collisionPadding={8}>
          <Panel origin="var(--radix-context-menu-content-transform-origin)">
            <ContextItems items={items} />
          </Panel>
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
