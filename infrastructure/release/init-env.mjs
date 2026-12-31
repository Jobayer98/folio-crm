#!/usr/bin/env node
// Writes infrastructure/release/.env with fresh random secrets. Node 22, no dependencies.
//   node init-env.mjs --env local
//   node init-env.mjs --env staging --domain staging.example.com
//   node init-env.mjs --env production --domain crm.example.com
// Never overwrites an existing .env without --force: the database keeps the passwords it was created with.
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    env: { type: "string" },
    domain: { type: "string" },
    "https-port": { type: "string", default: "443" },
    "http-port": { type: "string", default: "80" },
    force: { type: "boolean", default: false },
  },
});

const target = join(dirname(fileURLToPath(import.meta.url)), ".env");
const domain = values.domain?.trim().toLowerCase();
// Preserve the original commands with and without --domain.
const environment = values.env ?? (domain === undefined ? "local" : "production");
if (!["local", "staging", "production"].includes(environment)) {
  console.error("--env must be local, staging or production");
  process.exit(2);
}
if (environment === "local" && domain !== undefined) {
  console.error("Local uses localhost. Omit --domain.");
  process.exit(2);
}
if (environment !== "local" && !domain) {
  console.error(`--domain is required for ${environment}`);
  process.exit(2);
}
if (domain !== undefined && !/^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) {
  console.error("--domain must be a host name such as crm.example.com");
  process.exit(2);
}
for (const name of ["https-port", "http-port"]) {
  const port = Number(values[name]);
  if (!/^[1-9]\d{0,4}$/.test(values[name]) || port > 65535) {
    console.error(`--${name} must be a port number`);
    process.exit(2);
  }
}

const secret = () => randomBytes(30).toString("base64url");
const httpsPort = values["https-port"];
const host = domain ?? "localhost";
const catchMail = environment !== "production";
const origin = `https://${host}${httpsPort === "443" ? "" : `:${httpsPort}`}`;

const lines = [
  "# Folio release settings, written by init-env.mjs. Keep this file private (it is ignored by git) and keep a copy",
  "# of the passwords in a password manager: the database only accepts the values it was created with.",
  "",
  `COMPOSE_PROJECT_NAME=folio-${environment}`,
  catchMail ? "COMPOSE_FILE=compose.yaml:compose.local.yaml" : "COMPOSE_FILE=compose.yaml",
  "COMPOSE_PATH_SEPARATOR=:",
  "",
  "# Address. WEB_ORIGIN is the exact URL people open, with the port when it is not 443.",
  `FOLIO_DOMAIN=${host}`,
  `WEB_ORIGIN=${origin}`,
  domain ? "CADDY_TLS=" : '# Caddy\'s own certificate authority; see README.md to make your browser trust it.\nCADDY_TLS="tls internal"',
  `HTTPS_PORT=${httpsPort}`,
  `HTTP_PORT=${values["http-port"]}`,
  "# Set to max-age=31536000 once HTTPS works on the real domain.",
  "FOLIO_HSTS=max-age=0",
  "",
  "# Image tag. Use the release commit (git rev-parse --short HEAD) to keep the previous images for a rollback.",
  "FOLIO_TAG=local",
  "",
  "# Which switches of a feature flag count here: production or staging.",
  `FLAG_ENVIRONMENT=${environment === "staging" ? "staging" : "production"}`,
  "",
  "# Database and queue.",
  "PGDATABASE=folio",
  `POSTGRES_PASSWORD=${secret()}`,
  `MIGRATION_PASSWORD=${secret()}`,
  `APP_DB_PASSWORD=${secret()}`,
  `RELAY_DB_PASSWORD=${secret()}`,
  `ERASURE_DB_PASSWORD=${secret()}`,
  `REDIS_PASSWORD=${secret()}`,
  "",
  '# Optional platform admin site (README.md, "Platform admin"). Uncomment these before the first database start, and add',
  "# :compose.admin.yaml to COMPOSE_FILE above. ADMIN_ALLOWED_IPS: addresses or ranges, separated by spaces.",
  `# OPERATOR_DB_PASSWORD=${secret()}`,
  `# ADMIN_DOMAIN=${domain ? "" : "admin.localhost"}`,
  ...(httpsPort === "443" ? [] : [`# ADMIN_ORIGIN=https://${domain ? "<ADMIN_DOMAIN>" : "admin.localhost"}:${httpsPort}`]),
  `# ADMIN_ALLOWED_IPS=${domain ? "" : '"127.0.0.0/8 172.16.0.0/12 192.168.0.0/16"'}`,
  "# OPERATOR_BOOTSTRAP_EMAIL=",
  "# Email domains more administrators may be invited from, joined by commas. Empty allows none.",
  "# OPERATOR_EMAIL_DOMAINS=",
  "",
  "# Email. Port 587 uses STARTTLS, 465 TLS.",
  ...(!catchMail
    ? [
        "# Required: fill these in from your email provider before the first start.",
        "SMTP_HOST=",
        "SMTP_PORT=587",
        "SMTP_USER=",
        "SMTP_PASSWORD=",
        `MAIL_FROM_ADDRESS=`,
      ]
    : ["SMTP_HOST=mailpit", "SMTP_PORT=1025", "SMTP_USER=folio", `SMTP_PASSWORD=${secret()}`, "MAIL_FROM_ADDRESS=crm@example.test"]),
  'MAIL_FROM_NAME="Folio CRM"',
  "",
  "# Keys that seal stored secrets (D115). Keep a copy apart from the database backups: without it they cannot be opened.",
  `SECRET_KEYS=1:${randomBytes(32).toString("base64")}`,
  "SECRET_KEY_CURRENT=1",
  "",
  "# Optional smoke-test account: docker compose run --rm operator create-smoke-account",
  "SMOKE_NAME=Smoke Test",
  `SMOKE_EMAIL=smoke@${domain ?? "example.test"}`,
  `SMOKE_PASSWORD=${secret()}`,
  "",
  "# Optional fictional demo workspace: docker compose run --rm demo",
  "# Sign in with DEMO_EMAIL and DEMO_PASSWORD. Locally, the demo teammates use the same password.",
  'DEMO_NAME="Alex Morgan"',
  "DEMO_EMAIL=alex.morgan@fernhillwren.example",
  `DEMO_PASSWORD=${randomBytes(15).toString("base64url")}`,
  '# "Try the demo" on the public site: anyone may look around the demo workspace as this account and change nothing.',
  "# An address of its own that nobody uses. Uncomment, run the demo command (again), then docker compose up -d.",
  "# DEMO_VISITOR_EMAIL=visitor@fernhillwren.example",
  "",
];

try {
  writeFileSync(target, lines.join("\n"), { mode: 0o600, flag: values.force ? "w" : "wx" });
} catch (error) {
  if (error.code !== "EEXIST") throw error;
  console.error(`${target} already exists. Keep it to preserve your database passwords and encryption keys.`);
  process.exit(1);
}
console.log(`Wrote ${target} for ${environment}`);
if (!catchMail) console.log("Fill in the SMTP settings and MAIL_FROM_ADDRESS in .env before starting.");
console.log("Run docker compose up -d --build --wait");
console.log(`Then open ${origin}`);
