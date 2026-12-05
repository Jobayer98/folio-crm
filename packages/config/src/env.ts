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

export function readDatabaseEnv(env: Environment, role: "runtime" | "migration") {
  return {
    host: required(env, "PGHOST"),
    port: integer(env, "PGPORT", 65535),
    database: required(env, "PGDATABASE"),
    user: role === "runtime" ? "folio_app" : "folio_migrator",
    password: required(env, role === "runtime" ? "APP_DB_PASSWORD" : "MIGRATION_PASSWORD"),
  };
}

export function readPoolEnv(env: Environment) {
  return { ...readDatabaseEnv(env, "runtime"), max: integer(env, "DB_POOL_MAX", 20, 5) };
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
 * D23: addresses or CIDR ranges of the reverse proxies whose `X-Forwarded-For` the API believes. Comma-separated.
 * Empty means no proxy is trusted and the socket address is the client. Production refuses an empty list, because
 * behind the proxy every client would otherwise share the proxy's address (F18, review SEC-01, Identity I-3).
 * Keywords such as `loopback` and catch-all ranges such as 0.0.0.0/0 are refused: each proxy is listed explicitly.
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
