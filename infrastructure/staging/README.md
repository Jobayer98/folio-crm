# Staging runbook

For staging with the current release stack and private test email, use the [three-environment guide](../../README.md#local-staging-and-production). This runbook covers the separate Azure rehearsal.

Staging is one Azure virtual machine (`Standard_B2ats_v2`, 2 vCPU, 1 GiB, Southeast Asia) serving
`https://staging-f.jocode.live` (D48). It runs the same images, Compose file and Caddyfile that
`rehearse-local.sh` tests on every CI run. The design is in [deployment](../../docs/architecture/deployment.md) §1–§4.

The owner runs every step here. Nothing deploys automatically, and each deploy asks for approval (AGENTS.md).

## Files

| File | Purpose |
|---|---|
| `compose.yaml` | PostgreSQL, Redis, API, worker, web and Caddy on a private network; one-off `migrate` and `operator` jobs (profile `tools`). Only Caddy publishes ports |
| `Caddyfile` | HTTPS with automatic certificates, security headers, `/api` to the API, everything else to the web app |
| `staging.env.example` | Every setting and secret. On the server it lives at `/etc/folio/staging.env` (root, mode 600) |
| `cloud-init.yaml` | First boot: Docker, 2 GiB swap, key-only SSH, automatic security updates |
| `provision-azure.sh` | Creates the resource group, VM and network rules (22 from your address only, 80, 443) |
| `deploy.sh` | One release: build, approve, copy images, back up, migrate, restart, smoke-test |
| `smoke.mjs` | Smoke tests: health, headers, CSRF, sign-in, the smoke workspace, members, teams, sign-out |
| `rehearse-local.sh` | The whole procedure on your machine at `https://localhost:8443`, with throwaway secrets |

Images come from `infrastructure/docker/Dockerfile`:
- `folio-server` runs the API, and the worker, migration and operator commands.
- `folio-web` runs the Next.js standalone server.

Both are tagged with the commit SHA.

## First deploy

1. **Rehearse locally** (Docker Desktop): `bash infrastructure/staging/rehearse-local.sh` ends with `REHEARSAL PASSED`.
2. **Create the VM.** Sign in with `az login`, then run
   `ADMIN_CIDR=<your public IP>/32 bash infrastructure/staging/provision-azure.sh`. It prints the public IP.
3. **DNS.** Create an A record `staging-f.jocode.live` pointing at that IP. Wait until `nslookup staging-f.jocode.live` returns it. Caddy needs the record to obtain the certificate.
4. **Secrets.** SSH in as `folio`.
   - Create `/etc/folio/staging.env` from `staging.env.example`.
   - Replace every `replace-me` with a new random value (`openssl rand -base64 33 | tr -d '/+=' | cut -c1-40`).
   - `SECRET_KEYS` is the exception: `1:` followed by the output of `openssl rand -base64 32`.
   - Run `sudo chmod 600 /etc/folio/staging.env`.

   Keep a copy of the values in your password manager. The smoke-account email and password are also needed on your machine for step 6.
5. **Deploy.** From a clean checkout of the commit to release, run
   `SMOKE_EMAIL=... SMOKE_PASSWORD=... bash infrastructure/staging/deploy.sh folio@staging-f.jocode.live`.
   Type `deploy` when asked. On this first deploy the smoke tests stop at "smoke account signs in", because the account doesn't exist yet. Continue with step 6.
6. **Smoke account (once).** On the server:
   ```sh
   cd /opt/folio/infrastructure/staging
   sudo FOLIO_TAG=<sha> docker compose --env-file /etc/folio/staging.env run --rm operator create-smoke-account
   ```
   Then from your machine: `SMOKE_EMAIL=... SMOKE_PASSWORD=... node infrastructure/staging/smoke.mjs https://staging-f.jocode.live`. It ends with `all smoke checks passed`.
7. **Record** the release (SHA, time, smoke result) in `docs/review-log.md`.

## Later deploys

Repeat step 5. It takes a database backup first (`/var/backups/folio/pre-<sha>.dump`, root only), runs migrations as a one-off job, restarts the apps and runs the smoke tests.

## Rollback

Redeploy the previous images. The schema is never rolled back (deployment §4):

```sh
cd /opt/folio/infrastructure/staging
sudo FOLIO_TAG=<previous sha> docker compose --env-file /etc/folio/staging.env up -d --wait api worker web caddy
```

Images from before the worker became a service (M07) exit at once as `worker`: for those, leave `worker` out and run `docker compose ... stop worker`.

If data was damaged, restore the pre-release dump with `pg_restore` (full procedure: deployment §6, rehearsed in M10).

## Failed background work

An event whose handler failed five times waits for an operator. On the server:

```bash
cd /opt/folio/infrastructure/staging
sudo FOLIO_TAG=<sha> docker compose --env-file /etc/folio/staging.env exec worker \
  node apps/api/dist/operations/events-command.js list
sudo FOLIO_TAG=<sha> docker compose --env-file /etc/folio/staging.env exec worker \
  node apps/api/dist/operations/events-command.js replay <event-id> <handler>
```

Fix the cause first, then replay. Replaying is safe to repeat and is recorded in the workspace's audit log.

## Known limits (M03-C05)

- **Memory.** At idle the five containers used about 140 MiB in the local rehearsal; limits total 928 MiB plus 2 GiB swap. If the VM swaps heavily, move to `Standard_B2s` (4 GiB) by changing `SIZE` and recreating the VM, or resize it in the portal.
- **Backups.** Pre-release dumps stay on the server. Nightly encrypted off-site backups and the restore drill arrive in M10, after the backup storage is chosen (D48 open item).
- **Email.** The stack needs an SMTP provider (D11): `SMTP_HOST`, `SMTP_USER`, `SMTP_PASSWORD` and `MAIL_FROM_ADDRESS` in `staging.env`. Compose refuses to start without them. The rehearsal uses a local mail server in its place (`rehearsal.compose.yaml`).
- **Worker.** It runs as a service and is healthy only while its relay runs and PostgreSQL and Redis answer. A server set up before M07 needs `RELAY_DB_PASSWORD` in `/etc/folio/staging.env` before the next release; `deploy.sh` then creates the role.
- **Erasure.** A server set up before M11-C02 needs `ERASURE_DB_PASSWORD` in `/etc/folio/staging.env` before the next release; `deploy.sh` then creates the role. The volume `erasures` lists erased workspaces: never delete it, and run `reapply-erasures.js` after every restore.
- **Keys and files.** A server set up before December 2026 needs `SECRET_KEYS` and `SECRET_KEY_CURRENT` in `/etc/folio/staging.env` before the next release. The volume `blobs` holds files and is not part of the pre-release database dump.
- **Operator console.** Off while `OPERATOR_DB_PASSWORD` is not in `/etc/folio/staging.env`; `deploy.sh` creates its role either way.
- **Content Security Policy.** It blocks framing, plugins and foreign form targets; a script policy with nonces is open for the M09 security review. HSTS is added for production.
- **Build context.** The image build uses the working tree, including the uncommitted `pnpm-workspace.yaml`. `deploy.sh` refuses any other uncommitted change.
