type Environment = Readonly<Record<string, string | undefined>>;

function required(env: Environment, key: string) {
  const value = env[key];
  if (!value?.trim()) throw new Error(`Missing ${key}`);
  return value;
}

function integer(env: Environment, key: string, max: number, fallback?: number) {
  if (env[key] === undefined && fallback !== undefined) return fallback;
  const raw = required(env, key);
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || value < 1 || value > max) {
    throw new Error(`${key} must be an integer from 1 to ${max}`);
  }
  return value;
}

const databaseRoles = {
  runtime: { user: "folio_app", password: "APP_DB_PASSWORD" },
  migration: { user: "folio_migrator", password: "MIGRATION_PASSWORD" },
  relay: { user: "folio_relay", password: "RELAY_DB_PASSWORD" },
  erasure: { user: "folio_erasure", password: "ERASURE_DB_PASSWORD" },
  operator: { user: "folio_operator", password: "OPERATOR_DB_PASSWORD" },
} as const;

export function readDatabaseEnv(env: Environment, role: keyof typeof databaseRoles) {
  return {
    host: required(env, "PGHOST"),
    port: integer(env, "PGPORT", 65535),
    database: required(env, "PGDATABASE"),
    user: databaseRoles[role].user,
    password: required(env, databaseRoles[role].password),
  };
}

export function readPoolEnv(env: Environment) {
  return { ...readDatabaseEnv(env, "runtime"), max: integer(env, "DB_POOL_MAX", 20, 5) };
}

/** The outbox relay's pool: one connection for its loop and one for reconciliation and replays. */
export function readRelayEnv(env: Environment) {
  return { ...readDatabaseEnv(env, "relay"), max: 2 };
}

/** The erasure runner's connection. It works on one batch at a time and is idle nearly always. */
export function readErasureEnv(env: Environment) {
  return { ...readDatabaseEnv(env, "erasure"), max: 2 };
}

/** The operator console's connections: few, so that it can never slow the CRM down. */
export function readOperatorEnv(env: Environment) {
  return { ...readDatabaseEnv(env, "operator"), max: 5 };
}

/**
 * The operator console's address and the port its API answers on, or null when the console is off: it is on only where
 * its database role has a password. The address is https, or http on this computer outside production, and never the
 * CRM's own.
 */
export function readOperatorConsole(env: Environment) {
  if (!env.OPERATOR_DB_PASSWORD?.trim()) return null;
  const production = env.NODE_ENV === "production";
  const raw = production ? required(env, "ADMIN_ORIGIN") : (env.ADMIN_ORIGIN ?? "http://127.0.0.1:3003");
  const url = URL.canParse(raw) ? new URL(raw) : null;
  const local = !production && url?.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname);
  if (!url || url.href !== `${url.origin}/` || !(url.protocol === "https:" || local)) {
    throw new Error("ADMIN_ORIGIN must be an https origin (http only for localhost outside production)");
  }
  if (url.origin === (env.WEB_ORIGIN ?? "http://127.0.0.1:3000")) throw new Error("ADMIN_ORIGIN must not be the CRM's WEB_ORIGIN");
  return { origin: url.origin, port: env.OPERATOR_API_PORT === "0" ? 0 : integer(env, "OPERATOR_API_PORT", 65535, 3004) };
}

/** Only an isolated development setup may choose a recipient without an explicit address. */
export function readOperatorBootstrap(env: Environment) {
  if (env.NODE_ENV === "test") return null;
  const portal = readOperatorConsole(env);
  if (!portal) {
    if (env.OPERATOR_BOOTSTRAP_EMAIL) throw new Error("OPERATOR_BOOTSTRAP_EMAIL requires OPERATOR_DB_PASSWORD.");
    return null;
  }
  const local = env.NODE_ENV === "development" && readApiHost(env) === "127.0.0.1"
    && env.PGHOST === "127.0.0.1" && env.REDIS_HOST === "127.0.0.1"
    && portal.origin === "http://127.0.0.1:3003" && (env.MAIL_TRANSPORT ?? "mailpit") === "mailpit";
  const email = env.OPERATOR_BOOTSTRAP_EMAIL ?? (local ? "admin@folio.test" : "");
  if (!email) return null;
  if (!mailReady(env)) throw new Error("Set MAIL_TRANSPORT=smtp for the first operator invitation.");
  return { email, name: env.OPERATOR_BOOTSTRAP_NAME ?? "Platform Admin" };
}

/**
 * The email domains administrators may be invited from, in lower case. Null, outside production only, allows every one;
 * a production server without the setting allows none.
 */
