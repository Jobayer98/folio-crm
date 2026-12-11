"use client";
import { Check } from "lucide-react";
import { Checkbox as Primitive } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "../../lib/cn";

/** shadcn Checkbox on Radix. Give it an `id` and a `label` for its name. */
export function Checkbox({ className, ...props }: ComponentProps<typeof Primitive.Root>) {
  return (
    <Primitive.Root
      data-slot="checkbox"
      className={cn(
        "grid size-4 shrink-0 cursor-pointer place-items-center rounded-inline border border-border bg-surface p-0 text-on-brand transition-colors duration-(--motion-fast) ease-standard disabled:cursor-not-allowed disabled:opacity-60 data-[state=checked]:border-action data-[state=checked]:bg-action motion-reduce:transition-none",
        className,
      )}
      {...props}
    >
      <Primitive.Indicator className="grid place-items-center">
        <Check className="size-3" aria-hidden="true" />
      </Primitive.Indicator>
    </Primitive.Root>
  );
}
