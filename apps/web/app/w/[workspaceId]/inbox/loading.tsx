import { InboxSkeleton } from "../../../../features/communication/public";

// Route loading boundary: the shell stays; the page area shows the inbox's shape at once (busy and announced once).
export default function Loading() {
  return <InboxSkeleton />;
}
