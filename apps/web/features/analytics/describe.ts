import { isGroup, type FieldDescriptor, type FilterGroup, type FilterNode } from "@folio/contracts/analytics";
import { operatorLabel } from "./draft";

/** Names a value the field itself does not name, such as a member; undefined when this viewer cannot see it. */
export type ValueName = (field: FieldDescriptor, value: string) => string | undefined;

/** A stored condition in words: "Source is any of Website, Referral and (Phone is set or Email is set)". */
export function describeFilter(filter: FilterGroup, fields: readonly FieldDescriptor[], nameOf: ValueName = () => undefined): string {
  const words = (node: FilterNode, nested: boolean): string => {
    if (isGroup(node)) {
      const text = node.children.map((child) => words(child, true)).join(` ${node.op} `);
      return nested && node.children.length > 1 ? `(${text})` : text;
    }
    const field = fields.find((candidate) => candidate.key === node.field);
    if (!field) return "a field that is no longer available";
    if (typeof node.value === "boolean") return `${field.label} ${operatorLabel(field.type, node.value ? "isNull" : "notNull")}`;
    const name = (value: string) =>
      field.options?.find((option) => option.value === value)?.label ??
      nameOf(field, value) ??
      (field.type === "membership" ? "another member" : field.type === "enum" || field.type === "reference" ? "a choice that is no longer available" : value);
    return `${field.label} ${operatorLabel(field.type, node.operator)} ${(Array.isArray(node.value) ? node.value : [node.value]).map(name).join(", ")}`;
  };
  const text = words(filter, false);
  return text.charAt(0).toUpperCase() + text.slice(1);
}
