import { createHash } from "node:crypto";
import {
  FilterProblem,
  checkQuery,
  isGroup,
  leavesOf,
  type FieldDescriptor,
  type FieldType,
  type FilterLeaf,
  type FilterNode,
  type RecordQuery,
  type SortKey,
} from "@folio/contracts/analytics";
import { and, or, sql, type SQL } from "drizzle-orm";
import { apiError } from "./errors.js";

/**
 * A descriptor with the owner's trusted SQL for it. The expression is written in the owner's code, never taken from a
 * request, and is never part of the published metadata.
 */
export interface QueryField extends FieldDescriptor {
  column: SQL;
  /** Brings a checked value to its stored form, such as a phone number without spaces. */
  normalize?: (value: string) => string;
  /**
   * Replaces the `in (…)` test of "is" and "is any of" with the owner's own, such as containment that an index serves.
   * It receives the checked, normalized values and must bind each as a parameter.
   */
  matchAny?: (values: string[]) => SQL;
}

/** What the published metadata says about the fields. */
export const describeFields = (fields: readonly QueryField[]): FieldDescriptor[] =>
  fields.map(({ column: _column, normalize: _normalize, matchAny: _matchAny, ...descriptor }) => descriptor);

export interface CompileContext {
  workspaceId: string;
  /** The workspace's IANA time zone: a bare date means that whole day there. */
  timeZone: string;
  /** Used when the request names no sort. */
  defaultSort: SortKey[];
  /**
   * For a reference field, the IDs the viewer may see among those the filter names. Any other ID matches nothing, so
   * the answer never confirms a hidden record.
   */
  visible?: Readonly<Record<string, ReadonlySet<string>>>;
}

