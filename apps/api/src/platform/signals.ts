import { type BeforeApplicationShutdown, Inject, Injectable, type OnApplicationShutdown } from "@nestjs/common";
import type { Redis } from "ioredis";
import { Database } from "./database.js";
import { apiError } from "./errors.js";
import { log } from "./log.js";
import { RedisConnection } from "./redis.js";

/** What a signal can be about. A signal names a topic and IDs, never record content (BR-PLT-015). */
export const signalTopics = ["notifications", "conversation", "import", "export"] as const;
export type SignalTopic = (typeof signalTopics)[number];
export interface Signal {
  topic: SignalTopic;
  ids?: readonly string[];
}

const CHANNEL = "folio:signals";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A signal names at most this many IDs; a wider change sends the topic alone and the client refetches it whole. */
const MAX_IDS = 100;

/** BR-PLT-016 limits. */
export const STREAMS_PER_MEMBER = 3;
export const STREAMS_PER_PROCESS = 1000;

interface Message {
  workspaceId: string;
  recipients: string[];
  topic: SignalTopic;
  ids: string[];
}

/** Checks a message from the channel: anything malformed is dropped, so a bad publisher cannot reach a stream. */
function parse(raw: string): Message | null {
  try {
    const value = JSON.parse(raw) as Partial<Message>;
    if (typeof value.workspaceId !== "string" || !uuid.test(value.workspaceId)) return null;
    if (!Array.isArray(value.recipients) || !value.recipients.every((id) => typeof id === "string" && uuid.test(id))) return null;
    if (!signalTopics.includes(value.topic as SignalTopic)) return null;
    const ids = value.ids ?? [];
    if (!Array.isArray(ids) || ids.length > MAX_IDS || !ids.every((id) => typeof id === "string" && uuid.test(id))) return null;
    return { workspaceId: value.workspaceId.toLowerCase(), recipients: value.recipients.map((id) => id.toLowerCase()), topic: value.topic as SignalTopic, ids };
  } catch {
    return null;
  }
}

/**
 * Publishes signals (Platform §20). `publish` must run inside the unit of work whose change the signal announces: the
 * message goes to Redis only after that unit commits, and a failure to send is logged, never raised, because a missed
 * signal loses nothing (BR-PLT-015).
 */
@Injectable()
export class Signals {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(RedisConnection) private readonly redis: RedisConnection,
  ) {}

  publish(workspaceId: string, membershipIds: readonly string[], signal: Signal): void {
    if (membershipIds.length === 0) return;
    const ids = signal.ids && signal.ids.length <= MAX_IDS ? [...signal.ids] : [];
    const message = JSON.stringify({ workspaceId, recipients: [...new Set(membershipIds)], topic: signal.topic, ids });
    if (!parse(message)) throw new Error("A signal names a workspace, members and a topic by ID only.");
    this.database.afterCommit(() => {
      // Not awaited: the caller's response never waits for Redis.
      this.redis.client.publish(CHANNEL, message).catch(() => log.warn("A signal could not be published.", { errorCode: "SIGNAL_NOT_SENT" }));
    });
  }
}

/** Where a stream writes: the HTTP response, as an interface so the hub never sees request objects. */
export interface SignalSink {
  write(chunk: string): void;
  end(): void;
}

export interface StreamOptions {
  workspaceId: string;
  membershipId: string;
  sink: SignalSink;
  /** The client reconnected after a gap (`Last-Event-ID`): it is told to refetch, as signals may have been missed. */
  resumed: boolean;
  /** Whether the caller is still an active member with a valid session; checked every `timing.checkMs`. */
  stillAllowed: () => Promise<boolean>;
}

interface Stream extends StreamOptions {
  key: string;
  timers: NodeJS.Timeout[];
  closed: boolean;
}

/**
 * The open signal streams of this process (BR-PLT-016): at most `STREAMS_PER_MEMBER` per member and workspace (the
 * oldest closes), `STREAMS_PER_PROCESS` in all (503); a heartbeat comment, a membership check and a maximum lifetime per
 * stream. One Redis subscription per process delivers each signal to the named members' streams only. After the
 * subscription reconnects every stream is told to refetch.
 */
