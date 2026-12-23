import { ListPageSkeleton } from "../../../../components/shared/page-skeleton";
import { productList } from "../../../../features/sales-operations/public";

// Route loading boundary for the list: the shell stays; the page area shows the list's shape at once.
export default function Loading() {
  return <ListPageSkeleton {...productList} />;
}
