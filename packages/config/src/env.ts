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
