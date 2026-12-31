import { promises as dns } from "node:dns";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP } from "node:net";
import { Inject, Injectable, Optional } from "@nestjs/common";
import { log } from "./log.js";
import { RedisConnection } from "./redis.js";

/** One provider's API, declared in code by the adapter that calls it. */
export interface ProviderEndpoint {
  provider: string;
  /**
   * Exact hosts; a leading `*.` matches exactly one subdomain level. Never from user input (BR-PLT-009), except a
   * webhook's own address (BR-INT-021): there the check of the resolved address is what keeps private systems out.
   */
  allowedHosts: readonly string[];
  /** Default 1 MiB, at most 25 MiB. */
  maxResponseBytes?: number;
  /** Total time, default 15 s, at most 30 s. */
  timeoutMs?: number;
  followSameHostRedirects?: boolean;
  /** Token bucket per connection: requests per minute. Without it, only a provider's Retry-After pauses calls. */
  ratePerMinute?: number;
  /** The path itself gives access, as in many webhook addresses: the log names the host only. */
  privatePath?: boolean;
}

export interface SafeRequest {
  connectionId?: string;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  url: string;
  headers?: Record<string, string>;
  body?: Buffer | string;
}

export interface SafeResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}

export type SafeHttpErrorCode =
  | "HOST_NOT_ALLOWED"
  | "ADDRESS_DENIED"
  | "TIMEOUT"
  | "RESPONSE_TOO_LARGE"
  | "CIRCUIT_OPEN"
  | "THROTTLED"
  | "UPSTREAM_ERROR";

/** Typed, so adapters map failures without parsing messages. Never carries a URL query, body or header value. */
export class SafeHttpError extends Error {
  constructor(
    readonly code: SafeHttpErrorCode,
    /** For `CIRCUIT_OPEN` and `THROTTLED`: when to try again. These delay a job without counting an attempt. */
    readonly retryAt?: Date,
  ) {
    super(code);
  }
}

/** For tests only: where names resolve, which addresses are refused, which CA and ports a local server needs. */
export interface SafeHttpOverrides {
  resolve?: (host: string) => Promise<Array<{ address: string; family: number }>>;
  denied?: (address: string) => boolean;
  ca?: Buffer | string;
  allowAnyPort?: boolean;
}
export const SAFE_HTTP_OVERRIDES = "folio:safe-http-overrides";

const CONNECT_MS = 5_000;
const DEFAULT_TOTAL_MS = 15_000;
const MAX_TOTAL_MS = 30_000;
const DEFAULT_MAX_BYTES = 1024 * 1024;
const MAX_BYTES = 25 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const BREAKER = { failures: 10, windowMs: 60_000, openMs: 30_000 };
const MAX_PAUSE_MS = 3_600_000;
const HOP_BY_HOP = new Set(["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade", "host"]);

const deniedRanges = (() => {
  const list = new BlockList();
  for (const [net, prefix] of [
    ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
    ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4],
  ] as const) list.addSubnet(net, prefix, "ipv4");
  for (const [net, prefix] of [["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8],
    // Tunnels and local translation, which carry an IPv4 address that the list above would not see.
    ["64:ff9b:1::", 48], ["2001::", 32], ["2002::", 16]] as const) list.addSubnet(net, prefix, "ipv6");
  return list;
})();

/** True for a private, loopback, link-local, multicast or reserved address, including IPv4-mapped and NAT64 forms. */
export function isDeniedAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return deniedRanges.check(address, "ipv4");
  if (family !== 6) return true;
  const lower = address.toLowerCase();
  const embedded = /^(?:::ffff:|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/.exec(lower)?.[1] ?? hexEmbedded(lower);
  if (embedded) return deniedRanges.check(embedded, "ipv4");
  return deniedRanges.check(address, "ipv6");
}

