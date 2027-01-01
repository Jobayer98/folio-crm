import type { ListShape } from "../../components/shared/skeletons";

/** The companies list as its loading placeholder draws it. */
export const companyList: ListShape = {
  title: "Companies",
  search: "Search name or domain",
  filters: ["Any owner", "Any stage"],
  table: {
    foot: "pages",
    columns: [
      { label: "Name", cell: "title", sorted: "asc" },
      { label: "Domain", className: "hidden lg:table-cell" },
      { label: "Stage", className: "hidden lg:table-cell" },
      { label: "Owner", cell: "person" },
      { label: "Updated" },
    ],
    actions: true,
  },
};
