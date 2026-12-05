"use client";
import { X } from "lucide-react";
import { Dialog as Primitive } from "radix-ui";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "../../lib/cn";

export const Dialog = Primitive.Root;
export const DialogTrigger = Primitive.Trigger;
export const DialogClose = Primitive.Close;

/**
 * Centred modal for short forms and confirmations (DESIGN.md, Components). Radix traps focus, closes on Escape and
 * returns focus to the trigger (ui-ux §9). Overlay layer, one overlay shadow, 8 px radius.
 */
export function DialogContent({
  title,
  description,
  children,
  className,
  ...props
}: Omit<ComponentProps<typeof Primitive.Content>, "title"> & { title: string; description?: ReactNode }) {
  return (
    <Primitive.Portal>
      <Primitive.Overlay className="fixed inset-0 z-overlay bg-ink/40" />
      <Primitive.Content
        className={cn(
          "fixed top-1/2 left-1/2 z-overlay grid max-h-[calc(100svh-2rem)] w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 gap-5 overflow-y-auto rounded-control bg-surface p-6 text-sm text-ink shadow-overlay outline-none",
          className,
        )}
        {...(description ? {} : { "aria-describedby": undefined })}
        {...props}
      >
        <div className="grid gap-1.5 pr-8">
          <Primitive.Title className="m-0 text-base font-semibold text-ink">{title}</Primitive.Title>
          {description && (
            <Primitive.Description className="m-0 text-sm text-ink-muted [overflow-wrap:anywhere]">
              {description}
            </Primitive.Description>
          )}
        </div>
        {children}
        <Primitive.Close
          className="absolute top-3 right-3 inline-flex size-9 cursor-pointer items-center justify-center rounded-control border-0 bg-transparent text-ink-muted hover:bg-surface-muted"
          aria-label="Close"
        >
          <X className="size-4" aria-hidden="true" />
        </Primitive.Close>
      </Primitive.Content>
    </Primitive.Portal>
  );
}

/** Footer row: actions right-aligned, primary last; stacked full width on narrow screens. */
export function DialogFooter({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("flex flex-col-reverse gap-2 md:flex-row md:justify-end", className)} {...props} />;
}
