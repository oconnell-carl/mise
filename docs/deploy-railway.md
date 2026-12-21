# Deploying `mise` on Railway (Hobby)

`mise` runs as a single Node 22 web service serving both the Express 5 API and the built Vite frontend from one process, backed by a persistent SQLite database (`node:sqlite` in WAL mode). No external database, cache, or API keys are required.

## Architecture summary

- **Build**: `Dockerfile` (multi-stage `node:22-slim`, clean `npm ci`, builds `dist/client` via `npm run build`, runs as non-root user `node`).
- **Railway config**: `railway.json` selects the `DOCKERFILE` builder, sets `healthcheckPath` to `/api/health`, and uses `restartPolicyType: "ON_FAILURE"`.
- **Network binding & reverse proxy**: When `NODE_ENV=production` or `RAILWAY_ENVIRONMENT` is set, the server automatically binds `0.0.0.0`, listens on Railway's injected `PORT` (default `3847`), and enables Express `trust proxy` (`1` hop) so `req.secure` and client IPs reflect Railway's reverse proxy headers. Explicit `HOST` always overrides the default.
- **Graceful shutdown**: On `SIGTERM` or `SIGINT`, the server stops accepting new connections, drains active HTTP requests within a bounded timeout (10 s), checkpoints SQLite (`PRAGMA wal_checkpoint(TRUNCATE)`), closes the database cleanly, and exits.

## Step-by-step Railway Hobby setup

1. **Create a Railway project from GitHub**
   - In Railway, choose **New Project -> Deploy from GitHub Repo** and connect the `mise` repository.
   - Railway automatically detects `railway.json` and `Dockerfile`.

2. **Attach a Persistent Volume**
   - Open the service in Railway -> **Volumes** -> **Add Volume** (or via CLI: `railway volume add --service mise --mount-path /data --json`).
   - Set the **Mount Path** to `/data`.
   - Choose a volume size (1 GB is plenty for recipes, meal plans, and store prices).
   - Set `RAILWAY_RUN_UID=0` in service **Variables** so the container can create and write `/data/mise.db` cleanly on Railway's mounted volume without permission errors (`EACCES`).

3. **Set service environment variables**
   - Open the service -> **Variables** and configure:
     - `NODE_ENV=production`
     - `MISE_DB_PATH=/data/mise.db`
     - `RAILWAY_RUN_UID=0`
     - `MISE_INVITE_CODE=<your-family-invite-code>` *(optional — when set, new signups require this shared code; leave unset for open signup)*
   - Authentication (`MISE_AUTH_REQUIRED`) is enabled **automatically** whenever `RAILWAY_ENVIRONMENT` is present (so all user data routes require a signed-in 30-day `HttpOnly` session cookie while `/api/health` and `/api/auth/*` remain reachable).
   - Do **not** hardcode `HOST` (leaving it unset binds `0.0.0.0` automatically in production) and do **not** hardcode `PORT` unless you want to override Railway's assigned port.
   - No `.env` file or third-party API keys are required (`mise` boots cleanly with zero secrets).

4. **Configure public networking and target port**
   - Open the service -> **Settings -> Networking -> Generate Domain** (or attach a custom domain via `railway domain`).
   - **Important port check:** Railway injects `PORT=8080` at runtime (not `3847`), so `mise` listens on `0.0.0.0:8080`. Ensure the domain's **Target Port** matches the port logged at startup (`8080` — e.g. `railway domain --port 8080` or `railway domain update <domain> --port 8080`). A mismatched target port causes Railway's edge proxy to return `502 Application failed to respond`.
   - Railway terminates TLS at its edge proxy and forwards traffic to the container over HTTP with `X-Forwarded-Proto: https`, activating HSTS and `Secure` session cookies automatically.

5. **Enforce the single-replica rule for SQLite (EU West)**
   - Open **Settings -> Deploy** and keep **Replicas** at **1** (e.g. `europe-west4-drams3a` / `ams` for low latency to Ireland).
   - SQLite with a Railway Persistent Volume supports only a single writer instance. Running more than one replica against the same SQLite file risks lock contention and database corruption; Railway volumes also require single-replica deployments.
   - During redeployments with an attached volume, Railway sends `SIGTERM` to stop the old container before starting the new container on the volume. `mise` handles `SIGTERM` by draining requests and running `PRAGMA wal_checkpoint(TRUNCATE)` before exiting so deploys do not leave uncommitted WAL frames behind.
   - **GitHub auto-deploys & PR previews:** Connecting the GitHub repository (`main` branch) auto-deploys merged changes to `production`. Project-level Railway PR preview environments are currently **enabled** on pull requests (observed on PRs `#109`, `#111`–`#113`, `#115`–`#117`, `#119`) and can be toggled in Railway project settings. Public docs and PR cards continue to omit project/service UUIDs, live instance URLs, and secrets.
   - **Config as Code note:** `railway.json` is supported by Railway until `2027-01-01`; you can optionally migrate to Railway IaC (`.railway/railway.ts`) later with `railway config migrate`.

## Healthcheck verification

Railway polls `GET /api/health` (configured in `railway.json`) before routing traffic to a deployment. The endpoint runs a live `SELECT 1` query against SQLite and returns `Cache-Control: no-store`.

