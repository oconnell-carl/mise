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
   - Open the service in Railway -> **Volumes** -> **Add Volume**.
   - Set the **Mount Path** to `/data`.
   - Choose a volume size (1 GB is plenty for recipes, meal plans, and store prices).
   - Ensure the container's non-root `node` user (`uid 1000`) can write to `/data` (if your Railway project requires explicit volume ownership settings, verify `/api/health` returns `200` after deploy).

3. **Set service environment variables**
   - Open the service -> **Variables** and configure:
     - `NODE_ENV=production`
     - `MISE_DB_PATH=/data/mise.db`
   - Do **not** hardcode `HOST` (leaving it unset binds `0.0.0.0` automatically in production) and do **not** hardcode `PORT` unless you want to override Railway's assigned port.
   - No `.env` file or third-party API keys are required (`mise` boots cleanly with zero secrets).

4. **Configure public networking**
   - Open the service -> **Settings -> Networking -> Generate Domain** (or attach your own custom domain).
   - Railway terminates TLS at its edge proxy and forwards traffic to the container over HTTP with `X-Forwarded-Proto: https`.

5. **Enforce the single-replica rule for SQLite**
   - Open **Settings -> Deploy** and keep **Replicas** at **1**.
   - SQLite with a Railway Persistent Volume supports only a single writer instance. Running more than one replica against the same SQLite file risks lock contention and database corruption; Railway volumes also require single-replica deployments.
   - During redeployments with an attached volume, Railway sends `SIGTERM` to stop the old container before starting the new container on the volume. `mise` handles `SIGTERM` by draining requests and running `PRAGMA wal_checkpoint(TRUNCATE)` before exiting so deploys do not leave uncommitted WAL frames behind.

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

## Local container smoke test

You can build and test the exact production image locally with Docker:

```bash
docker build -t mise:local .
docker run --rm -p 3847:3847 -v mise-data:/data mise:local
```

Then check health in another terminal:

```bash
curl -i http://127.0.0.1:3847/api/health
```
