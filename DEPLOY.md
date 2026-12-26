# Deploying Folio CRM

For a quick setup, see [local, staging and production](README.md#local-staging-and-production). This guide covers production.

This guide puts Folio on one Linux server with Docker, on Azure, AWS, Google Cloud or any other provider. The server
runs the whole stack: PostgreSQL, Redis, the API, the background worker, the web app and Caddy, which handles HTTPS
with automatic certificates.

Setup takes about 30 minutes. Most of it is waiting for the server, DNS and the first build.

**Contents:** [1. What you need](#1-what-you-need) · [2. Create the server](#2-create-the-server) ·
[3. Prepare the server](#3-prepare-the-server) · [4. Install Folio](#4-install-folio) · [5. Check it works](#5-check-it-works) ·
[6. Backups](#6-backups) · [7. Updates and rollback](#7-updates-and-rollback) · [8. Troubleshooting](#8-troubleshooting)

---

## 1. What you need

| Item | Details |
|---|---|
| **Server** | Ubuntu 24.04 LTS, 64-bit x86 (amd64). **2 vCPU and 4 GiB of memory** recommended. 2 GiB works if you add swap (step 3). 30 GB disk |
| **Domain** | A host name you control, such as `crm.example.com` |
| **Email provider** | SMTP login details from any provider (for example Amazon SES, Azure Communication Services, SendGrid, Mailgun, Postmark, Brevo). Folio sends sign-up, password-reset, invitation and reminder emails, and **will not start without them** |
| **Your computer** | An SSH client and the SSH key for the server |

Tested on amd64. The images are also built for arm64 (AWS Graviton, Azure Ampere, GCP Tau T2A), but that has not
been tested.

Ports: the server must accept **80 and 443** from everyone (80 is needed to obtain and renew the certificate), and
**22** (SSH) from your own address only. PostgreSQL and Redis are never exposed.

---

## 2. Create the server

Pick your provider, create the server, then continue with step 3. Write down the server's **public IP address**.

### Azure

Using the [Azure CLI](https://learn.microsoft.com/cli/azure/install-azure-cli) (`az login` first):

```sh
az group create --name folio-rg --location eastus
az vm create --resource-group folio-rg --name folio \
  --image Ubuntu2404 --size Standard_B2s --os-disk-size-gb 30 \
  --admin-username folio --generate-ssh-keys --public-ip-sku Standard
az vm open-port --resource-group folio-rg --name folio --port 80 --priority 1010
az vm open-port --resource-group folio-rg --name folio --port 443 --priority 1020
```

The `publicIpAddress` in the output is your IP. It is static with the Standard SKU. In the portal, limit the SSH
rule (port 22) in the network security group to your own IP.

### AWS

In the EC2 console, choose **Launch instance**:

1. **AMI:** Ubuntu Server 24.04 LTS (64-bit x86). **Type:** `t3.medium` (4 GiB), or `t3.small` (2 GiB) with swap.
2. **Key pair:** create or choose one, and keep the `.pem` file.
3. **Network settings → security group:** allow SSH from *My IP*, and HTTP and HTTPS from *Anywhere*.
4. **Storage:** 30 GiB gp3. Launch.
5. **Elastic IPs → Allocate**, then **Associate** it with the instance. Without this, the IP changes when the
   instance stops.

The SSH user is `ubuntu`. Amazon Lightsail works the same way: pick an Ubuntu 24.04 instance with 4 GB, attach a
static IP, and open ports 80 and 443 in its *Networking* tab.

### Google Cloud

Using the [gcloud CLI](https://cloud.google.com/sdk/docs/install) (`gcloud init` first):

```sh
gcloud compute addresses create folio-ip --region us-central1
gcloud compute instances create folio --zone us-central1-a \
  --machine-type e2-medium --boot-disk-size 30GB \
  --image-family ubuntu-2404-lts-amd64 --image-project ubuntu-os-cloud \
  --address folio-ip --tags folio-web
gcloud compute firewall-rules create folio-web --allow tcp:80,tcp:443 --target-tags folio-web
gcloud compute addresses describe folio-ip --region us-central1 --format 'value(address)'
```

The last command prints your static IP. Connect with `gcloud compute ssh folio --zone us-central1-a`.

### Any other server

Any VPS or dedicated server works (DigitalOcean, Hetzner, Linode, OVH, a machine in your office), provided it meets
[section 1](#1-what-you-need): a public IPv4 address, ports 80 and 443 reachable, Ubuntu 24.04 or another Linux
distribution that Docker supports.

---

## 3. Prepare the server

**DNS first**, because it can take a while to propagate. At your DNS provider, create an **A record** for your host
name (for example `crm`) pointing to the server's public IP. If you use Cloudflare, set it to **DNS only** (grey
cloud); see [Troubleshooting](#8-troubleshooting).

Then connect (`ssh folio@<ip>`, `ssh -i key.pem ubuntu@<ip>` on AWS, or `gcloud compute ssh` on GCP) and run:

```sh
# Docker Engine and the Compose plugin
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER"

# Swap: lets the image build finish on small servers, and absorbs spikes
sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab

# Security updates installed automatically
sudo apt-get install -y unattended-upgrades git

exit   # log out and back in, so the docker group applies
```

Reconnect and check: `docker compose version` should print v2.20 or later.

---

## 4. Install Folio

**Get the code** into `/opt/folio`:

```sh
sudo mkdir -p /opt/folio && sudo chown "$USER": /opt/folio
git clone <your repository URL> /opt/folio
```

For a private repository, use a read-only SSH [deploy key](https://docs.github.com/authentication/connecting-to-github-with-ssh/managing-deploy-keys).
Clone a clean checkout so local secrets and backups stay on your computer.

**Create the settings file.** Replace the domain with yours. Node runs inside Docker, so nothing else needs installing:

```sh
cd /opt/folio/infrastructure/release
docker run --rm -u "$(id -u):$(id -g)" -v "$PWD:/w" -w /w node:22-alpine \
  node init-env.mjs --env production --domain crm.example.com
```

This writes `.env` with fresh random passwords. **Save a copy of it in your password manager:** the database only
accepts the passwords it was created with.

**Add your email provider.** Open `.env` (`nano .env`) and fill in:

```ini
SMTP_HOST=smtp.your-provider.com
SMTP_PORT=587                # 587 (STARTTLS) or 465 (TLS); unencrypted is refused
SMTP_USER=...
SMTP_PASSWORD=...
MAIL_FROM_ADDRESS=crm@example.com   # an address your provider lets you send from
```

Then protect the file: `chmod 600 .env`.

**Check DNS** before starting. This must print your server's IP:

```sh
getent hosts crm.example.com
```

**Build and start:**

```sh
docker compose up -d --build --wait
```

The first build takes 5 to 15 minutes, depending on the server. The command returns when every service is healthy.
Migrations run automatically before the API starts.

---

## 5. Check it works

1. Open `https://crm.example.com`. The browser should show a padlock, with no warning.
2. Register an account and confirm that the verification email arrives.
3. Run the automated smoke test from the server:

   ```sh
   docker compose run --rm operator create-smoke-account
   domain=$(sed -n 's/^FOLIO_DOMAIN=//p' .env)
   # The test reaches Caddy on this server directly (127.0.0.1), with your domain's certificate.
   grep -E '^SMOKE_(EMAIL|PASSWORD)=' .env | docker run --rm --network host --env-file /dev/stdin \
     --add-host "$domain:127.0.0.1" -v "/opt/folio/infrastructure/staging:/s:ro" \
     node:22-alpine node /s/smoke.mjs "https://$domain"
   ```

   It should end with `all smoke checks passed`.
4. **Turn on HSTS** once HTTPS works. HSTS tells browsers to always use HTTPS for your domain. In `.env`, set
   `FOLIO_HSTS=max-age=31536000`, then run `docker compose up -d caddy`.

**Optional:** `docker compose run --rm demo` loads a fictional demo workspace. Sign in with `DEMO_EMAIL` and
`DEMO_PASSWORD` from `.env`. Keep demo data off a server that real customers use.

---

## 6. Backups

Back up nightly and keep a copy **off the server**:

```sh
crontab -e
# add this line: back up at 02:15 every night
15 2 * * * cd /opt/folio/infrastructure/release && mkdir -p backups && bash backup.sh >> backups/backup.log 2>&1
```

`backup.sh` writes `backups/folio-<time>.dump`, checks that it can be restored, and deletes backups older than
30 days. Copy them off the server with your provider's storage, for example in the same cron job:

| Provider | Copy command (after installing its CLI and granting the server write access) |
|---|---|
| Azure | `az storage blob upload-batch -d folio-backups -s backups --account-name <account> --auth-mode login` |
| AWS | `aws s3 sync backups s3://<bucket>/folio/` |
| Google Cloud | `gcloud storage rsync backups gs://<bucket>/folio` |
| Any | `rsync -a backups/ <user>@<backup-host>:folio-backups/` |

To encrypt backups, install [age](https://age-encryption.org) and set `BACKUP_AGE_RECIPIENT=age1...` in the cron line.
Keep the private key off the server.

**Restore** (replaces all data, and asks you to type `restore`):

```sh
bash restore.sh backups/folio-<time>.dump
```

Practise a restore once before you rely on it. The [release runbook](infrastructure/release/README.md#backups-and-restore)
has the details.

---

## 7. Updates and rollback

**Update to a new version:**

```sh
cd /opt/folio
git pull
cd infrastructure/release
bash backup.sh
sed -i "s/^FOLIO_TAG=.*/FOLIO_TAG=$(git rev-parse --short HEAD)/" .env
docker compose up -d --build --wait
```

Tagging images with the commit keeps the previous images on the server. Migrations only add to the database, so the
previous version still runs on the new schema.

**Roll back:** set `FOLIO_TAG` in `.env` back to the previous commit, then run `docker compose up -d --wait`
(without `--build`). If data was damaged, restore the backup taken before the update.

**Clean up old images** now and then: `docker image prune -a` (removes images not used by a running container).

---

## 8. Troubleshooting

Start with `docker compose ps` (look for anything not `healthy`), then `docker compose logs --tail 50 <service>`.

| Symptom | Cause and fix |
|---|---|
| `required variable SMTP_USER is missing a value` (or another variable) | A required line in `.env` is empty. Fill it in, then run `up` again |
| Browser shows a certificate warning, or the site does not load | Caddy could not get a certificate. Check `docker compose logs caddy`. Usually DNS does not point at the server yet (`getent hosts <domain>`), or port 80 or 443 is closed in the cloud firewall or security group. Caddy retries by itself once the cause is fixed |
| Build stops with `killed` or exit code 137 | Out of memory. Add swap (step 3) or use a server with 4 GiB |
| `port is already allocated` for 80 or 443 | Another web server is running. Stop it, for example `sudo systemctl disable --now nginx apache2` |
| `api` or `worker` stays unhealthy | Read `docker compose logs api worker`. Each names the setting it refuses, such as an SMTP port with no encryption |
| No emails arrive | Check `docker compose logs worker` for SMTP errors. Confirm the provider login, and that `MAIL_FROM_ADDRESS` is a sender or domain your provider has verified. Use port 587 or 465; many clouds block port 25 |
| Sign-in or forms fail with "forbidden" (403) | The site is opened at a different address than `WEB_ORIGIN` in `.env`. They must match exactly, including `https://` and any port. Fix it, then run `docker compose up -d` |
| Database password errors after editing `.env` | The database keeps the passwords it was created with. Put the old values back, or change them as described in the [runbook](infrastructure/release/README.md#change-a-password) |
| Everyone gets rate-limited at once behind Cloudflare or a load balancer | Folio trusts client addresses from Caddy only, so behind another proxy every user appears as that proxy. Use DNS only (no proxy) in front of Caddy |
| `bash\r: No such file` when running a script | The scripts were copied with Windows line endings. Run `sed -i 's/\r$//' *.sh`, or copy them with `git clone` |

### Useful commands

```sh
docker compose ps                         # status
docker compose logs -f api worker         # follow the logs
docker compose restart api                # restart one service
docker compose down                       # stop everything (data is kept)
docker compose exec postgres sh -c 'psql -U postgres -d "$POSTGRES_DB"'   # database shell
```

### What this setup is, and is not

- **One server.** Updates and restarts briefly interrupt users. The hardware fits a small business; measure before
  growing.
- **No monitoring is wired up.** Add an uptime check from outside (for example UptimeRobot or your cloud's monitor)
  against `https://<domain>/api/v1/health/ready`.
- **Not for container services** such as ECS, Azure Container Apps or Cloud Run. Those need managed PostgreSQL and
  Redis and a different setup, which this guide does not cover.
- **Real customers:** workspace erasure (M11) and the legal decisions on jurisdiction and retention are still open.
  See [progress](docs/progress.md).
