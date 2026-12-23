import type { ReactNode } from "react";
import { cn } from "../../lib/cn";
import { LoadingStatus } from "./loading-status";
import { PageHeader } from "./page-header";
import { BackSkeleton, ButtonSkeleton, ListToolbarSkeleton, TableSkeleton, type ListShape } from "./skeletons";

// Route-level loading content (`loading.tsx` and the pages' Suspense fallbacks): what replaces the page area at once
// when a link is followed, while the next page's code and payload arrive. The shell around it (sidebar, header,
// settings tabs) stays mounted. The page then shows its own data placeholder. Never used for data loading inside a page.

/** The frame of a route placeholder: busy, and announced once. */
export function PageSkeleton({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("grid min-w-0 grid-cols-1 gap-6", className)} aria-busy="true">
      <LoadingStatus label="Loading page" />
      {children}
    </div>
  );
}

/** A list page: its real title, then its filters and table as they will appear. */
export function ListPageSkeleton({ title, description, chips, search, filters, plain, table }: ListShape) {
  return (
    <PageSkeleton>
      <PageHeader
        title={title}
        description={description}
        actions={
          <div aria-hidden="true">
            <ButtonSkeleton primary className="w-fit min-w-32" />
          </div>
        }
      />
      <ListToolbarSkeleton shape={{ chips, search, filters, plain }} />
      <TableSkeleton {...table} />
    </PageSkeleton>
  );
}

/** A record page: the way back, then the record's own placeholder. */
export function RecordPageSkeleton({ back, children }: { back: string; children: ReactNode }) {
  return (
    <PageSkeleton className="max-w-record">
      <div aria-hidden="true">
        <BackSkeleton label={back} />
      </div>
      {children}
    </PageSkeleton>
  );
}
