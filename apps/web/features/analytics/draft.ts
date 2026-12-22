import {
  checkFilter,
  FilterProblem,
  isGroup,
  type FieldDescriptor,
  type FieldType,
  type FilterGroup,
  type FilterLeaf,
  type FilterNode,
  type FilterOperator,
} from "@folio/contracts/analytics";

// The filter while it is being edited. Rows have IDs, and values may still be missing or wrong.

/** `isNull` with its value folded in, so each choice in the condition list is one operator. */
export type DraftOperator = FilterOperator | "notNull";
export interface DraftLeaf {
  id: string;
  field: string;
  operator: DraftOperator;
  /** One entry, except for `in`; none for the operators without a value. */
  values: string[];
}
export interface DraftGroup {
  id: string;
  op: "and" | "or";
  children: DraftNode[];
}
export type DraftNode = DraftLeaf | DraftGroup;

let lastId = 0;
const newId = () => `filter-${++lastId}`;
export const isDraftGroup = (node: DraftNode): node is DraftGroup => "op" in node;
export const draftLeaves = (node: DraftNode): DraftLeaf[] => (isDraftGroup(node) ? node.children.flatMap(draftLeaves) : [node]);

/** Browsers, proxies and the web server all limit an address; longer links would fail to open. */
const longestFilter = 6000;

/** The filter in an address; null when it is not JSON. */
export function parseFilter(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

/** How many conditions an address's filter holds; 0 when it cannot be read. */
export function countConditions(raw: string): number {
  const count = (node: unknown): number => {
    if (typeof node !== "object" || node === null) return 0;
    const children = (node as { children?: unknown }).children;
    return Array.isArray(children) ? children.reduce((sum: number, child) => sum + count(child), 0) : 1;
  };
  return raw ? count(parseFilter(raw)) : 0;
}

/** The choices for a field, in the order its descriptor lists them; "is not set" also offers its opposite. */
export const operatorsOf = (field: FieldDescriptor): DraftOperator[] =>
  field.operators.flatMap((operator): DraftOperator[] => (operator === "isNull" ? ["isNull", "notNull"] : [operator]));

export function operatorLabel(type: FieldType, operator: DraftOperator): string {
  const dated = type === "date" || type === "timestamp";
  switch (operator) {
    case "eq":
      return "is";
    case "in":
      return "is any of";
    case "contains":
      return "contains";
    case "gte":
      return dated ? "on or after" : "at least";
    case "lte":
      return dated ? "on or before" : "at most";
    case "isNull":
      return type === "membership" ? "is unassigned" : "is not set";
    case "notNull":
      return type === "membership" ? "is assigned" : "is set";
  }
}

export const hasValue = (operator: DraftOperator) => operator !== "isNull" && operator !== "notNull";

export function newLeaf(field: FieldDescriptor): DraftLeaf {
  return { id: newId(), field: field.key, operator: operatorsOf(field)[0] ?? "eq", values: [] };
}
export const newGroup = (op: DraftGroup["op"], children: DraftNode[]): DraftGroup => ({ id: newId(), op, children });

/** Another condition for the same field keeps the value where it still makes sense. */
export function withOperator(leaf: DraftLeaf, operator: DraftOperator): DraftLeaf {
  const values = !hasValue(operator) ? [] : operator === "in" ? leaf.values.filter(Boolean) : leaf.values.slice(0, 1);
  return { ...leaf, operator, values };
}

function fromNode(node: FilterNode): DraftNode {
  if (isGroup(node)) return newGroup(node.op, node.children.map(fromNode));
  const { field, operator, value } = node;
  if (typeof value === "boolean") return { id: newId(), field, operator: value ? "isNull" : "notNull", values: [] };
  return { id: newId(), field, operator, values: Array.isArray(value) ? value : [value] };
}

/**
 * What the builder opens with: the address's filter, else the list's own quick filters, else one empty condition.
 * `unusable` says the address held a filter that the fields do not allow.
 */
export function openDraft(raw: string, quick: readonly FilterLeaf[], fields: readonly FieldDescriptor[]): { draft: DraftGroup; unusable: boolean } {
  const first = fields.find((field) => field.filterable);
  const fresh = () => newGroup("and", quick.length ? quick.map(fromNode) : first ? [newLeaf(first)] : []);
  if (!raw) return { draft: fresh(), unusable: false };
  try {
    return { draft: fromNode(checkFilter(parseFilter(raw), fields)) as DraftGroup, unusable: false };
  } catch (error) {
    if (!(error instanceof FilterProblem)) throw error;
    return { draft: fresh(), unusable: true };
  }
}

/** Replaces one node, or removes it with null. A nested group left without conditions goes too. */
export function changeNode(group: DraftGroup, id: string, change: (node: DraftNode) => DraftNode | null): DraftGroup {
  const walk = (node: DraftNode): DraftNode | null => {
    if (node.id === id) return change(node);
    if (!isDraftGroup(node)) return node;
    const children = node.children.map(walk).filter((child) => child !== null);
    return children.length === 0 && node.children.length > 0 && node !== group ? null : { ...node, children };
  };
  return (walk(group) as DraftGroup | null) ?? group;
}

function toLeaf(leaf: DraftLeaf): FilterLeaf {
  const { field, operator, values } = leaf;
  if (operator === "isNull" || operator === "notNull") return { field, operator: "isNull", value: operator === "isNull" };
  return { field, operator, value: operator === "in" ? values : (values[0] ?? "") };
}
const toNode = (node: DraftNode): FilterNode => (isDraftGroup(node) ? { op: node.op, children: node.children.map(toNode) } : toLeaf(node));

/**
 * The address's text for a finished draft (empty when it has no conditions), or what is wrong: by condition ID, or
 * under `all` for the filter as a whole. `forLink`: the filter goes into an address, which has a limit of its own.
 */
export function finishDraft(draft: DraftGroup, fields: readonly FieldDescriptor[], forLink = true): { raw: string } | { errors: Record<string, string> } {
  const leaves = draftLeaves(draft);
  if (leaves.length === 0) return { raw: "" };
  const errors: Record<string, string> = {};
  for (const leaf of leaves) {
    try {
      checkFilter({ op: "and", children: [toLeaf(leaf)] } satisfies FilterGroup, fields);
    } catch (error) {
      if (!(error instanceof FilterProblem)) throw error;
      const dated = fields.find((field) => field.key === leaf.field)?.type === "timestamp";
      errors[leaf.id] = dated ? "Enter a date." : leaf.operator === "in" && leaf.values.length === 0 ? "Choose at least one value." : error.message;
    }
  }
  if (Object.keys(errors).length) return { errors };
  try {
    const raw = JSON.stringify(checkFilter(toNode(draft), fields));
    return forLink && encodeURIComponent(raw).length > longestFilter ? { errors: { all: "This filter is too long for a link. Use fewer values." } } : { raw };
  } catch (error) {
    if (!(error instanceof FilterProblem)) throw error;
    return { errors: { all: error.message } };
  }
}

/** Each condition's place, counted from 1 through every group, for its label. */
export const conditionNumbers = (draft: DraftGroup) => new Map(draftLeaves(draft).map((leaf, index) => [leaf.id, index + 1]));
