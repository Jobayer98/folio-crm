"use client";
import { Tooltip as Primitive } from "radix-ui";
import { useState, type ComponentProps, type ReactNode } from "react";
import { cn } from "../../lib/cn";

/** One provider per shell, so moving between neighbouring triggers shows the next tooltip without a new delay. */
export function TooltipProvider({ children }: { children: ReactNode }) {
  return (
    <Primitive.Provider delayDuration={300} skipDelayDuration={200}>
      {children}
    </Primitive.Provider>
  );
}

/**
 * Short label for a control whose text is not visible, such as a collapsed sidebar item. It shows on hover and on
 * keyboard focus; `disabled` keeps it closed without changing the tree, so toggling it never remounts the trigger or
 * moves focus. The trigger must keep its own accessible name: the tooltip only repeats it for sighted users.
 */
export function Tooltip({
  label,
  disabled = false,
  side = "right",
  children,
  className,
}: {
  label: ReactNode;
  disabled?: boolean;
  side?: ComponentProps<typeof Primitive.Content>["side"];
  children: ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Primitive.Root open={open && !disabled} onOpenChange={setOpen}>
      <Primitive.Trigger asChild>{children}</Primitive.Trigger>
      <Primitive.Portal>
        <Primitive.Content
          side={side}
          sideOffset={8}
          collisionPadding={8}
          className={cn(
            "motion-tooltip z-tooltip max-w-[min(16rem,calc(100vw-1rem))] rounded-item bg-brand-panel px-2 py-1 text-xs font-medium text-on-brand shadow-overlay [overflow-wrap:anywhere]",
            className,
          )}
        >
          {label}
        </Primitive.Content>
      </Primitive.Portal>
    </Primitive.Root>
  );
}