export function readOperatorEmailDomains(env: Environment): readonly string[] | null {
  const domains = (env.OPERATOR_EMAIL_DOMAINS ?? "").split(",").map((domain) => domain.trim().toLowerCase()).filter(Boolean);
  if (domains.some((domain) => !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(domain))) {
    throw new Error("OPERATOR_EMAIL_DOMAINS must be a comma-separated list of domains such as folio.example");
  }
  return domains.length || env.NODE_ENV === "production" ? domains : null;
}

/**
 * The file that lists every completed erasure outside the database, so that a restored backup cannot bring an erased
 * workspace back. An absolute path; required in production. Null elsewhere: erasures then leave no copy.
 */
export function readErasureLedgerFile(env: Environment): string | null {
  const file = env.ERASURE_LEDGER_FILE?.trim();
  if (!file) {
    if (env.NODE_ENV === "production") throw new Error("ERASURE_LEDGER_FILE is required in production");
    return null;
  }
  if (!/^(?:\/|[A-Za-z]:[\\/])/.test(file)) throw new Error("ERASURE_LEDGER_FILE must be an absolute path");
  return file;
}

export function readApiPort(env: Environment) {
  // Port zero lets the OS allocate an isolated listener for smoke tests.
  return env.API_PORT === "0" ? 0 : integer(env, "API_PORT", 65535, 3001);
}

export function readRuntimeEnv(env: Environment) {
  return {
    postgres: readPoolEnv(env),
    redis: {
      host: required(env, "REDIS_HOST"),
      port: integer(env, "REDIS_PORT", 65535),
      password: required(env, "REDIS_PASSWORD"),
    },
  };
}

export type MailSettings = { fromAddress: string; fromName: string } & (
  | { transport: "mailpit"; port: number }
  | { transport: "smtp"; host: string; port: number; tls: "implicit" | "starttls" | "none"; user?: string; password?: string }
);

/**
 * How email leaves: `smtp` for a provider, `mailpit` for the local catcher. Production accepts only a provider, with a
 * login and an encrypted connection.
 */
export function readMailEnv(env: Environment): MailSettings {
  const production = env.NODE_ENV === "production";
  const transport = env.MAIL_TRANSPORT ?? "mailpit";
  const fromName = env.MAIL_FROM_NAME ?? "Folio CRM";
  if (/[\r\n]/.test(fromName)) throw new Error("MAIL_FROM_NAME must be a single line");
  if (transport === "mailpit") {
    if (production) throw new Error("MAIL_TRANSPORT must be smtp in production; the local mail catcher delivers nothing");
    return { transport, port: integer(env, "MAILPIT_PORT", 65535, 58025), fromAddress: "accounts@folio.test", fromName };
  }
  if (transport !== "smtp") throw new Error("MAIL_TRANSPORT must be smtp or mailpit");
  const fromAddress = required(env, "MAIL_FROM_ADDRESS");
  if (!/^[^\s@<>,;"]+@[^\s@<>,;"]+$/.test(fromAddress)) throw new Error("MAIL_FROM_ADDRESS must be one email address");
  const port = integer(env, "SMTP_PORT", 65535, 587);
  const tls = env.SMTP_TLS ?? (port === 465 ? "implicit" : "starttls");
  if (tls !== "implicit" && tls !== "starttls" && tls !== "none") throw new Error("SMTP_TLS must be implicit, starttls or none");
  if (production && tls === "none") throw new Error("SMTP_TLS must not be none in production");
  const login =
    production || env.SMTP_USER || env.SMTP_PASSWORD ? { user: required(env, "SMTP_USER"), password: required(env, "SMTP_PASSWORD") } : {};
  return { transport, host: required(env, "SMTP_HOST"), port, tls, ...login, fromAddress, fromName };
}

/**
 * Whether this environment sends real email, for the API, which holds no mail credentials: without it, sign-up and
 * recovery are refused instead of promising an email nobody sends.
 */
export function mailReady(env: Environment) {
  return env.NODE_ENV !== "production" || env.MAIL_TRANSPORT === "smtp";
}

/** Everything the worker needs before it starts. */
export function readWorkerEnv(env: Environment) {
  return { ...readRuntimeEnv(env), mail: readMailEnv(env), relay: readRelayEnv(env), erasure: readErasureEnv(env), erasureLedgerFile: readErasureLedgerFile(env), health: readWorkerHealth(env), secrets: readSecretKeys(env) };
}

