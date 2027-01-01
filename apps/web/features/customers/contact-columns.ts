import type { ListShape } from "../../components/shared/skeletons";

/** The contacts list as its loading placeholder draws it. */
export const contactList: ListShape = {
  title: "Contacts",
  search: "Search name or email",
  filters: ["Any owner", "Any company", "Any stage"],
  table: {
    foot: "pages",
    columns: [
      { label: "Name", cell: "titleAndDetail", sorted: "asc" },
      { label: "Email", className: "hidden lg:table-cell" },
      { label: "Phone", className: "hidden xl:table-cell" },
      { label: "Stage", className: "hidden xl:table-cell" },
      { label: "Company" },
      { label: "Owner", cell: "person" },
    ],
    actions: true,
  },
};
