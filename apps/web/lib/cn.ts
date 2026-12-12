import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// `text-meta` is Folio's own size. Unknown `text-*` classes are taken for colours, so without this a size would remove
// the text colour set before it (a small primary button lost its white label).
const merge = extendTailwindMerge({ extend: { theme: { text: ["meta"] } } });

/** Joins class names and resolves conflicting Tailwind utilities (shadcn/ui convention). */
export function cn(...inputs: ClassValue[]) {
  return merge(clsx(inputs));
}
