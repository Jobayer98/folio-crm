import { PageSkeleton } from "../../components/shared/page-skeleton";
import { Skeleton } from "../../components/ui/skeleton";
import styles from "../../features/marketing/home.module.css";

export default function Loading() {
  return (
    <>
      {/* A streamed Suspense boundary needs JavaScript to replace its fallback. */}
      <noscript>
        <div className={styles.plain}>
          <p>Enable JavaScript for the full Folio CRM experience.</p>
          <a href="/register">Create account</a>
        </div>
      </noscript>
      <PageSkeleton className={`justify-items-center ${styles.loading}`}>
        <Skeleton className="mt-12 h-20 w-4/5 max-w-5xl" />
        <Skeleton className="h-14 w-3/4 max-w-md" />
        <Skeleton className="h-12 w-40" />
        <Skeleton className="h-[40svh] w-full" />
      </PageSkeleton>
    </>
  );
}
