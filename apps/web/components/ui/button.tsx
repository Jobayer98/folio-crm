import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "../../lib/cn";
import { Spinner } from "./spinner";

export const buttonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-control border font-sans text-sm font-semibold no-underline transition-colors duration-(--motion-fast) ease-standard motion-reduce:transition-none disabled:cursor-not-allowed [&_svg]:size-4 [&_svg]:shrink-0",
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

type Props = ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
    /**
     * True while the action this button started is in flight: the button is
     * disabled at once, so it cannot be sent twice, and shows a spinner with `pendingLabel`. Not for `asChild` links.
     */
    pending?: boolean;
    /** The label while pending, a verb in progress ("Saving…"). Defaults to the normal label. */
    pendingLabel?: ReactNode;
  };
export function Button({ className, variant, size, asChild = false, type, pending = false, pendingLabel, disabled, children, ...props }: Props) {
  if (asChild) {
    return (
      <Slot.Root className={cn(buttonVariants({ variant, size }), className)} {...props}>
        {children}
      </Slot.Root>
    );
  }
  return (
    <button
      className={cn(buttonVariants({ variant, size }), className)}
      type={type ?? "button"}
      disabled={pending || disabled}
      {...props}
    >
      {pending ? (
        <>
          <Spinner />
          {pendingLabel ?? children}
        </>
      ) : (
        children
      )}
    </button>
  );
}
