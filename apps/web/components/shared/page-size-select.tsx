"use client";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";

/** "Rows per page" beside a list's pager. */
export function PageSizeSelect<Size extends number>({
  id,
  sizes,
  value,
  onChange,
}: {
  id: string;
  sizes: readonly Size[];
  value: Size;
  onChange: (size: Size) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <label htmlFor={id} className="text-sm text-ink-muted">
        Rows per page
      </label>
      <Select value={String(value)} onValueChange={(next) => next && onChange(Number(next) as Size)}>
        <SelectTrigger id={id} className="w-20 text-sm">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {sizes.map((size) => (
            <SelectItem key={size} value={String(size)}>
              {size}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
