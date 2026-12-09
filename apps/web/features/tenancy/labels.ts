import type { WorkspaceRole } from "@folio/contracts/tenancy";

export const roleLabel: Record<WorkspaceRole, string> = {
  OWNER: "Owner",
  ADMIN: "Admin",
  MANAGER: "Manager",
  REP: "Rep",
};

/** BR-TEN-022: a user may be the active Owner of at most this many workspaces. The server enforces it (403). */
export const ownedWorkspaceCap = 10;
