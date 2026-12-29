"use client";
import Link from "next/link";
import { ErrorState, Loading, PageHeader, RefreshFailure, Skeleton, Titled } from "../../components/ui";
import { date } from "../../lib/format";
import { Page } from "../shell/public";
import { type Email, EmailBadge, categoryNames, useEmails, versionName } from "./data";

/** The emails Folio sends to customers on its own behalf. */
export function EmailsPage() {
  return (
    <Page title="System Email Templates" permission="content.view">
      <Emails />
    </Page>
  );
}

function Emails() {
  const query = useEmails();
  const emails = query.data;
  return (
    <>
      <PageHeader title="System Email Templates" description="The emails Folio sends to customers on its own behalf. Businesses cannot change them." />
      {emails ? (
        <>
          {query.isError && <RefreshFailure what="The emails" error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}
          <Table emails={emails} />
        </>
      ) : (
        <div className="panel">
          {query.isError ? (
            <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />
          ) : (
            <div className="panel-body">
              <Loading label="Loading emails">
                {["a", "b", "c", "d", "e", "f"].map((line) => (
                  <Skeleton key={line} height={28} />
                ))}
              </Loading>
            </div>
          )}
        </div>
      )}
    </>
  );
}

const none = <span className="muted">—</span>;
const order = Object.keys(categoryNames);
const Table = ({ emails }: { emails: readonly Email[] }) => (
  <section className="panel" aria-label="System emails">
    <div className="panel-body flush">
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a table that scrolls sideways must be reachable by keyboard. */}
      <section className="table-wrap" aria-label="Table of system emails" tabIndex={0}>
        <table className="table stack-table">
          <thead>
            <tr>
              <th scope="col">Email</th>
              <th scope="col">Category</th>
              <th scope="col">Status</th>
              <th scope="col">Text in use</th>
              <th scope="col">Published</th>
              <th scope="col">By</th>
            </tr>
          </thead>
          <tbody>
            {emails
              .toSorted((a, b) => order.indexOf(a.category) - order.indexOf(b.category) || a.name.localeCompare(b.name))
              .map((email) => (
                <tr key={email.key}>
                  <td className="cell-primary cell-text">
                    <Link href={`/emails/${email.key}`}>
                      <Titled plain title={email.name} detail={email.subject} />
                    </Link>
                  </td>
                  <td data-label="Category">{categoryNames[email.category]}</td>
                  <td data-label="Status">
                    <EmailBadge {...email} />
                  </td>
                  <td data-label="Text in use">
                    <span className="nowrap">{versionName(email.usable ? email.publishedNumber : 0)}</span>
                  </td>
                  <td data-label="Published">{email.publishedAt ? <span className="nowrap">{date(email.publishedAt)}</span> : none}</td>
                  <td data-label="By">{email.publishedBy ?? none}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </section>
    </div>
  </section>
);
