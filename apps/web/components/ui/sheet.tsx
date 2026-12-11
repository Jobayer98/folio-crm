"use client";
import { X } from "lucide-react";
import { Dialog } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "../../lib/cn";

export const Sheet = Dialog.Root;
export const SheetTrigger = Dialog.Trigger;
export const SheetClose = Dialog.Close;
export const SheetTitle = Dialog.Title;

/** Left-hand drawer for mobile navigation. Focus is trapped and restored by Radix Dialog. */
export function SheetContent({ className, children, ...props }: ComponentProps<typeof Dialog.Content>) {
  return (
    <Dialog.Portal>
      <Dialog.Overlay className="motion-backdrop fixed inset-0 z-overlay bg-scrim" style={{ pointerEvents: undefined }} />
      <Dialog.Content
        aria-describedby={undefined}
        className={cn(
          "motion-drawer fixed inset-y-0 left-0 z-overlay flex w-[min(18rem,85vw)] flex-col bg-surface-subtle shadow-overlay outline-none",
          className,
        )}
        {...props}
      >
        {children}
        <Dialog.Close
          className="absolute top-3 right-3 inline-flex size-9 cursor-pointer items-center justify-center rounded-control border-0 bg-transparent text-ink-muted hover:bg-surface-muted"
          aria-label="Close navigation"
        >
          <X className="size-4" aria-hidden="true" />
        </Dialog.Close>
      </Dialog.Content>
    </Dialog.Portal>
  );
}
