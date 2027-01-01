import type { ListShape } from "../../components/shared/skeletons";

/** The deals list as its loading placeholder draws it. */
export const dealList: ListShape = {
  title: "Deals",
  search: "Search deal titles",
  filters: ["Any stage", "Any state", "Any owner"],
  table: {
    foot: "pages",
    columns: [
      { label: "Deal", cell: "titleAndDetail" },
      { label: "Amount", cell: "amount" },
      { label: "Stage", cell: "badge" },
      { label: "Owner", cell: "person" },
      { label: "Expected close", className: "hidden lg:table-cell" },
      { label: "Created", className: "hidden lg:table-cell", sorted: "desc" },
    ],
  },
};
