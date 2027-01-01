"use client";
import { Check, ChevronDown, ChevronUp, ChevronsUpDown } from "lucide-react";
import { Select as Primitive } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "../../lib/cn";
import { focusLost } from "../../lib/focus";

/** shadcn Select on Radix: arrow keys, type-ahead and screen-reader support come from the primitive. */
export const Select = Primitive.Root;
export const SelectValue = Primitive.Value;

export function SelectTrigger({ className, children, ...props }: ComponentProps<typeof Primitive.Trigger>) {
  return (
    <Primitive.Trigger
      data-slot="select-trigger"
      className={cn(
        "flex h-(--control-height) w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-control border border-border bg-surface px-3 text-left font-sans text-[length:inherit] text-ink transition-colors duration-(--motion-fast) ease-standard hover:border-ink-muted disabled:cursor-not-allowed disabled:bg-surface-muted aria-invalid:border-danger motion-reduce:transition-none [&>span]:min-w-0 [&>span]:truncate",
        className,
      )}
      {...props}
    >
      {children}
      <Primitive.Icon asChild>
        <ChevronsUpDown className="size-4 shrink-0 text-ink-subtle" aria-hidden="true" />
      </Primitive.Icon>
    </Primitive.Trigger>
  );
}

/** Focus goes back to the trigger a moment after the list closes, unless the choice has taken it elsewhere by then. */
export function SelectContent({ className, children, onCloseAutoFocus, ...props }: ComponentProps<typeof Primitive.Content>) {
  return (
    <Primitive.Portal>
      <Primitive.Content
        position="popper"
        sideOffset={4}
        collisionPadding={8}
        className={cn(
          "motion-popover z-popover max-h-[min(18rem,var(--radix-select-content-available-height))] min-w-(--radix-select-trigger-width) max-w-[calc(100vw-1rem)] overflow-hidden rounded-surface border border-border-subtle bg-surface shadow-overlay",
          className,
        )}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event);
          // A window that holds the select may have taken the focus itself meanwhile; that is no place to go on from.
          const active = document.activeElement;
          if (!focusLost() && active instanceof HTMLElement && active.tabIndex >= 0) event.preventDefault();
        }}
        {...props}
      >
        <Primitive.ScrollUpButton className="flex justify-center py-1 text-ink-subtle">
          <ChevronUp className="size-4" aria-hidden="true" />
        </Primitive.ScrollUpButton>
        <Primitive.Viewport className="p-1">{children}</Primitive.Viewport>
        <Primitive.ScrollDownButton className="flex justify-center py-1 text-ink-subtle">
          <ChevronDown className="size-4" aria-hidden="true" />
        </Primitive.ScrollDownButton>
      </Primitive.Content>
    </Primitive.Portal>
  );
}

export function SelectItem({ className, children, ...props }: ComponentProps<typeof Primitive.Item>) {
  return (
    <Primitive.Item
      className={cn(
        "relative flex min-h-9 cursor-pointer items-center rounded-item py-1.5 pr-3 pl-8 text-sm text-ink outline-none select-none [overflow-wrap:anywhere] data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 data-[highlighted]:bg-surface-muted max-md:min-h-11",
        className,
      )}
      {...props}
    >
      <span className="absolute left-2 flex size-4 items-center justify-center">
        <Primitive.ItemIndicator>
          <Check className="size-4 text-action" aria-hidden="true" />
        </Primitive.ItemIndicator>
      </span>
      <Primitive.ItemText>{children}</Primitive.ItemText>
    </Primitive.Item>
  );
}
