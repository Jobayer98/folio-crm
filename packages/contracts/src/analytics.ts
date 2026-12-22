// Browser-safe filter rules (BR-ANL-001, BR-ANL-002, BR-ANL-006). The API checks every query with `checkQuery`; the web
// app checks a filter from a link with the same code before it uses it.

export const filterableEntities = ["leads", "contacts", "companies", "deals"] as const;
export type FilterableEntity = (typeof filterableEntities)[number];

export const fieldTypes = ["text", "enum", "membership", "reference", "money", "number", "date", "timestamp"] as const;
export type FieldType = (typeof fieldTypes)[number];
export const filterOperators = ["eq", "in", "contains", "gte", "lte", "isNull"] as const;
export type FilterOperator = (typeof filterOperators)[number];

export const filterLimits = { depth: 3, leaves: 20, inValues: 100, sorts: 2, containsLength: 100, textLength: 254, pageSize: 100 } as const;
export const defaultPageSize = 25;

/** A field members can filter or sort by, as the API publishes it. */
export interface FieldDescriptor {
  key: string;
  label: string;
  type: FieldType;
  /** `CUSTOM` for the workspace's own fields, whose keys are `custom.<key>`. */
  source: "COLUMN" | "CUSTOM";
  operators: FilterOperator[];
  filterable: boolean;
  sortable: boolean;
  /** The values of an enum field. */
  options?: Array<{ value: string; label: string }>;
  /** What a reference field points to. */
  reference?: "company" | "pipeline" | "stage";
}

export interface FilterLeaf {
  field: string;
  operator: FilterOperator;
  value: string | string[] | boolean;
}
export interface FilterGroup {
  op: "and" | "or";
  children: FilterNode[];
}
export type FilterNode = FilterGroup | FilterLeaf;
export interface SortKey {
  field: string;
  direction: "asc" | "desc";
}
export interface RecordQuery {
  filter?: FilterGroup | undefined;
  sort: SortKey[];
  limit: number;
  cursor?: string | undefined;
  page?: number | undefined;
  archived: "false" | "true" | "all";
  /** The same text search as the entity's list. */
  q?: string | undefined;
  /** A saved view whose filter is joined with AND to `filter`, and whose sort is used when `sort` is empty. */
  viewId?: string | undefined;
}

export const isGroup = (node: FilterNode): node is FilterGroup => "op" in node;

/** Why a filter was refused, and where: `filter.children[1].value`. */
export class FilterProblem extends Error {
  constructor(
    readonly path: string,
    message: string,
  ) {
    super(message);
  }
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const money = /^(0|[1-9][0-9]{0,15})(\.[0-9]{1,2})?$/;
const decimal = /^-?(0|[1-9][0-9]{0,14})(\.[0-9]{1,6})?$/;
const day = /^(\d{4})-(\d{2})-(\d{2})$/;
const instant = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d{1,3})?)?(Z|[+-](0\d|1[0-4]):[0-5]\d)$/;

