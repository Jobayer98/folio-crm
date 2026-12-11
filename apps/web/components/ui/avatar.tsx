import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/cn";

const avatarVariants = cva(
  "inline-flex shrink-0 items-center justify-center rounded-full bg-surface-muted font-sans font-semibold text-ink-muted select-none",
  {
    variants: {
      size: {
        xs: "size-6 text-[0.625rem]",
        sm: "size-8 text-xs",
        md: "size-10 text-sm",
        lg: "size-11 text-sm",
      },
    },
    defaultVariants: { size: "sm" },
  },
);

/**
 * Up to two initials: the first letters of the first and last words that contain a letter ("Amara Okafor" → "AO",
 * "Cher" → "C", "Tomás Lindqvist (you)" → "TL"). `words` = 2 takes the first two words instead, as workspace marks do
 * ("Lantern Bay Supply" → "LB").
 */
export function initials(name: string, words: "ends" | "first-two" = "ends"): string {
  const parts = name.trim().split(/\s+/u).filter((word) => /\p{L}/u.test(word));
  const letter = (word: string | undefined) => Array.from(word ?? "").find((char) => /\p{L}/u.test(char)) ?? "";
  const second = parts.length > 1 ? (words === "first-two" ? parts[1] : parts[parts.length - 1]) : undefined;
  const result = `${letter(parts[0])}${letter(second)}`.toLocaleUpperCase();
  return result || "?";
}

/** A person's initials in a circle. Decorative: the name it stands for is always given in text or an accessible name. */
export function Avatar({ name, size, className }: { name: string; className?: string } & VariantProps<typeof avatarVariants>) {
  return (
    <span aria-hidden="true" className={cn(avatarVariants({ size }), className)}>
      {initials(name)}
    </span>
  );
}
