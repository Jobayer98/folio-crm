"use client";
import { PageHeader } from "../../components/ui";
import { Page } from "../shell/public";
import { AccessTable } from "./access-table";
import { SupportTabs } from "./support-tabs";

/** Every request to look inside a business, and what became of it. */
export function AccessRequestsPage() {
  return (
    <Page title="Access requests" permission="support.view" parent={{ label: "Customer Support", href: "/support" }}>
      <PageHeader title="Access requests" description="Looks inside a business that one of its Owners has to approve. They only read, and end by themselves." />
      <SupportTabs current="/support/access" />
      <AccessTable />
    </Page>
  );
}
