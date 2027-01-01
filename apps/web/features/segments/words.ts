import { leavesOf, type FieldDescriptor, type FilterGroup } from "@folio/contracts/analytics";
import { segmentEntities, segmentLimits, segmentName, type SegmentEntity } from "@folio/contracts/marketing";

// What segments say on screen, and the decisions their form makes, without React.

/** The kind of record a segment holds: its list, its permission and its words. */
export const people = {
  CONTACT: { label: "Contacts", many: "contacts", one: "contact", permission: "contacts.read" },
  LEAD: { label: "Leads", many: "leads", one: "lead", permission: "leads.read" },
} as const satisfies Record<SegmentEntity, object>;

/** The kinds a member can build a segment of: those they can see. */
export const entitiesFor = (permissions: readonly string[]): SegmentEntity[] => segmentEntities.filter((entity) => permissions.includes(people[entity].permission));

/** "412 contacts match now". */
export function matchWords(count: number, entity: SegmentEntity): string {
  const { one, many } = people[entity];
  if (count === 0) return `No ${many} match now`;
  return count === 1 ? `1 ${one} matches now` : `${count.toLocaleString("en-US")} ${many} match now`;
}

/** What is wrong with a name, or null. */
export function nameProblem(name: string): string | null {
  const checked = segmentName.safeParse(name);
  return checked.success ? null : (checked.error.issues[0]?.message ?? "Enter a name.");
}

/** What a refused save says where the general words would not tell the member what to do. */
export const refusals: Readonly<Record<string, string>> = {
  VERSION_CONFLICT: "Someone else changed this segment. Close this window and open the segment again to see it as it is now.",
  SEGMENT_LIMIT: `This workspace has ${segmentLimits.segments} segments, the most it can have. Delete one you no longer need.`,
  INVALID_FILTER: "One of the conditions can't be used, perhaps because its field was removed or changed. Close this window and open it again to choose from the fields there are now.",
  NOT_FOUND: "This segment was deleted in the meantime.",
};

interface Saved {
  name: string;
  condition: string | null;
}
/** What a save sends: only what the member changed since the form opened; null for nothing. `condition` is JSON. */
export function changesOf(opened: Saved, now: { name: string; condition: string }): { name?: string; condition?: string } | null {
  const name = now.name.trim();
  const changes = { ...(name === opened.name ? {} : { name }), ...(now.condition === opened.condition ? {} : { condition: now.condition }) };
  return Object.keys(changes).length ? changes : null;
}

/** Companies named on the page. More would mean a request for each, so the rest are described in general words. */
const NAMED_COMPANIES = 30;

/** The companies that saved conditions name, each once. */
export function companiesNamed(filters: readonly FilterGroup[], fields: readonly FieldDescriptor[]): string[] {
  const keys = new Set(fields.filter((field) => field.reference === "company").map((field) => field.key));
  const named = filters.flatMap(leavesOf).flatMap((leaf) => (keys.has(leaf.field) && typeof leaf.value !== "boolean" ? leaf.value : []));
  return [...new Set(named)].slice(0, NAMED_COMPANIES);
}
