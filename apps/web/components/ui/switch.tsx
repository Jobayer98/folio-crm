"use client";
import { Switch as Primitive } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "../../lib/cn";

/** An on/off control that applies at once. It needs an accessible name; a locked one uses `aria-disabled`, so it stays focusable. */
export function Switch({ className, ...props }: ComponentProps<typeof Primitive.Root>) {
  return (
    <Primitive.Root
      className={cn(
        "relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border-0 bg-border p-0.5 transition-colors duration-(--motion-fast) ease-standard motion-reduce:transition-none",
        "data-[state=checked]:bg-action aria-disabled:cursor-not-allowed aria-disabled:opacity-60 disabled:cursor-not-allowed disabled:opacity-60",
        className,
      )}
      {...props}
    >
      <Primitive.Thumb className="block size-4 rounded-full bg-surface shadow-sm transition-transform duration-(--motion-fast) ease-standard data-[state=checked]:translate-x-4 motion-reduce:transition-none" />
    </Primitive.Root>
  );
}
