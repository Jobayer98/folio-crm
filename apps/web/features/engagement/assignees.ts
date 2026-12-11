"use client";
import { useMemo } from "react";
import { roleLabel, useMembers, useMembership, useTeams } from "../tenancy/public";

export interface AssigneeOption {
  value: string;
  label: string;
}

/**
 * Members the caller may assign a task to (BR-ENG-013). A convenience only: the server checks every choice, and also
 * that the assignee can see the task's record. Owner and Admin: every active member; Manager: themselves plus active
 * members of the teams they manage; Rep: themselves only.
 */
export function useAssigneeOptions(workspaceId: string) {
  const membership = useMembership(workspaceId);
  const members = useMembers(workspaceId);
  const teams = useTeams(workspaceId);
  const me = membership.data;
  return useMemo(() => {
    if (!me) return { ready: false, me, options: [] as AssigneeOption[] };
    const active = (members.data?.pages ?? []).flatMap((page) => page.data).filter((m) => m.status === "ACTIVE");
    let allowed: Set<string> | undefined;
    if (me.role === "MANAGER") {
      allowed = new Set([me.membershipId]);
      for (const team of teams.data ?? []) {
        if (!team.members.some((m) => m.membershipId === me.membershipId && m.isManager)) continue;
        for (const m of team.members) allowed.add(m.membershipId);
      }
    } else if (me.role === "REP") {
      allowed = new Set([me.membershipId]);
    }
    const options = active
      .filter((m) => !allowed || allowed.has(m.membershipId))
      .map((m) => ({
        value: m.membershipId,
        label: `${m.name}${m.membershipId === me.membershipId ? " (you)" : ""} · ${roleLabel[m.role]}`,
      }))
      .sort((a, b) => a.label.localeCompare(b.label, "en", { sensitivity: "base" }));
    return { ready: Boolean(members.data && (me.role !== "MANAGER" || teams.data)), me, options };
  }, [me, members.data, teams.data]);
}
