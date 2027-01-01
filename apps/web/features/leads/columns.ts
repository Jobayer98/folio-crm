import type { ListShape } from "../../components/shared/skeletons";
import { statuses, statusLabel } from "./labels";

/** The leads list as its loading placeholder draws it. */
export const leadList: ListShape = {
  title: "Leads",
  chips: statuses.map((status) => statusLabel[status]),
  search: "Search name, company or email",
  filters: ["Any owner", "Any source"],
  table: {
    foot: "pages",
    columns: [
      { label: "Lead", cell: "titleAndDetail" },
      { label: "Status", cell: "badge" },
      { label: "Source", className: "hidden lg:table-cell" },
      { label: "Owner", cell: "person" },
      { label: "Created", sorted: "desc" },
    ],
    actions: true,
  },
};
