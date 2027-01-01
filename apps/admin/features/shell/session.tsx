"use client";
import type { OperatorPermission } from "@folio/contracts/operator-console";
import { useQuery } from "@tanstack/react-query";
import { ShieldX } from "lucide-react";
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from "react";
import { DeniedState, ErrorState, Loading, Skeleton, State } from "../../components/ui";
import { ApiFailure, type Schema, api } from "../../lib/api";
import { home } from "./navigation";

export interface Session {
  me: Schema["OperatorMe"];
  /** Decides what is shown. The server decides again what is allowed. */
  can: (permission: OperatorPermission) => boolean;
}
const SessionContext = createContext<Session | null>(null);
export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error("This part of a page needs a signed-in operator.");
  return session;
}

/** Reads who is signed in before anything of the page is asked for. */
export function SessionProvider({ children }: { children: ReactNode }) {
  // Read again on coming back to the window: another operator may have changed this one's role meanwhile.
  const query = useQuery({ queryKey: ["me"], queryFn: ({ signal }) => api<Schema["OperatorMeResponse"]>("GET", "me", { signal }), refetchOnWindowFocus: "always" });
  const me = query.data?.data;
  const session = useMemo(() => {
    if (!me) return null;
    const held = new Set<string>(me.permissions);
    return { me, can: (permission: OperatorPermission) => held.has(permission) };
  }, [me]);
  if (session) return <SessionContext value={session}>{children}</SessionContext>;
  if (query.isError) {
    return (
      <main className="page">
        <div className="panel">
          {query.error instanceof ApiFailure && query.error.code === "NETWORK_NOT_ALLOWED" ? (
            <State icon={ShieldX} title="Access denied" alert>
              {query.error.message}
            </State>
          ) : (
            <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />
          )}
        </div>
      </main>
    );
  }
  return (
    <div className="shell">
      <div className="sidebar" />
      <div className="main-col">
        <div className="topbar" />
        <main className="page">
          <PageSkeleton />
        </main>
      </div>
    </div>
  );
}

/** Shaped like a list page, so that nothing jumps when it arrives. */
export const PageSkeleton = () => (
  <Loading>
    <div className="stack-sm">
      <Skeleton width={180} height={20} />
      <Skeleton width={320} />
    </div>
    <div className="panel">
      <div className="panel-body stack">
        {[52, 41, 58, 47, 36, 55, 44, 50].map((width) => (
          <Skeleton key={width} width={`${width}%`} height={14} />
        ))}
      </div>
    </div>
  </Loading>
);

export interface PageInfo {
  title: string;
  crumbs: ReadonlyArray<{ label: string; href?: string }>;
}
const PageContext = createContext<{ page: PageInfo; setPage: (page: PageInfo) => void }>({ page: { title: "", crumbs: [] }, setPage: () => {} });
export function PageInfoProvider({ children }: { children: ReactNode }) {
  const [page, setPage] = useState<PageInfo>({ title: "", crumbs: [] });
  const value = useMemo(() => ({ page, setPage }), [page]);
  return <PageContext value={value}>{children}</PageContext>;
}
export const usePageInfo = () => useContext(PageContext).page;

/**
 * One page of the console: its name in the tab and the bar above, and its content only for those who may see it. The
 * content asks the server for nothing when the permission is missing.
 */
export function Page({ title, parent, permission, children }: { title: string; parent?: { label: string; href: string }; permission?: OperatorPermission; children: ReactNode }) {
  const { setPage } = useContext(PageContext);
  const { me, can } = useSession();
  const { label, href } = parent ?? {};
  useEffect(() => {
    setPage({ title, crumbs: [...(label && href ? [{ label, href }] : []), { label: title }] });
  }, [setPage, title, label, href]);
  return (
    <>
      <title>{`${title} · Folio Platform Admin`}</title>
      {permission && !can(permission) ? <DeniedState role={me.role} permission={permission} home={home} /> : children}
    </>
  );
}
