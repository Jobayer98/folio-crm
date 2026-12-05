// Audit's public interface (Audit specification §H). Writers call `append` inside their own unit of work.
export { append, AuditRejected, type AuditActor, type AuditEntry } from "./append.js";
