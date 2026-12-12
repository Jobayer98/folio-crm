"use client";
import { Search } from "lucide-react";
import { cn } from "../../lib/cn";
import { Input } from "../ui/input";

/** The search box of a list toolbar: its label is for screen readers, the placeholder says what is searched. */
export function SearchInput({
  id,
  label,
  placeholder,
  value,
  onValueChange,
  className,
}: {
  id: string;
  label: string;
  placeholder: string;
  value: string;
  onValueChange: (value: string) => void;
  className?: string | undefined;
}) {
  return (
    <div className={cn("relative min-w-0", className)}>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-subtle" aria-hidden="true" />
      <Input
        id={id}
        type="search"
        maxLength={100}
        placeholder={placeholder}
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
        className="text-ellipsis pl-9"
      />
    </div>
  );
}
