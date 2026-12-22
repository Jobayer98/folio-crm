"use client";
import { usePathname } from "next/navigation";
import type { ComponentType } from "react";
import { TextSkeleton } from "../../components/shared/skeletons";
import CompanyLoading from "./[workspaceId]/companies/[companyId]/loading";
import CompaniesLoading from "./[workspaceId]/companies/(list)/loading";
import ContactLoading from "./[workspaceId]/contacts/[contactId]/loading";
import ContactsLoading from "./[workspaceId]/contacts/(list)/loading";
import DealLoading from "./[workspaceId]/deals/[dealId]/loading";
import DealsLoading from "./[workspaceId]/deals/(list)/loading";
import LeadLoading from "./[workspaceId]/leads/[leadId]/loading";
import LeadsLoading from "./[workspaceId]/leads/(list)/loading";
import HomeLoading from "./[workspaceId]/loading";
import GeneralLoading from "./[workspaceId]/settings/loading";
import MembersLoading from "./[workspaceId]/settings/members/loading";
import PipelinesLoading from "./[workspaceId]/settings/pipelines/loading";
import RolesLoading from "./[workspaceId]/settings/roles/loading";
import TeamsLoading from "./[workspaceId]/settings/teams/loading";

const records: Record<string, { list: ComponentType; one: ComponentType }> = {
  companies: { list: CompaniesLoading, one: CompanyLoading },
  contacts: { list: ContactsLoading, one: ContactLoading },
  leads: { list: LeadsLoading, one: LeadLoading },
  deals: { list: DealsLoading, one: DealLoading },
};
const settings: Record<string, ComponentType> = { members: MembersLoading, roles: RolesLoading, teams: TeamsLoading, pipelines: PipelinesLoading };

/** The placeholder of whichever workspace page the address asks for, shown while the session is checked. */
export function RouteSkeleton() {
  // "/w/{workspace}/{section}/{record or settings tab}"
  const [, , , section = "", child] = usePathname().split("/");
  if (section === "settings") {
    const Page = (child && settings[child]) || GeneralLoading;
    return (
      <>
        <div className="mb-6 grid max-w-work gap-4">
          <TextSkeleton line="h-7" className="w-28" />
          <div className="flex gap-6 border-b border-border-subtle pb-3">
            {["General", "Members", "Roles & permissions", "Teams", "Pipelines"].map((label) => (
              <span key={label} className="text-sm font-medium text-ink-muted">
                {label}
              </span>
            ))}
          </div>
        </div>
        <Page />
      </>
    );
  }
  const record = records[section];
  const Page = record ? (child ? record.one : record.list) : HomeLoading;
  return <Page />;
}