Verify manually after deploy:

```bash
curl -i https://<your-service>.up.railway.app/api/health
```

Expected healthy response (`HTTP/2 200`):

```json
{
  "ok": true,
  "app": "mise",
  "db": "ok",
  "timestamp": "2026-12-16T12:00:00.000Z"
}
```

If SQLite is unavailable or cannot be queried, `/api/health` returns `HTTP/2 503`:

```json
{
  "ok": false,
  "app": "mise",
  "db": "error",
  "timestamp": "2026-12-16T12:00:00.000Z"
}
```

## SQLite backup and restore

Because `mise` runs SQLite in **WAL mode** (`PRAGMA journal_mode = WAL`), **never** copy `/data/mise.db` directly with `cp` while the app is serving writes — doing so can miss frames in `mise.db-wal` and produce a corrupt backup.

The `node:22-slim` image does not include the `sqlite3` CLI binary, so use Node's built-in `node:sqlite` with `VACUUM INTO` for a consistent, online, standalone snapshot.

### Create and download a WAL-safe backup

1. Install and link the [Railway CLI](https://docs.railway.com/guides/cli) (`railway login && railway link`).
2. Create a consistent online snapshot on the volume via `VACUUM INTO`:

```bash
railway ssh -- node -e "import { DatabaseSync } from 'node:sqlite'; const db = new DatabaseSync('/data/mise.db'); db.exec(\"VACUUM INTO '/data/mise-backup.db'\"); db.close();"
```

3. Stream the backup file to your local machine and remove the temporary copy from the volume:

```bash
railway ssh -- sh -c "gzip -c /data/mise-backup.db | base64" | base64 --decode | gunzip > mise-backup-$(date +%F).db
railway ssh -- rm -f /data/mise-backup.db
```

4. Verify the downloaded backup locally before relying on it:

```bash
node -e "import { DatabaseSync } from 'node:sqlite'; const db = new DatabaseSync('./mise-backup.db'); console.log(db.prepare('PRAGMA integrity_check').all()); db.close();"
```

### Restore a backup

Never overwrite or delete the active `/data/mise.db` (or its `-wal`/`-shm` sidecars) while the Node server is still running against it — doing so can mix live WAL frames with the restored file and corrupt the database. Instead, stage the backup under a new filename and switch `MISE_DB_PATH` so Railway gracefully stops the old container before opening the restored database:

1. Upload the verified backup file to a new path on the volume (leaving the live DB untouched):

```bash
gzip -c mise-backup-YYYY-MM-DD.db | base64 | railway ssh -- sh -c "base64 -d | gunzip > /data/mise-restored-YYYY-MM-DD.db"
```

2. Verify integrity of the staged file on the volume before switching:

```bash
railway ssh -- node -e "import { DatabaseSync } from 'node:sqlite'; const db = new DatabaseSync('/data/mise-restored-YYYY-MM-DD.db'); console.log(db.prepare('PRAGMA integrity_check').all()); db.close();"
```

3. In Railway -> **Variables**, update `MISE_DB_PATH` to `/data/mise-restored-YYYY-MM-DD.db` and deploy. Railway sends `SIGTERM` to cleanly drain and close the previous container before the new container opens the restored database.

4. Confirm health and data on the restored deployment:

```bash
curl -fsS https://<your-service>.up.railway.app/api/health
```

5. Once verified, remove the superseded old database and its sidecar files (only after the new container is serving from the restored path):

```bash
railway ssh -- rm -f /data/mise.db /data/mise.db-wal /data/mise.db-shm
```

## Railway CLI quick reference

If you prefer managing the deployment from the [Railway CLI](https://docs.railway.com/guides/cli):

```bash
# Provision project, service, volume, variables, and public domain
railway init --name mise
railway add --service mise --json
railway volume add --service mise --mount-path /data --json
railway variable set NODE_ENV=production MISE_DB_PATH=/data/mise.db RAILWAY_RUN_UID=0 --service mise --skip-deploys
railway domain --service mise --port 8080 --json

# Optional: gate signups with a shared friends-and-family invite code
railway variable set MISE_INVITE_CODE="<your-code>" --service mise

# Deploy current branch and wait for terminal build verdict
railway up --ci -m "Deploy mise"

# Inspect live status, deployments, and runtime logs
railway deployment list --service mise --limit 5 --json
railway logs --service mise --lines 50
```

## Local production smoke test

### Option A: Directly with Node 22 (no Docker required)

Test the built production bundle, auth wall, invite code, and security headers against a throwaway SQLite file without touching `data/mise.db`:

```bash
npm run build
NODE_ENV=production \
MISE_AUTH_REQUIRED=true \
MISE_INVITE_CODE=family-test \
MISE_DB_PATH=/tmp/mise-prod-test.db \
HOST=127.0.0.1 \
npm start
```

Open `http://127.0.0.1:3847` (or set `HOST=0.0.0.0` to test from a phone on the same network/tailnet).

### Option B: With Docker

You can also build and test the exact production image locally with Docker:

```bash
docker build -t mise:local .
docker run --rm -p 3847:3847 -v mise-data:/data mise:local
```

Then check health in another terminal:

```bash
curl -i http://127.0.0.1:3847/api/health
```
