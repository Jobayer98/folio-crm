import { auditLogs } from "@folio/database/schema/audit";
import { deleteWorkspaceRows, type ErasurePurger } from "../platform/public.js";

/** The one way entries leave the log: with their workspace. Tenancy registers it, as Audit has no module of its own. */
export const auditErasure: ErasurePurger = {
  name: "audit.workspace",
  purge: (tx, workspaceId, limit) => deleteWorkspaceRows(tx, [auditLogs], workspaceId, limit),
};
