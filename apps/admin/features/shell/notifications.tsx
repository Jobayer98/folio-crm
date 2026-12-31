"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { LucideIcon } from "lucide-react";
import { Ban, Bell, Building2, CalendarRange, CircleCheck, CreditCard, Cpu, KeyRound, LifeBuoy, Scale, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { Popover } from "radix-ui";
import { useState } from "react";
import { useToast } from "../../components/overlays";
import { Button, ErrorState, Icon, Loading, Skeleton, State } from "../../components/ui";
import { type Schema, api, failureText } from "../../lib/api";
import { date, number, relative } from "../../lib/format";
import { type Session, useSession } from "./session";

type Notice = Schema["OperatorNotice"];
type Answer = Schema["OperatorNoticesResponse"];
const queryKey = ["notifications"];

const kinds: Record<Notice["kind"], { title: string; icon: LucideIcon; tone?: "danger" | "warning" }> = {
  NEW_BUSINESS: { title: "New business", icon: Building2 },
  PAYMENT_FAILED: { title: "Payment failed", icon: CreditCard, tone: "warning" },
  BUSINESS_SUSPENDED: { title: "Business suspended", icon: Ban, tone: "danger" },
  BUSINESS_REACTIVATED: { title: "Business reactivated", icon: CircleCheck },
  INCIDENT: { title: "Incident", icon: TriangleAlert, tone: "danger" },
  DEAD_JOB: { title: "Dead background job", icon: Cpu, tone: "danger" },
  WEEKLY_SUMMARY: { title: "Weekly summary", icon: CalendarRange },
  UNASSIGNED_TICKET: { title: "New ticket, not assigned yet", icon: LifeBuoy },
  DISPUTE: { title: "Disputed payment, answer needed", icon: Scale, tone: "warning" },
  DISPUTE_DUE: { title: "Dispute still unanswered, little time left", icon: Scale, tone: "danger" },
  ACCESS_DECISION: { title: "An Owner answered your access request", icon: KeyRound },
};

/** What the notice is about and where that can be seen; without an address there is nothing left to see, or no right to. */
function about({ kind, target, label }: Notice, can: Session["can"]): { text: string; href?: string } {
  if (kind === "INCIDENT") return { text: label ?? "The incident is gone", ...(label && target && { href: `/health?incident=${target}` }) };
  if (kind === "DEAD_JOB") return { text: label ?? "", href: `/jobs?status=dead&search=${encodeURIComponent(label ?? "")}` };
  if (kind === "WEEKLY_SUMMARY" && label) {
    const last = new Date(Date.parse(label) + 6 * 86_400_000).toISOString().slice(0, 10);
    return { text: `${date(label)} to ${date(last)}`, href: `/overview?date=custom&from=${label}&to=${last}` };
  }
  if (kind === "UNASSIGNED_TICKET") return { text: label ?? "A business that was erased since", ...(label && target && { href: `/support/${target}` }) };
  if (kind === "ACCESS_DECISION") return { text: label ?? "A business that was erased since", ...(label && target && { href: `/support/access/${target}` }) };
  if (kind === "DISPUTE" || kind === "DISPUTE_DUE") return { text: label ?? "A business that was erased since", ...(label && { href: target ? `/billing/invoices/${target}` : "/billing?status=DISPUTED" }) };
  return { text: label ?? "A business that was erased since", ...(label && target && can("businesses.view") && { href: `/businesses/${target}` }) };
}

export function Notifications() {
  const [open, setOpen] = useState(false);
  const query = useQuery({ queryKey, queryFn: ({ signal }) => api<Answer>("GET", "notifications", { signal }), refetchInterval: 60_000 });
  const unread = query.data?.data.unread ?? 0;
  const change = (next: boolean) => {
    if (next && query.isStale) void query.refetch();
    setOpen(next);
  };
  return (
    <Popover.Root open={open} onOpenChange={change}>
      <Popover.Trigger asChild>
        <button type="button" className="btn btn-ghost btn-icon bell" aria-label={unread ? `Notifications, ${number(unread)} unread` : "Notifications"}>
          <Icon of={Bell} />
          {unread > 0 && (
            <span className="badge-dot" aria-hidden="true">
              {unread > 99 ? "99+" : unread}
            </span>
          )}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="menu popover" align="end" sideOffset={4} collisionPadding={8} aria-label="Notifications">
          <NoticeList query={query} close={() => setOpen(false)} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function NoticeList({ query, close }: { query: ReturnType<typeof useQuery<Answer>>; close: () => void }) {
  const { can } = useSession();
  const client = useQueryClient();
  const toast = useToast();
  const answer = query.data?.data;
  const read = useMutation({
    mutationFn: (which: Schema["OperatorNoticesReadInput"]) => api("POST", "notifications/read", { body: which }),
    onMutate: async ({ id }) => {
      await client.cancelQueries({ queryKey });
      const before = client.getQueryData<Answer>(queryKey);
      const readAt = new Date().toISOString();
      if (before) {
        const items = before.data.items.map((item) => (item.readAt || (id && item.id !== id) ? item : { ...item, readAt }));
        client.setQueryData<Answer>(queryKey, { data: { unread: id ? Math.max(0, before.data.unread - 1) : 0, items } });
      }
      return { before };
    },
    onError: (error, _which, context) => {
      client.setQueryData(queryKey, context?.before);
      toast("Not marked as read", { tone: "danger", detail: failureText(error) });
    },
    onSettled: () => client.invalidateQueries({ queryKey }),
  });
  const newest = answer?.items[0];
  const choose = (notice: Notice) => !notice.readAt && read.mutate({ id: notice.id });
  return (
    <>
      <div className="panel-head">
        <h2>Notifications</h2>
        <Button variant="link" small disabled={!answer?.unread} onClick={() => newest && read.mutate({ until: newest.createdAt })}>
          Mark all as read
        </Button>
      </div>
      {!answer && query.isError ? (
        <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />
      ) : !answer ? (
        <div className="panel-body">
          <Loading>
            {[70, 55, 64].map((width) => (
              <Skeleton key={width} width={`${width}%`} height={32} />
            ))}
          </Loading>
        </div>
      ) : answer.items.length === 0 ? (
        <State icon={Bell} title="No notifications">
          What needs you appears here.
        </State>
      ) : (
        <ul>
          {answer.items.map((notice) => {
            const { title, icon, tone } = kinds[notice.kind];
            const { text, href } = about(notice, can);
            const body = (
              <>
                <span className="icon" data-tone={tone}>
                  <Icon of={icon} />
                </span>
                <span className="grow">
                  <span className="medium">
                    {title}
                    {!notice.readAt && <span className="sr-only"> (unread)</span>}
                  </span>
                  <br />
                  <span className="small secondary">{text}</span>
                  <br />
                  <span className="xsmall muted">{relative(notice.createdAt)}</span>
                </span>
              </>
            );
            return (
              <li key={notice.id}>
                {href ? (
                  <Link
                    className="notif"
                    data-unread={!notice.readAt}
                    href={href}
                    onClick={() => {
                      choose(notice);
                      close();
                    }}
                  >
                    {body}
                  </Link>
                ) : (
                  <button type="button" className="notif" data-unread={!notice.readAt} onClick={() => choose(notice)}>
                    {body}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
