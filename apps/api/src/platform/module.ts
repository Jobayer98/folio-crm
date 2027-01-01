import { Global, Module } from "@nestjs/common";
import { Entitlements } from "./entitlements.js";
import { ErasureDatabase, WorkspaceErasure } from "./erasure.js";
import { EventConsumer } from "./consumer.js";
import { Database } from "./database.js";
import { EventHandlers } from "./events.js";
import { FeatureAccess } from "./feature-access.js";
import { ServiceGauges } from "./gauges.js";
import { Jobs } from "./jobs.js";
import { MailSender } from "./mail.js";
import { InboundLedger } from "./inbound.js";
import { Participants } from "./participants.js";
import { PublicEndpointGuard } from "./public-endpoint.js";
import { BlobStore, LocalBlobStore } from "./blobs.js";
import { SafeHttp } from "./safe-http.js";
import { SecretVault } from "./vault.js";
import { PlatformSettings } from "./platform-settings.js";
import { ProviderSettings } from "./provider-settings.js";
import { Purges } from "./purges.js";
import { JobQueues } from "./queues.js";
import { RateLimiter } from "./rate-limit.js";
import { RedisConnection } from "./redis.js";
import { OperatorDatabase } from "./operator-database.js";
import { OutboxRelay, RelayDatabase } from "./relay.js";
import { WorkerRuntime } from "./runtime.js";
import { DeliveryLog } from "./delivery-log.js";
import { HealthMonitor } from "./health-monitor.js";
import { HealthRecords } from "./health-records.js";
import { JobBoard } from "./job-board.js";
import { SignalHub, Signals } from "./signals.js";
import { SystemEmails } from "./system-emails.js";

const services = [
  Database, RedisConnection, RateLimiter, PlatformSettings, MailSender, EventHandlers, Jobs, JobQueues, EventConsumer, RelayDatabase, OutboxRelay, Participants, Entitlements, FeatureAccess, ProviderSettings, SystemEmails, Purges, ErasureDatabase, WorkspaceErasure, OperatorDatabase, InboundLedger, PublicEndpointGuard, SecretVault, SafeHttp, WorkerRuntime, ServiceGauges, Signals, SignalHub, JobBoard, HealthMonitor, HealthRecords, DeliveryLog,
];

/**
 * Process-wide technical services. Global so every context injects the same pool and client. Connections open on first
 * use: an API process never opens the relay's, and `WorkerRuntime` does nothing until the worker starts it.
 */
@Global()
@Module({
  providers: [...services, { provide: BlobStore, useClass: LocalBlobStore }],
  exports: [...services, BlobStore],
})
export class PlatformModule {}