export interface CompiledQuery {
  /** The member's own conditions. The owner joins them with AND to the workspace, scope and archived rules. */
  where: SQL | undefined;
  /** Rows after the cursor; kept apart from `where` so that a total ignores it. */
  after: SQL | undefined;
  orderBy: SQL[];
  /** Select this beside the columns as `position`; `nextCursor` reads it. */
  position: SQL<Array<string | null>>;
  /** One more than the page holds, to see whether another follows. */
  fetch: number;
  offset: number;
  nextCursor(rows: ReadonlyArray<{ id: string; position: Array<string | null> }>): string | null;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CAST: Record<FieldType, SQL> = {
  text: sql.raw("text"),
  enum: sql.raw("text"),
  membership: sql.raw("uuid"),
  reference: sql.raw("uuid"),
  money: sql.raw("numeric"),
  number: sql.raw("numeric"),
  date: sql.raw("date"),
  timestamp: sql.raw("timestamptz"),
};
const instant = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const isDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`).toJSON()?.slice(0, 10) === value;
/** What a cursor may carry for each type, so a changed one never reaches a cast that fails. */
const POSITION: Record<FieldType, (value: string) => boolean> = {
  text: (value) => value.length <= 1000 && !value.includes("\0"),
  enum: (value) => value.length <= 100 && !value.includes("\0"),
  membership: (value) => uuid.test(value),
  reference: (value) => uuid.test(value),
  money: (value) => /^[0-9]{1,16}(\.[0-9]{1,2})?$/.test(value),
  number: (value) => /^-?[0-9]{1,15}(\.[0-9]{1,6})?$/.test(value),
  date: isDay,
  timestamp: (value) => instant.test(value) && isDay(value.slice(0, 10)) && !Number.isNaN(Date.parse(value)),
};

const literal = (text: string) => text.replace(/[\\%_]/g, (character) => `\\${character}`);
const pattern = (text: string) => `%${literal(text)}%`;

/** Whether any of the columns contains, or starts with, the text. Case does not matter; `%`, `_` and `\` are literal. */
export function textMatch(text: string, columns: readonly SQL[]): { contains: SQL; starts: SQL } {
  const any = (value: string) => sql`(${sql.join(columns.map((column) => sql`${column} ilike ${value}`), sql` or `)})`;
  // An empty column makes the whole comparison unknown rather than false, which would sort first.
  return { contains: any(pattern(text)), starts: sql`coalesce(${any(`${literal(text)}%`)}, false)` };
}

/** When a calendar day begins in a time zone, and when the next one does, as instants (clock changes included). */
export const startOfDay = (day: string, timeZone: string): SQL => sql`(${day}::date::timestamp at time zone ${timeZone}::text)`;
export const endOfDay = (day: string, timeZone: string): SQL => sql`((${day}::date + 1)::timestamp at time zone ${timeZone}::text)`;

/** A record as the search over every kind of record shows it. */
export interface SearchHit {
  id: string;
  title: string;
  /** What tells it apart from records with the same title. */
  detail: string | null;
}

const invalidCursor = () => apiError(400, "INVALID_CURSOR", "Start again from the first page.", { cursor: "Start again from the first page." });

/** Reads a query body against the owner's fields, or answers 400 INVALID_FILTER naming the part that is wrong. */
export function parseQuery(fields: readonly QueryField[], body: unknown): RecordQuery {
  try {
    return checkQuery(body, fields);
  } catch (error) {
    if (!(error instanceof FilterProblem)) throw error;
    throw apiError(400, "INVALID_FILTER", "This filter can't be used. Check it and try again.", { [error.path]: error.message });
  }
}

/** Every ID a checked query names for one reference field, so that the owner can look up which the viewer may see. */
export const referencedIds = (query: RecordQuery, field: string): string[] =>
  query.filter ? leavesOf(query.filter).flatMap((leaf) => (leaf.field === field && typeof leaf.value !== "boolean" ? leaf.value : [])) : [];

/**
 * Turns a checked query into parameterized SQL: conditions, order with the ID as the last tie-breaker, and the place
 * after the cursor. Empty values sort last ascending and first descending. It holds no knowledge of records or
 * visibility; the owner must AND its own conditions around `where`.
 */
export function compileQuery(fields: readonly QueryField[], id: SQL, query: RecordQuery, context: CompileContext): CompiledQuery {
  const byKey = new Map(fields.map((field) => [field.key, field]));
  const known = (key: string) => {
    const field = byKey.get(key);
    if (!field) throw new Error(`Unknown query field: ${key}`);
    return field;
  };
  const comparable = (field: QueryField) => (field.type === "text" ? sql`lower(${field.column})` : field.column);

  const condition = (leaf: FilterLeaf): SQL => {
    const field = known(leaf.field);
    if (typeof leaf.value === "boolean") return leaf.value ? sql`${field.column} is null` : sql`${field.column} is not null`;
    const cast = CAST[field.type];
    const stored = (value: string) => (field.normalize ? field.normalize(value) : value);
    if (leaf.operator === "eq" || leaf.operator === "in") {
      const allowed = context.visible?.[field.key];
      const values = [leaf.value].flat().filter((value) => !allowed || allowed.has(value));
      if (values.length === 0) return sql`false`;
      if (field.matchAny) return field.matchAny(values.map(stored));
      const list = sql.join(values.map((value) => (field.type === "text" ? sql`lower(${stored(value)}::text)` : sql`${stored(value)}::${cast}`)), sql`, `);
      return sql`${comparable(field)} in (${list})`;
    }
    const value = [leaf.value].flat()[0] ?? "";
    if (leaf.operator === "contains") return sql`${field.column} ilike ${pattern(value)}`;
    const from = leaf.operator === "gte";
    if (field.type === "timestamp" && isDay(value)) {
      // The whole day counts: from its first moment, or up to the first moment of the next one.
      const edge = from ? startOfDay(value, context.timeZone) : endOfDay(value, context.timeZone);
      return from ? sql`${field.column} >= ${edge}` : sql`${field.column} < ${edge}`;
    }
    return from ? sql`${field.column} >= ${value}::${cast}` : sql`${field.column} <= ${value}::${cast}`;
  };
  const tree = (node: FilterNode): SQL => {
    if (!isGroup(node)) return condition(node);
    const joined = (node.op === "and" ? and : or)(...node.children.map(tree));
    if (!joined) throw new Error("An empty filter group passed validation.");
    return joined;
  };

  const sorts = (query.sort.length ? query.sort : context.defaultSort).map((key) => {
    const field = known(key.field);
    return { field, type: field.type, descending: key.direction === "desc", expression: comparable(field) };
  });
  const fingerprint = createHash("sha256")
    .update(JSON.stringify([fields.map((field) => field.key), query.filter ?? null, sorts.map((s) => [s.field.key, s.descending]), query.archived, query.q ?? null]))
    .digest("base64url")
    .slice(0, 22);

  let after: SQL | undefined;
  if (query.cursor !== undefined) {
    const position = readCursor(query.cursor, context.workspaceId, fingerprint, sorts.map((sort) => sort.type));
    // (a, b, id) after (x, y, z): a is later, or a ties and b is later, or both tie and the ID is later.
    const ties: SQL[] = [];
    const steps = sorts.map((sort, index): SQL | undefined => {
      const value = position.values[index] ?? null;
      const bound = sql`${value}::${CAST[sort.type]}`;
      const later =
        value === null
          ? sort.descending
            ? sql`${sort.expression} is not null`
            : sql`false`
          : sort.descending
            ? sql`${sort.expression} < ${bound}`
            : sql`(${sort.expression} > ${bound} or ${sort.expression} is null)`;
      const step = and(...ties, later);
      ties.push(value === null ? sql`${sort.expression} is null` : sql`${sort.expression} = ${bound}`);
      return step;
    });
    after = or(...steps, and(...ties, sql`${id} > ${position.id}::uuid`));
  }

  const asText = (type: FieldType, expression: SQL) =>
    type === "timestamp" ? sql`to_char(${expression} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')` : sql`${expression}::text`;
  return {
    where: query.filter ? tree(query.filter) : undefined,
    after,
    orderBy: [...sorts.map((sort) => (sort.descending ? sql`${sort.expression} desc nulls first` : sql`${sort.expression} asc nulls last`)), sql`${id} asc`],
    position: sql<Array<string | null>>`array[${sql.join(sorts.map((sort) => asText(sort.type, sort.expression)), sql`, `)}]::text[]`,
    fetch: query.limit + 1,
    offset: query.page ? (query.page - 1) * query.limit : 0,
    nextCursor: (rows) => {
      const last = rows[query.limit - 1];
      if (rows.length <= query.limit || !last) return null;
      return Buffer.from(JSON.stringify({ w: context.workspaceId, f: fingerprint, v: last.position, i: last.id })).toString("base64url");
    },
  };
}

/** A cursor for this workspace, filter and sort (BR-ANL-005), or 400 INVALID_CURSOR. It grants nothing by itself. */
function readCursor(value: string, workspaceId: string, fingerprint: string, types: FieldType[]): { values: Array<string | null>; id: string } {
  if (value.length > 8192) throw invalidCursor();
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
  } catch {
    throw invalidCursor();
  }
  if (!parsed || typeof parsed !== "object") throw invalidCursor();
  const { w, f, v, i } = parsed as Record<string, unknown>;
  if (w !== workspaceId || f !== fingerprint || typeof i !== "string" || !uuid.test(i) || !Array.isArray(v) || v.length !== types.length) throw invalidCursor();
  const values = v.map((entry: unknown, index): string | null => {
    const type = types[index];
    if (entry === null) return null;
    if (typeof entry !== "string" || !type || !POSITION[type](entry)) throw invalidCursor();
    return entry;
  });
  return { values, id: i };
}
