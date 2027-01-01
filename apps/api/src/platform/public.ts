// Platform's public interface. Contexts import only from here.
export { Database, WorkRefused, type RunOptions, type Transaction, type TransactionContext } from "./database.js";
export { OperatorDatabase } from "./operator-database.js";
export { BrowserProof, secretCookie } from "./browser-proof.js";
export { csvCell, toCsv } from "./csv.js";
export { clientAddress, dropIdleConnections, isPortal, keepIdleConnections, separatePorts, servePortal } from "./portal.js";
export { ApiError, ApiErrorDetail, apiError, notFound, unavailable } from "./errors.js";
export { commandOperation, optionalSessionOperation, publicCommandOperation, errors, invalid, noBody, noQuery, pathId, readOperation, uuidParam } from "./http.js";
export { MailFailed, MailSender, type MailMessage, type MailSettingsChosen } from "./mail.js";
export { mailBody, type MailBlock } from "./mail-content.js";
export { idempotent, idempotencyKeyRequired, type IdempotencyScope, type IdempotentResult } from "./idempotency.js";
export { RateLimiter, type LimitRule } from "./rate-limit.js";
export { RedisConnection } from "./redis.js";
export { guardBodies } from "./body-guard.js";
export { SignalHub, Signals, signalTopics, type Signal, type SignalSink, type SignalTopic } from "./signals.js";
export { earlierEventWaits, eventInstant, outbox, type RecordHandler, type ActorKind, type EventActor, type OutboxEvent } from "./outbox.js";
export { assignRequestId, currentRequestId, describeRequest, errorReference, runAs } from "./request-context.js";
export { EventHandlers, type DeliveryHandler, type EffectHandler, type EventHandler, type StoredEvent, type TaskHandler } from "./events.js";
export { EventConsumer, EventNotFound, clearFailure, type EventJob } from "./consumer.js";
export { EntitlementProviders, type CountedEntitlement, type EntitlementKey, type EntitlementProvider, type MeteredEntitlement } from "./entitlement-provider.js";
export { WorkHolds, type WorkHold, Entitlements, workspaceLocked } from "./entitlements.js";
export { FeatureAccess } from "./feature-access.js";
export { applyFlagChange, createFlag, flagAfter, flagOn, flagPlace, lockFlag, rulesOf, type FlagChange, type FlagEnvironment, type FlagRow } from "./flags.js";
export { findFlag, findFlags, flagTarget, flagTargets, flagsOfModule, flagsPerModule, type FlagOrder, type ListedFlag } from "./flag-register.js";
export {
  closedModules,
  moduleAvailability,
  moduleFacts,
  moduleKeys,
  moduleName,
  moduleStates,
  setModuleAvailability,
  withRequired,
  type Availabilities,
  type ClosedModules,
  type Closure,
  type ModuleKey,
} from "./modules.js";
export { failureCode } from "./failure.js";
export { Jobs, RunLater, type CronJob, type JobHandler, type PeriodicTask } from "./jobs.js";
export { Purges, PurgeParticipants, type Purge } from "./purges.js";
export { ErasurePurgers, ErasureTargets, WorkspaceErasure, deleteWorkspaceRows, type ErasurePurger, type ErasureTarget } from "./erasure.js";
export { readErasureRecords, type ErasureRecord } from "./erasure-ledger-file.js";
export {
  HANDED_OFF,
  InboundLedger,
  InboundRejected,
  InboundSources,
  type InboundDelivery,
  type InboundListItem,
  type InboundOutcome,
  type InboundSource,
  type InboundStatus,
} from "./inbound.js";
export {
  MAX_PUBLIC_BODY,
  PublicEndpoint,
  PublicTargets,
  readCapped,
  type PublicEndpointOptions,
  type PublicRequest,
  type PublicTarget,
  type PublicTargetHandler,
} from "./public-endpoint.js";
export {
  PlatformSettings,
  lockCandidate,
  lockSettings,
  proposeSettings,
  refuseCandidate,
  settingsIn,
  settingsRow,
  storeSettings,
  type SettingsCandidate,
  type SettingsRow,
} from "./platform-settings.js";
export {
  ProviderSettings,
  ProviderTestFailed,
  lastFourOf,
  lockProvider,
  noteProviderTest,
  providerRows,
  serverApp,
  setProviderEnabled,
  storeProviderApp,
  type ProviderApp,
  type ProviderProfile,
  type ProviderRow,
} from "./provider-settings.js";
export {
  SystemEmails,
  defineSystemEmail,
  lockSystemEmail,
  publishSystemEmailText,
  renderSystemEmail,
  showSystemEmail,
  storeSystemEmailDraft,
  systemEmailDraft,
  systemEmailIssues,
  systemEmailRows,
  systemEmailSamples,
  systemEmailVersion,
  systemEmailVersions,
  type SystemEmail,
  type SystemEmailText,
} from "./system-emails.js";
export { PLATFORM_SCOPE, SealedSecretHolders, SecretVault, VaultError, type SealedSecret, type SealedSecretHolder, type SecretBinding } from "./vault.js";
export {
  SafeHttp,
  SafeHttpError,
  hostAllowed,
  isDeniedAddress,
  type ProviderEndpoint,
  type SafeHttpErrorCode,
  type SafeRequest,
  type SafeResponse,
} from "./safe-http.js";
export { BlobError, BlobNotFound, BlobStore, BlobTooLarge, blobKey, blobWorkspace, type BlobKey, type BlobKind } from "./blobs.js";
export { Participants, ParticipantRegistryError, defineKind, type ParticipantKind, type Registration } from "./participants.js";
export {
  ImportParticipants,
  cell,
  createUnlessDuplicate,
  customCells,
  oncePerBatch,
  type ImportActor,
  type ImportEntity,
  type ImportField,
  type ImportGroup,
  type ImportParticipant,
  type ImportPlacement,
  type ImportRow,
} from "./imports.js";
export {
  ExportParticipants,
  exportSelection,
  exportValues,
  type ExportActor,
  type ExportEntity,
  type ExportPage,
  type ExportParticipant,
} from "./exports.js";
export {
  ConditionInvalid,
  MAX_CONDITION_BATCH,
  checkCondition,
  conditionCount,
  conditionCounts,
  conditionMatching,
  conditionMatches,
  conditionOutcomes,
  conditionSelect,
  type ConditionTarget,
} from "./conditions.js";
export { startTracing } from "./trace-export.js";
export { JobBoard, queueNames, type JobRef, type JobView, type LiveJobStatus } from "./job-board.js";
export { HealthMonitor } from "./health-monitor.js";
export { HealthRecords } from "./health-records.js";
export { DeliveryLog, deliveryHealth, type DeliveryFilter } from "./delivery-log.js";
export { JobQueues, type ScheduledJob } from "./queues.js";
export { OutboxRelay, RelayDatabase } from "./relay.js";
export { WorkerRuntime, type RuntimeOptions } from "./runtime.js";
export { log, logTo, nameService, type LogFields } from "./log.js";
export { mailFailures, nameMetrics, reminderLag, serveMetrics } from "./metrics.js";
export { ErrorResponses, frameworkLog, observeRequests } from "./observe.js";
export { ServiceGauges } from "./gauges.js";
export {
  compileQuery,
  describeFields,
  endOfDay,
  parseQuery,
  referencedIds,
  startOfDay,
  textMatch,
  type CompileContext,
  type CompiledQuery,
  type QueryField,
  type SearchHit,
} from "./query.js";
export { NotificationSubjects, type DescribedSubject, type NotificationSubject } from "./notification-subjects.js";