/**
 * Where the local-disk blob store keeps files: an absolute path, required in production. Whether it exists and is
 * writable, and that it lies outside the repository, is checked by the store when it starts.
 */
export function readBlobDir(env: Environment): string | null {
  const dir = env.BLOB_DIR?.trim();
  if (!dir) {
    if (env.NODE_ENV === "production") throw new Error("BLOB_DIR is required in production");
    return null;
  }
  if (!/^(?:\/|[A-Za-z]:[\\/])/.test(dir)) throw new Error("BLOB_DIR must be an absolute path");
  return dir;
}

export interface SecretKeys {
  /** Key-encryption keys by version, 32 bytes each. */
  keys: ReadonlyMap<number, Buffer>;
  current: number;
}

/**
 * The vault's key-encryption keys (D115): `SECRET_KEYS` is `version:base64` entries separated by commas, and
 * `SECRET_KEY_CURRENT` the version that seals. Null when neither is set outside production: nothing can be sealed or
 * opened then. Errors name the variable, never its value.
 */
export function readSecretKeys(env: Environment): SecretKeys | null {
  const raw = env.SECRET_KEYS?.trim();
  if (!raw && !env.SECRET_KEY_CURRENT) {
    if (env.NODE_ENV === "production") throw new Error("SECRET_KEYS and SECRET_KEY_CURRENT are required in production");
    return null;
  }
  if (!raw) throw new Error("Missing SECRET_KEYS");
  const keys = new Map<number, Buffer>();
  for (const entry of raw.split(",")) {
    const match = /^\s*([1-9][0-9]{0,4}):([A-Za-z0-9+/]{43}=)\s*$/.exec(entry);
    if (!match?.[1] || !match[2]) throw new Error("SECRET_KEYS entries must be version:base64 of 32 bytes");
    const version = Number(match[1]);
    if (version > 32767 || keys.has(version)) throw new Error("SECRET_KEYS versions must be unique numbers from 1 to 32767");
    const key = Buffer.from(match[2], "base64");
    if (key.length !== 32) throw new Error("SECRET_KEYS entries must be version:base64 of 32 bytes");
    keys.set(version, key);
  }
  const current = integer(env, "SECRET_KEY_CURRENT", 32767);
  if (!keys.has(current)) throw new Error("SECRET_KEY_CURRENT must name a version in SECRET_KEYS");
  return { keys, current };
}

/** Where the worker answers health checks. Port zero lets the system pick one, for tests. */
export function readWorkerHealth(env: Environment) {
  const host = env.WORKER_HEALTH_HOST ?? "127.0.0.1";
  if (host !== "127.0.0.1" && host !== "0.0.0.0") throw new Error("WORKER_HEALTH_HOST must be 127.0.0.1 or 0.0.0.0");
  return { host, port: env.WORKER_HEALTH_PORT === "0" ? 0 : integer(env, "WORKER_HEALTH_PORT", 65535, 3002) };
}

/** Where the API serves its metrics, apart from the public port. Port zero lets the system pick one, for tests. */
export function readMetricsServer(env: Environment) {
  const host = env.METRICS_HOST ?? "127.0.0.1";
  if (host !== "127.0.0.1" && host !== "0.0.0.0") throw new Error("METRICS_HOST must be 127.0.0.1 or 0.0.0.0");
  return { host, port: env.METRICS_PORT === "0" ? 0 : integer(env, "METRICS_PORT", 65535, 9464) };
}

/** Requests one signed-in user may make per minute across all workspace routes, before 429. */
export function readApiRateLimit(env: Environment) {
  return integer(env, "API_RATE_LIMIT_PER_MINUTE", 100_000, 300);
}

/** Requests one API key may make per minute on the public API, before 429. */
export function readPublicApiRateLimit(env: Environment) {
  return integer(env, "PUBLIC_API_RATE_LIMIT_PER_MINUTE", 100_000, 600);
}

/** Where a customer reaches Folio's support by email; null when it is not set, and then no page offers it. */
export function readSupportEmail(env: Environment): string | null {
  const address = env.SUPPORT_EMAIL?.trim();
  if (!address) return null;
  if (address.length > 254 || !/^[^\s@<>,;"?&]+@[^\s@<>,;"?&]+$/.test(address)) throw new Error("SUPPORT_EMAIL must be one email address");
  return address;
}

/**
 * The account that "Try the demo" signs visitors in to, without a password and without the right to change anything;
 * null when it is not set, and then nobody can enter that way.
 */
