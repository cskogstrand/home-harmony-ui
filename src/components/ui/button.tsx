import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import type { VariantProps } from "class-variance-authority";
import { LoaderCircle } from "lucide-react";

import { buttonVariants } from "./button-variants";
import { cn } from "@/lib/utils";

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  /** Shows a spinner over the unchanged content, so the button keeps its size, and blocks further presses. */
  loading?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, loading = false, children, ...props }, ref) => {
    if (asChild) return <Slot className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props}>{children}</Slot>;
    return <button className={cn(buttonVariants({ variant, size, className }), loading && "relative")} ref={ref} aria-busy={loading || undefined} {...props} disabled={props.disabled || loading}>
      {loading ? <>
        <span className="invisible inline-flex items-center justify-center gap-[inherit]">{children}</span>
        <LoaderCircle className="absolute motion-safe:animate-spin" aria-hidden="true" />
      </> : children}
    </button>;
  },
);
Button.displayName = "Button";

export { Button };
