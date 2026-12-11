"use client";
import { Popover as Primitive } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "../../lib/cn";

export const Popover = Primitive.Root;
export const PopoverTrigger = Primitive.Trigger;

export function PopoverContent({ className, ...props }: ComponentProps<typeof Primitive.Content>) {
  return (
    <Primitive.Portal>
      <Primitive.Content
        sideOffset={4}
        collisionPadding={8}
        className={cn(
          "motion-popover z-popover max-w-[calc(100vw-1rem)] rounded-surface border border-border-subtle bg-surface p-3 text-sm text-ink shadow-overlay outline-none",
          className,
        )}
        {...props}
      />
    </Primitive.Portal>
  );
}
