// Audit's public interface. Writers call `append` inside their own unit of work.
export { append, AuditRejected, type AuditActor, type AuditEntry } from "./append.js";
// Reading the log. The caller checks the permission first; Tenancy serves the route.
export { lastMemberEntryAt, listEntries, type AuditFilter, type AuditPosition } from "./list.js";
export { auditErasure } from "./erasure.js";