/** A real calendar day, years 1000 to 9999. */
export function isCalendarDay(value: string): boolean {
  const match = day.exec(value);
  if (!match || value < "1000") return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function onlyKeys(value: Record<string, unknown>, allowed: readonly string[], path: string) {
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new FilterProblem(path, "Unexpected fields.");
}

/** One value of the field's type, normalized. Control characters and broken surrogate pairs are refused. */
function checkValue(field: FieldDescriptor, operator: FilterOperator, value: unknown, path: string): string {
  const fail = (message: string): never => {
    throw new FilterProblem(path, message);
  };
  if (typeof value !== "string") return fail("Enter a value.");
  switch (field.type) {
    case "text": {
      const text = value.trim();
      const limit = operator === "contains" ? filterLimits.containsLength : filterLimits.textLength;
      const length = Array.from(text).length;
      if (length < 1 || length > limit || /[\p{Cc}\p{Cs}]/u.test(text)) return fail(`Enter 1 to ${limit} characters.`);
      return text;
    }
    case "enum":
      return field.options?.some((option) => option.value === value) ? value : fail("Choose a value from the list.");
    case "membership":
    case "reference":
      return uuid.test(value) ? value.toLowerCase() : fail("Choose a value from the list.");
    case "money":
      return money.test(value) ? value : fail("Enter an amount such as 1500 or 1500.50.");
    case "number":
      return decimal.test(value) ? value : fail("Enter a number such as 42 or -3.5.");
    case "date":
      return isCalendarDay(value) ? value : fail("Enter a date.");
    case "timestamp": {
      if (isCalendarDay(value)) return value;
      const match = instant.exec(value);
      return match?.[1] && isCalendarDay(match[1]) ? new Date(value).toISOString() : fail("Enter a date, or a date and time with its offset.");
    }
  }
}

function checkLeaf(raw: Record<string, unknown>, fields: readonly FieldDescriptor[], path: string): FilterLeaf {
  onlyKeys(raw, ["field", "operator", "value"], path);
  const field = fields.find((candidate) => candidate.filterable && candidate.key === raw.field);
  if (!field) throw new FilterProblem(`${path}.field`, "Choose a field from the list.");
  const operator = field.operators.find((candidate) => candidate === raw.operator);
  if (!operator) throw new FilterProblem(`${path}.operator`, "This field can't be compared that way.");
  if (operator === "isNull") {
    if (typeof raw.value !== "boolean") throw new FilterProblem(`${path}.value`, "Use true or false.");
    return { field: field.key, operator, value: raw.value };
  }
  if (operator === "in") {
    if (!Array.isArray(raw.value) || raw.value.length < 1 || raw.value.length > filterLimits.inValues) {
      throw new FilterProblem(`${path}.value`, `Choose 1 to ${filterLimits.inValues} values.`);
    }
    const values = raw.value.map((value: unknown, index) => checkValue(field, operator, value, `${path}.value[${index}]`));
    return { field: field.key, operator, value: [...new Set(values)] };
  }
  return { field: field.key, operator, value: checkValue(field, operator, raw.value, `${path}.value`) };
}

/**
 * Checks a filter tree against the entity's fields and returns a clean copy. Depth counts groups, the outermost
 * included, and is checked on the way down, so a hostile tree is refused before it is walked. Throws `FilterProblem`.
 */
export function checkFilter(raw: unknown, fields: readonly FieldDescriptor[], path = "filter"): FilterGroup {
  let leaves = 0;
  const group = (node: Record<string, unknown>, at: string, depth: number): FilterGroup => {
    if (depth > filterLimits.depth) throw new FilterProblem(at, `Groups can be nested ${filterLimits.depth} deep at most.`);
    onlyKeys(node, ["op", "children"], at);
    if (node.op !== "and" && node.op !== "or") throw new FilterProblem(`${at}.op`, "Use and or or.");
    if (!Array.isArray(node.children) || node.children.length < 1) throw new FilterProblem(`${at}.children`, "Add at least one condition.");
    return { op: node.op, children: node.children.map((child: unknown, index) => walk(child, `${at}.children[${index}]`, depth + 1)) };
  };
  const walk = (node: unknown, at: string, depth: number): FilterNode => {
    if (!isObject(node)) throw new FilterProblem(at, "Add a condition or a group.");
    if ("op" in node || "children" in node) return group(node, at, depth);
    leaves += 1;
    if (leaves > filterLimits.leaves) throw new FilterProblem(at, `Use at most ${filterLimits.leaves} conditions.`);
    return checkLeaf(node, fields, at);
  };
  if (!isObject(raw)) throw new FilterProblem(path, "Add a condition or a group.");
  return group(raw, path, 1);
}

/** Checks a whole query body (BR-ANL-001). Throws `FilterProblem` naming the first thing that is wrong. */
export function checkQuery(raw: unknown, fields: readonly FieldDescriptor[]): RecordQuery {
  if (!isObject(raw)) throw new FilterProblem("body", "Send a JSON object.");
  onlyKeys(raw, ["filter", "sort", "limit", "cursor", "page", "archived", "q", "viewId"], "body");
  const filter = raw.filter === undefined ? undefined : checkFilter(raw.filter, fields);
  const sorts: unknown = raw.sort ?? [];
  if (!Array.isArray(sorts)) throw new FilterProblem("sort", "Send a list of sort fields.");
  if (sorts.length > filterLimits.sorts) throw new FilterProblem(`sort[${filterLimits.sorts}]`, `Sort by at most ${filterLimits.sorts} fields.`);
  const sort = sorts.map((entry: unknown, index): SortKey => {
    const path = `sort[${index}]`;
    if (!isObject(entry)) throw new FilterProblem(path, "Choose a field and a direction.");
    onlyKeys(entry, ["field", "direction"], path);
    const field = fields.find((candidate) => candidate.sortable && candidate.key === entry.field);
    if (!field) throw new FilterProblem(`${path}.field`, "This field can't be sorted.");
    if (sorts.findIndex((other: unknown) => isObject(other) && other.field === entry.field) !== index) {
      throw new FilterProblem(`${path}.field`, "Sort by a field once.");
    }
    if (entry.direction !== "asc" && entry.direction !== "desc") throw new FilterProblem(`${path}.direction`, "Use asc or desc.");
    return { field: field.key, direction: entry.direction };
  });
  const whole = (value: unknown, max: number, path: string) => {
    if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > max) throw new FilterProblem(path, `Use a whole number from 1 to ${max}.`);
    return value;
  };
  const limit = raw.limit === undefined ? defaultPageSize : whole(raw.limit, filterLimits.pageSize, "limit");
  const page = raw.page === undefined ? undefined : whole(raw.page, 10_000, "page");
  if (raw.cursor !== undefined && typeof raw.cursor !== "string") throw new FilterProblem("cursor", "Start again from the first page.");
  if (page !== undefined && raw.cursor !== undefined) throw new FilterProblem("page", "Use a page number or a cursor, not both.");
  const archived = raw.archived ?? "false";
  if (archived !== "false" && archived !== "true" && archived !== "all") throw new FilterProblem("archived", "Use false, true or all.");
  let q: string | undefined;
  if (raw.q !== undefined) {
    q = typeof raw.q === "string" ? raw.q.trim() : "";
    const length = Array.from(q).length;
    if (length < 1 || length > 100 || /[\p{Cc}\p{Cs}]/u.test(q)) throw new FilterProblem("q", "Enter 1 to 100 characters.");
  }
  let viewId: string | undefined;
  if (raw.viewId !== undefined) {
    if (typeof raw.viewId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw.viewId)) {
      throw new FilterProblem("viewId", "Choose a view from the list.");
    }
    viewId = raw.viewId.toLowerCase();
  }
  return { filter, sort, limit, cursor: raw.cursor, page, archived, q, viewId };
}

export const searchLimits = { minLength: 2, maxLength: 100, perType: 10 } as const;

/** Text to search every kind of record for, trimmed; null when it is too short, too long or not plain text. */
export function searchText(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  const length = Array.from(text).length;
  return length >= searchLimits.minLength && length <= searchLimits.maxLength && !/[\p{Cc}\p{Cs}]/u.test(text) ? text : null;
}

/** Every condition of a tree, in order. */
export function leavesOf(node: FilterNode): FilterLeaf[] {
  return isGroup(node) ? node.children.flatMap(leavesOf) : [node];
}
