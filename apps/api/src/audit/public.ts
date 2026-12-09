// Audit's public interface. Writers call `append` inside their own unit of work.
export { append, AuditRejected, type AuditActor, type AuditEntry } from "./append.js";
