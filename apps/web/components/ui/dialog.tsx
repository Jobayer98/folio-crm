"use client";
import { X } from "lucide-react";
import { Dialog as Primitive } from "radix-ui";
import { useRef, useState, type ComponentProps, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { Button } from "./button";

export const Dialog = Primitive.Root;
export const DialogTrigger = Primitive.Trigger;
export const DialogClose = Primitive.Close;

/**
 * Centred modal for short forms and confirmations. Radix traps focus and closes on Escape. On close, focus returns to
 * the element that had it when the dialog opened, also for dialogs opened from state without a `DialogTrigger`
 * (Radix alone would drop focus to the page), unless a caller's `onCloseAutoFocus` already placed it.
 *
 * The first control inside gets focus. Never use `autoFocus` inside: React then moves focus before Radix looks, which
 * skips `onOpenAutoFocus`, so the opener is not known and focus can be lost. Use `onOpenAutoFocus` for another control.
 *
 * With `unsaved`, closing by Escape, a click outside or the close button asks before the input is thrown away; those
 * are easy to hit by accident. A Cancel button is a deliberate choice and closes at once.
 */
export function DialogContent({
  title,
  description,
  children,
  className,
  onOpenAutoFocus,
  onCloseAutoFocus,
  onEscapeKeyDown,
  onPointerDownOutside,
  unsaved = false,
  ...props
}: Omit<ComponentProps<typeof Primitive.Content>, "title"> & { title: string; description?: ReactNode; unsaved?: boolean }) {
  const opener = useRef<HTMLElement | null>(null);
  const closeButton = useRef<HTMLButtonElement | null>(null);
  const discarding = useRef(false);
  const [asking, setAsking] = useState(false);
  const guard = (event: { preventDefault: () => void }) => {
    if (!unsaved || discarding.current) return;
    event.preventDefault();
    setAsking(true);
  };
  return (
    <Primitive.Portal>
      <Primitive.Overlay className="motion-backdrop fixed inset-0 z-overlay bg-scrim" style={{ pointerEvents: undefined }} />
      <Primitive.Content
        className={cn(
          "motion-dialog fixed top-1/2 left-1/2 z-overlay grid max-h-[calc(100svh-2rem)] w-[min(32rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 gap-5 overflow-y-auto overscroll-contain rounded-surface bg-surface p-6 text-sm text-ink shadow-overlay outline-none",
          className,
        )}
        {...(description ? {} : { "aria-describedby": undefined })}
        onOpenAutoFocus={(event) => {
          opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          discarding.current = false;
          setAsking(false);
          onOpenAutoFocus?.(event);
        }}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event);
          if (event.defaultPrevented || !opener.current?.isConnected) return;
          event.preventDefault();
          opener.current.focus();
        }}
        onEscapeKeyDown={(event) => {
          onEscapeKeyDown?.(event);
          guard(event);
        }}
        onPointerDownOutside={(event) => {
          onPointerDownOutside?.(event);
          guard(event);
        }}
        {...props}
      >
        <div className="grid gap-1.5 pr-8">
          <Primitive.Title className="m-0 text-lg font-semibold tracking-tight text-ink [overflow-wrap:anywhere]">{title}</Primitive.Title>
          {description && (
            <Primitive.Description className="m-0 text-sm text-ink-muted [overflow-wrap:anywhere]">
              {description}
            </Primitive.Description>
          )}
        </div>
        {children}
        <Primitive.Close
          ref={closeButton}
          onClick={guard}
          className="absolute top-3 right-3 inline-flex size-9 cursor-pointer items-center justify-center rounded-control border-0 bg-transparent text-ink-muted hover:bg-surface-muted"
          aria-label="Close"
        >
          <X className="size-4" aria-hidden="true" />
        </Primitive.Close>
        {unsaved && (
          <Primitive.Root open={asking} onOpenChange={setAsking}>
            <DialogContent title="Discard your changes?" description="What you entered has not been saved." role="alertdialog">
              <DialogFooter>
                <Primitive.Close asChild>
                  <Button>Keep editing</Button>
                </Primitive.Close>
                <Button
                  variant="danger"
                  onClick={() => {
                    discarding.current = true;
                    setAsking(false);
                    closeButton.current?.click();
                  }}
                >
                  Discard changes
                </Button>
              </DialogFooter>
            </DialogContent>
          </Primitive.Root>
        )}
      </Primitive.Content>
    </Primitive.Portal>
  );
}

/**
 * Footer bar, always the dialog's last element: full width under a divider, actions right-aligned with the primary
 * last, stacked full width on narrow screens. It sticks to the bottom of a long, scrolling form, so its actions stay
 * in reach.
 */
export function DialogFooter({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "sticky -bottom-6 z-[1] -mx-6 -mb-6 flex flex-col-reverse gap-2 border-t border-border-subtle bg-surface px-6 py-4 md:flex-row md:justify-end",
        className,
      )}
      {...props}
    />
  );
}
