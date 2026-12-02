import { forwardRef } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const button = cva(
  "inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-md font-medium outline-none transition-[background-color,color,scale] duration-[var(--al-dur-press)] ease-out active:scale-[var(--al-press-scale)] disabled:pointer-events-none disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--al-focus)]",
  {
    variants: {
      variant: {
        primary: "bg-brand text-on-brand hover:bg-brand-hover active:bg-brand-press",
        secondary: "border border-line-strong bg-canvas text-ink hover:bg-hover active:bg-press",
        ghost: "text-ink-2 hover:bg-hover hover:text-ink active:bg-press",
        plain: "text-ink-2 hover:text-ink",
        danger: "bg-danger text-on-brand hover:opacity-90",
        /** A destructive action that is not the main one: red text, the ghost button's hover. */
        dangerQuiet: "text-danger hover:bg-hover active:bg-press",
        viewer: "text-viewer-ink-2 hover:bg-viewer-hover hover:text-viewer-ink",
        viewerBar: "border border-viewer-line bg-viewer-hover text-viewer-ink hover:bg-viewer-press aria-pressed:border-viewer-ink aria-pressed:bg-viewer-ink aria-pressed:text-viewer",
      },
      size: {
        sm: "h-7 rounded-sm px-3 text-sm",
        md: "h-8 px-3.5 text-base",
        lg: "h-10 px-5 text-md",
        icon: "size-8",
        iconSm: "size-7",
      },
    },
    defaultVariants: { variant: "secondary", size: "md" },
  },
);

export type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof button>;

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({ className, variant, size, type = "button", ...props }, ref) {
  return <button ref={ref} type={type} className={cn(button({ variant, size }), className)} {...props} />;
});
