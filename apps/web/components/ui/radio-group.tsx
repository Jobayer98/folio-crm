"use client";
import { RadioGroup as Primitive } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "../../lib/cn";

/** shadcn Radio group on Radix: one tab stop, arrow keys move and choose. */
export const RadioGroup = Primitive.Root;
/** A choice that draws itself, such as a segmented tab, in place of the circle. */
export const RadioGroupOption = Primitive.Item;

export function RadioGroupItem({ className, ...props }: ComponentProps<typeof Primitive.Item>) {
  return (
    <Primitive.Item
      data-slot="radio-group-item"
      className={cn(
        "grid size-4 shrink-0 cursor-pointer place-items-center rounded-full border border-border bg-surface p-0 disabled:cursor-not-allowed data-[state=checked]:border-action",
        className,
      )}
      {...props}
    >
      <Primitive.Indicator className="block size-2 rounded-full bg-action" />
    </Primitive.Item>
  );
}