export function readDemoVisitor(env: Environment): string | null {
  const address = env.DEMO_VISITOR_EMAIL?.trim().toLowerCase();
  if (!address) return null;
  if (address.length > 254 || !/^[^\s@<>,;"?&]+@[^\s@<>,;"?&]+$/.test(address)) throw new Error("DEMO_VISITOR_EMAIL must be one email address");
  return address;
}

/**
 * Days between an Owner's erasure request and the start of erasure. The default is provisional
 * until the owner sets the waiting period.
 */
export function readErasureWaitingDays(env: Environment) {
  return integer(env, "ERASURE_WAITING_DAYS", 365, 30);
}

/**
 * Days an inbound delivery's raw body is kept in the ledger before the purge clears it. The default is the
 * recommendation, provisional until the owner sets inbound retention.
 */
export function readInboundPayloadDays(env: Environment) {
  return integer(env, "INBOUND_PAYLOAD_DAYS", 30, 7);
}

/**
 * Export limits (Data transfer BR-DAT-012): the most rows one export may hold, exports one member may start per hour,
 * and days a stored export is kept. The defaults are the specification's proposal, provisional until the owner sets them.
 */
export function readExportLimits(env: Environment) {
  return {
    maxRows: integer(env, "EXPORT_MAX_ROWS", 1_000_000, 100_000),
    perHour: integer(env, "EXPORT_PER_HOUR", 1_000, 10),
    retentionDays: integer(env, "EXPORT_RETENTION_DAYS", 30, 7),
  };
}

/**
 * Hours a merge can be undone (Customers BR-CUS-026). The default is the specification's proposal, provisional until the
 * owner sets it.
 */
export function readMergeUndoHours(env: Environment) {
  return integer(env, "MERGE_UNDO_HOURS", 720, 24);
}

/**
 * Custom roles a workspace may define (Tenancy BR-TEN-035). The default is the specification's proposal, provisional until
 * the owner sets it.
 */
/**
 * How long notifications are kept, in days (Notifications BR-NTF-005, `[OPEN]`): read ones 90 and unread ones 180 until the
 * owner sets them. Never under 30, the floor the database policy enforces.
 */
export function readNotificationRetention(env: Environment) {
  const days = (key: string, fallback: number) => {
    const value = integer(env, key, 3650, fallback);
    if (value < 30) throw new Error(`${key} must be at least 30`);
    return value;
  };
  return { readDays: days("NOTIFICATION_READ_DAYS", 90), unreadDays: days("NOTIFICATION_UNREAD_DAYS", 180) };
}
/** How many days a finished automation run is kept (Automation BR-AUT-011, `[OPEN]`): 90 until the owner sets it, never under 30, the database policy's floor. */
export function readAutomationRunDays(env: Environment) {
  const days = integer(env, "AUTOMATION_RUN_DAYS", 3650, 90);
  if (days < 30) throw new Error("AUTOMATION_RUN_DAYS must be at least 30");
  return days;
}
/**
 * What stops automation from running away (Automation BR-AUT-008, `[OPEN]`): how many runs may follow from one another,
 * how long a rule leaves a record alone, and how many runs a workspace and one rule may start in an hour.
 */
export function readAutomationLimits(env: Environment) {
  return {
    depth: integer(env, "AUTOMATION_MAX_DEPTH", 10, 3),
    cooldownSeconds: integer(env, "AUTOMATION_COOLDOWN_SECONDS", 3600, 60),
    workspaceRunsPerHour: integer(env, "AUTOMATION_RUNS_PER_HOUR", 100_000, 1000),
    ruleRunsPerHour: integer(env, "AUTOMATION_RULE_RUNS_PER_HOUR", 100_000, 300),
  };
}
/**
 * Billing (`[OPEN]` until the owner confirms the lengths). While it is off no workspace has a subscription, nothing is
 * limited by a plan and nothing locks. The API and the worker must agree.
 */
export function readBillingSettings(env: Environment) {
  const enabled = env.BILLING_ENABLED ?? "false";
  if (enabled !== "true" && enabled !== "false") throw new Error("BILLING_ENABLED must be true or false");
  return { enabled: enabled === "true", trialDays: integer(env, "BILLING_TRIAL_DAYS", 365, 14), graceDays: integer(env, "BILLING_GRACE_DAYS", 365, 14) };
}
/**
 * Which column of the feature flags this server follows. A staging server runs as a production one does in every other
 * respect, so it has to be told. The API and the worker must agree.
 */
