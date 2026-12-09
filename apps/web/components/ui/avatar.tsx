import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/cn";

const avatarVariants = cva(
  "inline-flex shrink-0 items-center justify-center rounded-full border border-border-subtle bg-surface-muted font-sans font-semibold text-ink select-none",
  {
    variants: { size: { sm: "size-9 text-sm", md: "size-10 text-base" } },
    defaultVariants: { size: "sm" },
  },
);

/** A person's initial in a circle. Decorative: the name it stands for is always given in text or an accessible name. */
export function Avatar({ name, size, className }: { name: string; className?: string } & VariantProps<typeof avatarVariants>) {
  const initial = Array.from(name.trim())[0]?.toUpperCase() ?? "?";
  return (
    <span aria-hidden="true" className={cn(avatarVariants({ size }), className)}>
      {initial}
    </span>
  );
}
