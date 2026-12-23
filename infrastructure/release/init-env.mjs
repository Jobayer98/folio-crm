#!/usr/bin/env node
// Writes infrastructure/release/.env with fresh random secrets. Node 22, no dependencies.
//   node init-env.mjs                          # this machine: https://localhost, mail caught by Mailpit
//   node init-env.mjs --https-port 8443        # the same on another port
//   node init-env.mjs --domain crm.example.com # a server: automatic HTTPS; fill in the SMTP lines afterwards
// Never overwrites an existing .env without --force: the database keeps the passwords it was created with.
import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    domain: { type: "string" },
    "https-port": { type: "string", default: "443" },
    "http-port": { type: "string", default: "80" },
    force: { type: "boolean", default: false },
  },
});

const target = join(dirname(fileURLToPath(import.meta.url)), ".env");
if (existsSync(target) && !values.force) {
  console.error(`${target} already exists. Its passwords are the ones the database was created with.`);
  console.error("Use --force only for a fresh start, together with: docker compose down --volumes");
  process.exit(1);
}

const domain = values.domain?.trim().toLowerCase();
if (domain !== undefined && !/^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) {
  console.error("--domain must be a host name such as crm.example.com");
  process.exit(2);
}
for (const name of ["https-port", "http-port"]) {
  const port = Number(values[name]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error(`--${name} must be a port number`);
    process.exit(2);
  }
}

const secret = () => randomBytes(30).toString("base64url");
const httpsPort = values["https-port"];
const host = domain ?? "localhost";
const origin = `https://${host}${httpsPort === "443" ? "" : `:${httpsPort}`}`;

const lines = [
  "# Folio release settings, written by init-env.mjs. Keep this file private (it is ignored by git) and keep a copy",
  "# of the passwords in a password manager: the database only accepts the values it was created with.",
  "",
  domain
    ? "COMPOSE_FILE=compose.yaml"
    : "# This machine: compose.local.yaml adds the Mailpit mail catcher (http://localhost:8025).\nCOMPOSE_FILE=compose.yaml:compose.local.yaml",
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
  "# Database and queue.",
  "PGDATABASE=folio",
  `POSTGRES_PASSWORD=${secret()}`,
  `MIGRATION_PASSWORD=${secret()}`,
  `APP_DB_PASSWORD=${secret()}`,
  `RELAY_DB_PASSWORD=${secret()}`,
  `ERASURE_DB_PASSWORD=${secret()}`,
  `REDIS_PASSWORD=${secret()}`,
  "",
  "# Email. Port 587 uses STARTTLS, 465 TLS.",
  ...(domain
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
  "",
];

writeFileSync(target, lines.join("\n"), { mode: 0o600 });
console.log(`Wrote ${target}`);
console.log(domain ? "Next: fill in the SMTP lines, then run: docker compose up -d --build --wait" : "Next: docker compose up -d --build --wait");
console.log(`Then open ${origin}`);
