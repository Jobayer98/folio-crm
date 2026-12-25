import type { Schema } from "../lib/api";
import { number, plural } from "../lib/format";

type Field = Schema["OperatorFieldOutline"];
const sizeOf = ({ type, size }: Field) => {
  if (size === null) return { number: "Number", boolean: "Yes or no", empty: "Empty", text: "Text", list: "List", group: "Group" }[type];
  return type === "list" ? plural(size, "entry", "entries") : type === "group" ? plural(size, "field") : `Text, ${plural(size, "character")}`;
};

/** What stored content consists of. What stands in it is not shown (BR-OPS-035). */
export function FieldOutline({ fields, empty }: { fields: readonly Field[]; empty: string }) {
  if (fields.length === 0) return <p className="panel-body small muted">{empty}</p>;
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th scope="col">Field</th>
            <th scope="col">Content</th>
          </tr>
        </thead>
        <tbody>
          {fields.map((field, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: names from outside can repeat, and the list does not change.
            <tr key={index}>
              <th scope="row" className="mono wrap-anywhere">
                {field.name}
              </th>
              <td>{field.value === null ? <span className="muted">{sizeOf(field)}</span> : <span className="mono wrap-anywhere">{field.value}</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {fields.length >= 100 && <p className="panel-body xsmall muted">Only the first {number(100)} fields are listed.</p>}
    </div>
  );
}
