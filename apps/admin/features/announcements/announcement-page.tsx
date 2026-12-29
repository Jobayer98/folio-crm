"use client";
import { Archive, CalendarClock, Pencil, Rocket } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ChangeHistory } from "../../components/feature-access";
import { Button, ErrorState, KeyValues, LinkButton, NotFoundState, PageHeader, Panel, RefreshFailure } from "../../components/ui";
import { isMissing } from "../../lib/api";
import { dateTime } from "../../lib/format";
import { Page, PageSkeleton, useSession } from "../shell/public";
import { canEdit, isForLater, useAnnouncementActions } from "./actions";
import { type AnnouncementDetail, Banner, PriorityBadge, StatusBadge, businessesText, useAnnouncement } from "./data";

/** One announcement: how it looks, who sees it and when, and what was done to it. */
export function AnnouncementPage() {
  const { announcementId } = useParams<{ announcementId: string }>();
  const { can } = useSession();
  const query = useAnnouncement(announcementId, can("content.view"));
  const announcement = query.data;
  return (
    <Page title={announcement?.title ?? "Announcement"} permission="content.view" parent={{ label: "Announcements", href: "/announcements" }}>
      {announcement ? (
        <>
          {query.isError && <RefreshFailure what="This announcement" error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}
          <Details announcement={announcement} />
        </>
      ) : query.isError ? (
        <div className="panel">
          {isMissing(query.error) ? <NotFoundState what="Announcement" back="/announcements" backLabel="Back to announcements" /> : <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}
        </div>
      ) : (
        <PageSkeleton />
      )}
    </Page>
  );
}

function Details({ announcement }: { announcement: AnnouncementDetail }) {
  const { manage, ask, dialog } = useAnnouncementActions();
  const { id, title, status, priority, startsAt, endsAt, reach, createdBy, createdAt, history } = announcement;
  const later = isForLater(announcement);
  return (
    <>
      <PageHeader
        title={title}
        badges={<StatusBadge {...announcement} />}
        actions={
          manage &&
          status !== "ARCHIVED" && (
            <>
              <Button icon={Archive} variant="danger-soft" onClick={() => ask("archive", announcement)}>
                Archive
              </Button>
              {canEdit(announcement) && (
                <>
                  <LinkButton icon={Pencil} href={`/announcements/${id}/edit`}>
                    Edit
                  </LinkButton>
                  <Button icon={later ? CalendarClock : Rocket} variant="primary" onClick={() => ask("publish", announcement)}>
                    {later ? "Schedule" : "Publish now"}
                  </Button>
                </>
              )}
            </>
          )
        }
      />
      <div className="grid cols-main align-start">
        <div className="stack">
          <Panel title="Preview" description="As members see it above a page">
            <Banner {...announcement} />
          </Panel>
          <Panel title="Change history">
            <ChangeHistory entries={history} empty="Nothing was done yet." />
          </Panel>
        </div>
        <Panel title="Delivery">
          <KeyValues
            pairs={[
              ["Priority", <PriorityBadge key="priority" priority={priority} />],
              ["Audience", <Audience key="audience" {...announcement} />],
              ["Reach", `${businessesText(reach)}, counted now`],
              ["From", startsAt ? dateTime(startsAt) : "When it is published"],
              ["Until", endsAt ? dateTime(endsAt) : "Archived"],
              ["Written by", createdBy],
              ["Written on", dateTime(createdAt)],
            ]}
          />
        </Panel>
      </div>
      {dialog}
    </>
  );
}

function Audience({ audience, targets }: Pick<AnnouncementDetail, "audience" | "targets">) {
  const { can } = useSession();
  if (audience === "ALL") return "All businesses";
  const base = audience === "PLANS" ? (can("plans.view") ? "/plans/" : null) : can("businesses.view") ? "/businesses/" : null;
  const gone = targets.filter(({ name }) => name === null).length;
  return (
    <span className="row-wrap">
      {targets.map(({ id, name }) => name !== null && (base ? <Link key={id} href={`${base}${id}`}>{name}</Link> : <span key={id}>{name}</span>))}
      {gone > 0 && <span className="muted">{gone} no longer there</span>}
    </span>
  );
}
