import { ListPageSkeleton } from "../../../../../components/shared/page-skeleton";
import { contactList } from "../../../../../features/customers/public";

// Route loading boundary for the list: the shell stays; the page area shows the list's shape at once.
export default function Loading() {
  return <ListPageSkeleton {...contactList} />;
}
