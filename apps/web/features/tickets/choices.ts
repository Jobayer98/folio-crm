"use client";
import { useMembers, useMembership, useTeams } from "../tenancy/public";
import type { Ticket } from "./api";

type Choice = { value: string; label: string };
const withCurrent = (choices: Choice[], current: Choice | undefined) => (current && !choices.some((one) => one.value === current.value) ? [current, ...choices] : choices);

/**
 * Who and which team a ticket can go to: the active members, the member themselves first, and the teams. The ticket's own
 * assignee and team stay in the list when they are no longer a choice.
 */
export function usePlaceChoices(workspaceId: string, ticket?: Pick<Ticket, "assignee" | "team">) {
  const me = useMembership(workspaceId).data;
  const members = useMembers(workspaceId);
  const teams = useTeams(workspaceId);
  const active = (members.data?.pages.flatMap((page) => page.data) ?? [])
    .filter((member) => member.status === "ACTIVE")
    .map((member) => ({ value: member.membershipId, label: member.membershipId === me?.membershipId ? `${member.name} (me)` : member.name }))
    .sort((a, b) => Number(b.value === me?.membershipId) - Number(a.value === me?.membershipId) || a.label.localeCompare(b.label, "en", { sensitivity: "base" }));
  return {
    me: me?.membershipId,
    ready: Boolean(members.data && teams.data),
    failed: Boolean((members.error && !members.data) || (teams.error && !teams.data)),
    assignees: withCurrent(active, ticket?.assignee ? { value: ticket.assignee.membershipId, label: ticket.assignee.name } : undefined),
    teams: withCurrent(
      (teams.data ?? []).map((team) => ({ value: team.teamId, label: team.name })),
      ticket?.team ? { value: ticket.team.id, label: ticket.team.name } : undefined,
    ),
  };
}