/** `::ffff:7f00:1` and `64:ff9b::7f00:1` carry an IPv4 address in their last 32 bits. */
function hexEmbedded(address: string): string | undefined {
  const match = /^(?:::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(address);
  if (!match?.[1] || !match[2]) return undefined;
  const high = Number.parseInt(match[1], 16);
  const low = Number.parseInt(match[2], 16);
  return [high >> 8, high & 255, low >> 8, low & 255].join(".");
}

export function hostAllowed(host: string, allowed: readonly string[]): boolean {
  const name = host.toLowerCase();
  return allowed.some((entry) => {
    const pattern = entry.toLowerCase();
    if (!pattern.startsWith("*.")) return name === pattern;
    const rest = pattern.slice(1); // ".example.com"
    return name.endsWith(rest) && !name.slice(0, -rest.length).includes(".") && name.length > rest.length;
  });
}

/** The path for logs: segments that look like IDs become `:id`; never the query. */
function loggedPath(url: URL) {
  return url.pathname
    .split("/")
    .map((part) => (/^[0-9a-f-]{8,}$/i.test(part) || /\d/.test(part) || part.length > 40 ? ":id" : part))
    .join("/");
}

const routeOf = (endpoint: ProviderEndpoint, url: URL) => `${url.host}${endpoint.privatePath ? "" : loggedPath(url)}`;

/**
 * The only way the server calls another system (B4, BR-PLT-009). It checks scheme and host against the endpoint's
 * list, refuses any denied address, connects to the checked address only (no DNS rebinding), follows no redirect to
 * another host, caps time and size, pauses on Retry-After, and breaks the circuit for a failing provider. Never call it
 * inside a unit of work (BR-PLT-002).
 */
@Injectable()
export class SafeHttp {
  constructor(
    @Inject(RedisConnection) private readonly redis: RedisConnection,
    @Optional() @Inject(SAFE_HTTP_OVERRIDES) private readonly overrides: SafeHttpOverrides = {},
  ) {}

  async request(endpoint: ProviderEndpoint, input: SafeRequest): Promise<SafeResponse> {
    const timeoutMs = Math.min(endpoint.timeoutMs ?? DEFAULT_TOTAL_MS, MAX_TOTAL_MS);
    const maxBytes = Math.min(endpoint.maxResponseBytes ?? DEFAULT_MAX_BYTES, MAX_BYTES);
    const scope = `${endpoint.provider}:${input.connectionId ?? "-"}`;
    await this.admit(endpoint, scope);
    let url = this.check(endpoint, input.url);
    const started = Date.now();
    for (let hop = 0; ; hop += 1) {
      let response: SafeResponse;
      try {
        response = await this.send(url, input, timeoutMs - (Date.now() - started), maxBytes);
      } catch (error) {
        const code = error instanceof SafeHttpError ? error.code : "UPSTREAM_ERROR";
        if (code === "TIMEOUT" || code === "UPSTREAM_ERROR") await this.failed(endpoint.provider);
        log.warn("Outbound request failed.", { handler: endpoint.provider, method: input.method, route: routeOf(endpoint, url), errorCode: code, durationMs: Date.now() - started });
        throw error instanceof SafeHttpError ? error : new SafeHttpError("UPSTREAM_ERROR");
      }
      log.info("Outbound request.", { handler: endpoint.provider, method: input.method, route: routeOf(endpoint, url), status: response.status, durationMs: Date.now() - started });
      if (response.status >= 500) await this.failed(endpoint.provider);
      else await this.succeeded(endpoint.provider);
      if (response.status === 429 || response.status === 503) await this.pause(scope, response.headers["retry-after"]);
      const location = response.headers.location;
      if (response.status >= 300 && response.status < 400 && typeof location === "string" && endpoint.followSameHostRedirects && hop < MAX_REDIRECTS) {
        const next = new URL(location, url);
        // Same scheme and host only, and checked again.
        if (next.protocol === url.protocol && next.host === url.host) {
          url = this.check(endpoint, next.href);
          continue;
        }
      }
      return response;
    }
  }

  /**
   * The checks of a request without sending one: throws what `request` would for an address it refuses, and
   * `UPSTREAM_ERROR` for a name that leads nowhere. A pass says nothing about later, so every request checks again.
   */
  async assertAllowed(endpoint: ProviderEndpoint, url: string): Promise<void> {
    await this.pin(this.check(endpoint, url).hostname, Math.min(endpoint.timeoutMs ?? DEFAULT_TOTAL_MS, MAX_TOTAL_MS));
  }

  private check(endpoint: ProviderEndpoint, raw: string): URL {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new SafeHttpError("HOST_NOT_ALLOWED");
    }
    if (url.protocol !== "https:" || url.username || url.password) throw new SafeHttpError("HOST_NOT_ALLOWED");
    if (url.port && url.port !== "443" && !this.overrides.allowAnyPort) throw new SafeHttpError("HOST_NOT_ALLOWED");
    if (isIP(url.hostname.replace(/^\[|\]$/g, "")) || !hostAllowed(url.hostname, endpoint.allowedHosts)) throw new SafeHttpError("HOST_NOT_ALLOWED");
    return url;
  }

  /**
   * Resolves every address, refuses the request if any is denied, and returns the one to connect to. Within the
   * request's time: whoever owns the name decides how long its answer takes.
   */
  private async pin(host: string, limitMs: number): Promise<{ address: string; family: number }> {
    const resolve = this.overrides.resolve ?? ((name: string) => dns.lookup(name, { all: true, verbatim: true }));
    const denied = this.overrides.denied ?? isDeniedAddress;
    let addresses: Array<{ address: string; family: number }>;
    let timer: NodeJS.Timeout | undefined;
    const tooLong = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new SafeHttpError("TIMEOUT")), limitMs);
    });
    try {
      addresses = await Promise.race([resolve(host), tooLong]);
    } catch (error) {
      throw error instanceof SafeHttpError ? error : new SafeHttpError("UPSTREAM_ERROR");
    } finally {
      clearTimeout(timer);
    }
    if (addresses.length === 0 || addresses.some(({ address }) => denied(address))) throw new SafeHttpError("ADDRESS_DENIED");
    return addresses[0] as { address: string; family: number };
  }

  private async send(url: URL, input: SafeRequest, remainingMs: number, maxBytes: number): Promise<SafeResponse> {
    if (remainingMs <= 0) throw new SafeHttpError("TIMEOUT");
    const started = Date.now();
    const pinned = await this.pin(url.hostname, remainingMs);
    const leftMs = Math.max(1, remainingMs - (Date.now() - started));
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(input.headers ?? {})) if (!HOP_BY_HOP.has(name.toLowerCase())) headers[name] = value;
    headers["User-Agent"] = "Folio";
    const body = input.body === undefined ? undefined : Buffer.from(input.body);
    if (body) headers["Content-Length"] = String(body.length);
    return new Promise<SafeResponse>((resolve, reject) => {
      let settled = false;
      const finish = (error: SafeHttpError | null, response?: SafeResponse) => {
        if (settled) return;
        settled = true;
        clearTimeout(total);
        clearTimeout(connect);
        if (error) {
          req.destroy();
          reject(error);
        } else resolve(response as SafeResponse);
      };
      const req = httpsRequest(
        {
          method: input.method,
          hostname: url.hostname,
          port: url.port || 443,
          path: `${url.pathname}${url.search}`,
          servername: url.hostname,
          headers: { ...headers, Host: url.host },
          agent: false,
          ca: this.overrides.ca,
          // Connect to the checked address only: a different DNS answer now cannot redirect the request.
          lookup: (_host, options, callback) => {
            if ((options as { all?: boolean }).all) (callback as (e: null, a: Array<{ address: string; family: number }>) => void)(null, [pinned]);
            else callback(null, pinned.address, pinned.family);
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          let size = 0;
          res.on("data", (chunk: Buffer) => {
            size += chunk.length;
            if (size > maxBytes) return finish(new SafeHttpError("RESPONSE_TOO_LARGE"));
            chunks.push(chunk);
          });
          res.on("end", () => finish(null, { status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
          res.on("error", () => finish(new SafeHttpError("UPSTREAM_ERROR")));
        },
      );
      const total = setTimeout(() => finish(new SafeHttpError("TIMEOUT")), leftMs);
      const connect = setTimeout(() => finish(new SafeHttpError("TIMEOUT")), Math.min(CONNECT_MS, leftMs));
      req.on("socket", (socket) => socket.once("secureConnect", () => clearTimeout(connect)));
      req.on("error", () => finish(new SafeHttpError("UPSTREAM_ERROR")));
      req.end(body);
    });
  }

  /** Circuit, Retry-After pause and token bucket, all in Redis so every process agrees. */
  private async admit(endpoint: ProviderEndpoint, scope: string) {
    const client = this.redis.client;
    const provider = endpoint.provider;
    const open = await client.pttl(`safehttp:open:${provider}`);
    if (open > 0) throw new SafeHttpError("CIRCUIT_OPEN", new Date(Date.now() + open));
    const failures = Number(await client.get(`safehttp:failures:${provider}`)) || 0;
    if (failures >= BREAKER.failures) {
      // Half-open: one trial call at a time; its outcome closes or reopens the circuit.
      const trial = await client.set(`safehttp:trial:${provider}`, "1", "PX", BREAKER.openMs, "NX");
      if (trial !== "OK") throw new SafeHttpError("CIRCUIT_OPEN", new Date(Date.now() + BREAKER.openMs));
    }
    const paused = await client.pttl(`safehttp:pause:${scope}`);
    if (paused > 0) throw new SafeHttpError("THROTTLED", new Date(Date.now() + paused));
    if (endpoint.ratePerMinute) {
      const key = `safehttp:bucket:${scope}:${Math.floor(Date.now() / 60_000)}`;
      const used = await client.incr(key);
      if (used === 1) await client.pexpire(key, 60_000);
      if (used > endpoint.ratePerMinute) throw new SafeHttpError("THROTTLED", new Date(Math.ceil(Date.now() / 60_000) * 60_000));
    }
  }

  private async failed(provider: string) {
    const client = this.redis.client;
    const key = `safehttp:failures:${provider}`;
    const failures = await client.incr(key);
    if (failures === 1) await client.pexpire(key, BREAKER.windowMs);
    if (failures >= BREAKER.failures) {
      await client.set(`safehttp:open:${provider}`, "1", "PX", BREAKER.openMs);
      await client.del(`safehttp:trial:${provider}`);
      if (failures === BREAKER.failures) log.warn("Circuit opened.", { handler: provider, count: failures });
    }
  }

  private async succeeded(provider: string) {
    await this.redis.client.del(`safehttp:failures:${provider}`, `safehttp:trial:${provider}`);
  }

  private async pause(scope: string, retryAfter: string | string[] | undefined) {
    const value = Array.isArray(retryAfter) ? retryAfter[0] : retryAfter;
    if (!value) return;
    const seconds = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
    if (!Number.isFinite(seconds) || seconds <= 0) return;
    await this.redis.client.set(`safehttp:pause:${scope}`, "1", "PX", Math.min(seconds, MAX_PAUSE_MS));
  }
}