export function readFlagEnvironment(env: Environment): "production" | "staging" {
  const value = env.FLAG_ENVIRONMENT || "production";
  if (value !== "production" && value !== "staging") throw new Error("FLAG_ENVIRONMENT must be production or staging");
  return value;
}
/**
 * The payment provider's keys, or null when this server has none. A live key is for production only, so that no test or
 * development server can ever charge a card. The API and the worker must agree.
 */
export function readStripeSettings(env: Environment) {
  const { STRIPE_SECRET_KEY: secretKey = "", STRIPE_WEBHOOK_SECRET: webhookSecret = "", STRIPE_PORTAL_CONFIGURATION: portalConfiguration = "" } = env;
  if (!secretKey && !webhookSecret && !portalConfiguration) return null;
  const mode = /^[sr]k_(test|live)_[A-Za-z0-9_]{8,}$/.exec(secretKey)?.[1];
  if (!mode) throw new Error("STRIPE_SECRET_KEY must be a Stripe secret or restricted key");
  if (!/^whsec_[A-Za-z0-9_+/=]{8,}$/.test(webhookSecret)) throw new Error("STRIPE_WEBHOOK_SECRET must be the signing secret of Stripe's webhook endpoint");
  if (portalConfiguration && !/^bpc_[A-Za-z0-9]+$/.test(portalConfiguration)) throw new Error("STRIPE_PORTAL_CONFIGURATION must be a portal configuration ID");
  if (mode === "live" && env.NODE_ENV !== "production") throw new Error("STRIPE_SECRET_KEY is a live key; use a test key outside production");
  return { secretKey, webhookSecret, portalConfiguration: portalConfiguration || null, live: mode === "live" };
}
/**
 * What may be stored as files (Files BR-FIL-003, `[OPEN]`): the most one file may hold and, where no plan says so, all
 * files of a workspace, in bytes. One file stays under what ClamAV scans whole.
 */
export function readFileLimits(env: Environment) {
  const mib = 1024 * 1024;
  return { fileBytes: integer(env, "FILE_MAX_MIB", 90, 25) * mib, workspaceBytes: integer(env, "FILE_WORKSPACE_MIB", 100 * 1024 * 1024, 5 * 1024) * mib };
}

/** Where the malware scanner (clamd) listens, or null when this server has none: files are not offered then. The API and the worker must agree. */
export function readScannerAddress(env: Environment) {
  const host = env.CLAMAV_HOST?.trim();
  if (!host) return null;
  if (!/^[A-Za-z0-9.:_-]{1,253}$/.test(host)) throw new Error("CLAMAV_HOST must be a host name or an address");
  return { host, port: integer(env, "CLAMAV_PORT", 65535, 3310) };
}

export function readCustomRolesMax(env: Environment) {
  return integer(env, "CUSTOM_ROLES_MAX", 200, 20);
}
/** Interface the API binds to: loopback by default; `0.0.0.0` inside a container behind the HTTPS proxy. */
export function readApiHost(env: Environment) {
  const host = env.API_HOST ?? "127.0.0.1";
  if (host !== "127.0.0.1" && host !== "0.0.0.0" && host !== "::") {
    throw new Error("API_HOST must be 127.0.0.1, 0.0.0.0 or ::");
  }
  return host;
}

const ipv4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const ipv6 = /^[0-9a-f:]+$/i;

/**
 * Addresses or CIDR ranges of the reverse proxies whose `X-Forwarded-For` the API believes. Comma-separated. Empty
 * means no proxy is trusted and the socket address is the client. Production refuses an empty list, because behind the
 * proxy every client would otherwise share the proxy's address. Keywords such as `loopback` and catch-all ranges such
 * as 0.0.0.0/0 are refused: each proxy is listed explicitly.
 */
export function readTrustedProxies(env: Environment): string[] {
  const entries = (env.TRUSTED_PROXIES ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  for (const entry of entries) {
    const [address = "", prefix, ...rest] = entry.split("/");
    const v4 = ipv4.test(address);
    const v6 = !v4 && address.includes(":") && ipv6.test(address);
    const bits = prefix === undefined ? undefined : Number(prefix);
    const maxBits = v4 ? 32 : 128;
    if (
      rest.length > 0 ||
      (!v4 && !v6) ||
      (prefix !== undefined && (!/^\d{1,3}$/.test(prefix) || bits === undefined || bits < 8 || bits > maxBits))
    ) {
      throw new Error(`TRUSTED_PROXIES entry "${entry}" must be an IP address or a CIDR range of at least /8`);
    }
  }
  if (entries.length === 0 && env.NODE_ENV === "production") {
    throw new Error("TRUSTED_PROXIES must list the HTTPS proxy in production (D23)");
  }
  return entries;
}
