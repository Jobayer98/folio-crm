/** One field of stored content, as staff may see it: what it is called, its type and size, and hardly ever its value. */
export interface FieldOutline {
  name: string;
  type: "text" | "number" | "boolean" | "empty" | "list" | "group";
  /** Characters of a text, entries of a list, fields of a group. */
  size: number | null;
  value: string | null;
}

const MAX_FIELDS = 100;
const MAX_DEPTH = 3;
/** Names come from other systems too, and a name can itself be an address. */
const plainName = /^[A-Za-z][A-Za-z0-9_-]{0,59}$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const code = /^[A-Za-z][A-Za-z0-9._-]{0,79}$/;
/** Values that are set by Folio's own code. An `…Id` is shown only when it is one of Folio's own. */
const shown: Record<string, RegExp> = { handler: code, source: code, generation: /^\d{1,9}$/ };

function shownValue(name: string, value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const text = String(value);
  const allowed = /Id$/.test(name) ? uuid : Object.hasOwn(shown, name) ? shown[name] : undefined;
  return allowed?.test(text) ? text : null;
}

/**
 * The fields of some content without the content (BR-OPS-035). Nested ones are named `group.field`. Content that came from
 * outside is `foreign`: its values are never shown, whatever they are called.
 */
export function outlineOf(content: unknown, { foreign = false } = {}): FieldOutline[] {
  const fields: FieldOutline[] = [];
  const visit = (value: unknown, path: string, name: string, depth: number) => {
    if (fields.length >= MAX_FIELDS) return;
    const add = (type: FieldOutline["type"], size: number | null = null) => fields.push({ name: path, type, size, value: depth === 1 && !foreign ? shownValue(name, value) : null });
    if (value === null || value === undefined) add("empty");
    else if (typeof value === "string") add("text", value.length);
    else if (typeof value === "number") add("number");
    else if (typeof value === "boolean") add("boolean");
    else if (Array.isArray(value)) add("list", value.length);
    else {
      add("group", Object.keys(value).length);
      if (depth < MAX_DEPTH) children(value, `${path}.`, depth + 1);
    }
  };
  const children = (value: object, prefix: string, depth: number) => {
    for (const [name, child] of Object.entries(value)) visit(child, `${prefix}${plainName.test(name) ? name : "(unnamed field)"}`, name, depth);
  };
  if (content && typeof content === "object" && !Array.isArray(content)) children(content, "", 1);
  return fields;
}
