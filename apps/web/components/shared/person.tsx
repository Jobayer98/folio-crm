import { Avatar } from "../ui/avatar";
import { Badge } from "../ui/badge";

/** A member's name with their initials, as owners and assignees appear in lists and on records. */
export function Person({ name }: { name: string }) {
  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-2 align-middle">
      {/* Callers add "(you)" for the reader; it is not part of the name. */}
      <Avatar name={name.replace(/ \(you\)$/, "")} size="xs" />
      <span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
    </span>
  );
}

/** A record's owner, or an "Unassigned" badge when it has none. */
export function OwnerName({ name }: { name: string | null | undefined }) {
  return name ? <Person name={name} /> : <Badge>Unassigned</Badge>;
}
