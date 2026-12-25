import { Ban, Check, History, X } from "lucide-react";
import { type TableConfig, specOf } from "../../components/table/data-table";
import { Badge, type Tone } from "../../components/ui";
import type { Schema } from "../../lib/api";
import { actionLabel, dateTime } from "../../lib/format";

export type Entry = Schema["OperatorBusinessEntry"];
export const entryResults: Record<Entry["result"], { tone: Tone; icon: typeof Check; label: string }> = {
  SUCCESS: { tone: "success", icon: Check, label: "Success" },
  FAILURE: { tone: "danger", icon: X, label: "Failed" },
  DENIED: { tone: "warning", icon: Ban, label: "Denied" },
};

const base = {
  label: "", path: "", defaultSort: "", defaultSize: 25, rowKey: ({ id }: Entry) => id, rowName: ({ action }: Entry) => actionLabel(action),
  empty: { icon: History, title: "Nothing yet", text: "What administrators do here appears in this list." },
  columns: [
    { key: "action", label: "Action", render: ({ action }) => <span className="nowrap">{actionLabel(action)}</span> },
    { key: "time", label: "Time", render: ({ occurredAt }) => <span className="nowrap">{dateTime(occurredAt)}</span> },
    { key: "operator", label: "Administrator", render: ({ operatorName }) => <span className="nowrap">{operatorName}</span> },
    { key: "result", label: "Result", render: ({ result }) => <Badge tone={entryResults[result].tone} icon={entryResults[result].icon}>{entryResults[result].label}</Badge> },
    { key: "reason", label: "Reason", render: ({ reason }) => reason ?? <span className="muted">—</span> },
  ],
} satisfies TableConfig<Entry>;
export const entrySpec = specOf<Entry>(base, []);
/** What administrators did to one thing, as a table. `empty` says whom it is about. */
export const entryTable = (label: string, path: string, empty: string): TableConfig<Entry> => ({ ...base, label, path, empty: { ...base.empty, text: empty } });
