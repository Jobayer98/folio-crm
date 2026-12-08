// Platform's public interface (Platform specification §H). Contexts import only from here (D14).
export { Database, type RunOptions, type Transaction, type TransactionContext } from "./database.js";
export { ApiError, ApiErrorDetail, apiError, notFound, unavailable } from "./errors.js";
export { commandOperation, errors, invalid, noBody, noQuery, pathId, readOperation, uuidParam } from "./http.js";
export { MailFailed, MailSender, type MailMessage } from "./mail.js";
export { idempotent, idempotencyKeyRequired, type IdempotencyScope, type IdempotentResult } from "./idempotency.js";
export { RateLimiter, type LimitRule } from "./rate-limit.js";
export { RedisConnection } from "./redis.js";
export { outbox, type OutboxEvent } from "./outbox.js";
export { assignRequestId, currentRequestId, errorReference } from "./request-context.js";
