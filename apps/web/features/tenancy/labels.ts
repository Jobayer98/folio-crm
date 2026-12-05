import type { WorkspaceRole } from "@folio/contracts/tenancy";

export const roleLabel: Record<WorkspaceRole, string> = {
  OWNER: "Owner",
  ADMIN: "Admin",
  MANAGER: "Manager",
  REP: "Rep",
};
