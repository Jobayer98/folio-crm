import { MyTasksSkeleton } from "../../../../features/engagement/public";

// Route loading boundary: the shell stays; the page area shows My Tasks' shape at once (busy and announced once).
export default function Loading() {
  return <MyTasksSkeleton />;
}