@Injectable()
export class SignalHub implements BeforeApplicationShutdown, OnApplicationShutdown {
  /** Intervals, adjustable in tests. */
  readonly timing = { heartbeatMs: 25_000, checkMs: 5 * 60_000, lifetimeMs: 30 * 60_000 };
  private readonly streams = new Map<string, Stream[]>();
  private subscriber?: Redis;
  private sequence = 0;
  private count = 0;

  constructor(@Inject(RedisConnection) private readonly redis: RedisConnection) {}

  /** Opens a stream; the caller has already authenticated the member. 503 when this process holds the most it can. */
  open(options: StreamOptions): () => void {
    if (this.count >= STREAMS_PER_PROCESS) throw apiError(503, "UNAVAILABLE", "Live updates are busy. The page refreshes on its own.");
    this.subscribe();
    const key = `${options.workspaceId}:${options.membershipId}`;
    const stream: Stream = { ...options, key, timers: [], closed: false };
    // `close` replaces the member's list, so it is read again after each one.
    for (let list = this.streams.get(key) ?? []; list.length >= STREAMS_PER_MEMBER; list = this.streams.get(key) ?? []) {
      this.close(list[0] as Stream);
    }
    this.streams.set(key, [...(this.streams.get(key) ?? []), stream]);
    this.count += 1;

    // The client waits 5 s before reconnecting; a resumed one refetches what it shows.
    this.write(stream, `retry: 5000\n: open\n\n`);
    if (options.resumed) this.write(stream, `id: ${++this.sequence}\nevent: resync\ndata: {}\n\n`);
    stream.timers.push(
      setInterval(() => this.write(stream, ": heartbeat\n\n"), this.timing.heartbeatMs),
      setInterval(() => void this.check(stream), this.timing.checkMs),
      setTimeout(() => this.close(stream), this.timing.lifetimeMs),
    );
    for (const timer of stream.timers) timer.unref();
    return () => this.close(stream);
  }

  /** How many streams this process holds, for the gauges and tests. */
  get size() {
    return this.count;
  }

  /** Delivers one message to the named members' streams in its workspace. */
  deliver(raw: string) {
    const message = parse(raw);
    if (!message) return;
    const frame = `id: ${++this.sequence}\nevent: signal\ndata: ${JSON.stringify({ topic: message.topic, ids: message.ids })}\n\n`;
    for (const membershipId of message.recipients) {
      for (const stream of this.streams.get(`${message.workspaceId}:${membershipId}`) ?? []) this.write(stream, frame);
    }
  }

  /** Streams end before the HTTP server closes, which otherwise waits for them. */
  beforeApplicationShutdown() {
    for (const list of [...this.streams.values()]) for (const stream of [...list]) this.close(stream);
  }

  onApplicationShutdown() {
    this.subscriber?.disconnect();
  }

  private subscribe() {
    if (this.subscriber) return;
    const subscriber = this.redis.client.duplicate({ commandTimeout: undefined, maxRetriesPerRequest: null });
    this.subscriber = subscriber;
    subscriber.on("error", () => {});
    subscriber.on("message", (_channel: string, raw: string) => this.deliver(raw));
    let ready = false;
    subscriber.on("ready", () => {
      // After a reconnect, signals sent while away are lost: every stream refetches instead.
      if (ready) this.resyncAll();
      ready = true;
    });
    subscriber.subscribe(CHANNEL).catch(() => log.warn("The signal subscription failed; it retries with the connection.", { errorCode: "SIGNAL_SUBSCRIBE" }));
  }

  private resyncAll() {
    const frame = `id: ${++this.sequence}\nevent: resync\ndata: {}\n\n`;
    for (const list of this.streams.values()) for (const stream of list) this.write(stream, frame);
  }

  private async check(stream: Stream) {
    const allowed = await stream.stillAllowed().catch(() => true); // An unanswered check is not proof of removal.
    if (!allowed) this.close(stream);
  }

  private write(stream: Stream, chunk: string) {
    if (stream.closed) return;
    try {
      stream.sink.write(chunk);
    } catch {
      this.close(stream);
    }
  }

  private close(stream: Stream) {
    if (stream.closed) return;
    stream.closed = true;
    for (const timer of stream.timers) clearTimeout(timer);
    const list = this.streams.get(stream.key) ?? [];
    const rest = list.filter((s) => s !== stream);
    if (rest.length) this.streams.set(stream.key, rest);
    else this.streams.delete(stream.key);
    this.count -= 1;
    try {
      stream.sink.end();
    } catch {
      // The connection is already gone.
    }
  }
}
