import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "../../lib/cn";

export const buttonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-control border font-sans text-sm font-semibold no-underline transition-colors duration-150 ease-out motion-reduce:transition-none disabled:cursor-not-allowed [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary:
          "border-transparent bg-action text-on-brand hover:bg-action-hover hover:text-on-brand active:bg-action-active disabled:bg-action disabled:opacity-45",
        secondary:
          "border-border-subtle bg-surface text-ink hover:bg-surface-subtle hover:text-ink active:bg-surface-muted disabled:text-ink-subtle",
        danger:
          "border-transparent bg-danger text-on-brand hover:bg-danger/90 hover:text-on-brand active:bg-danger disabled:opacity-45",
        ghost:
          "border-transparent bg-transparent text-ink-muted hover:bg-surface-muted hover:text-ink active:bg-border-subtle disabled:text-ink-subtle",
      },
      size: {
        md: "h-10 px-4",
        sm: "h-8 px-3",
        icon: "size-10 p-0",
      },
    },
    defaultVariants: { variant: "secondary", size: "md" },
  },
);

type Props = ComponentProps<"button"> & VariantProps<typeof buttonVariants> & { asChild?: boolean };
export function Button({ className, variant, size, asChild = false, type, ...props }: Props) {
  const Component = asChild ? Slot.Root : "button";
  return (
    <Component
      className={cn(buttonVariants({ variant, size }), className)}
      {...(asChild ? {} : { type: type ?? "button" })}
      {...props}
    />
  );
}
