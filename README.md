# mise

Self-hosted recipe, budgeting, nutrition, weekly meal planning, and Irish supermarket shopping list app (EUR) with a **Cooking for Engineers** tabular recipe view — supporting both local single-household hosting and multi-user production deployment on Railway.

## Quick start (local)

```bash
npm install
npm run build
npm start
```

Open `http://127.0.0.1:3847` locally (single-household zero-key mode; no `.env` required). For development with hot reload:

```bash
npm run dev
```

## Testing & Playwright E2E

Run static checks, unit/property tests, and the ephemeral local runtime smoke check:

```bash
npm run lint
npm run typecheck
npm test
npm run verify:runtime
```

### Browser E2E setup (clean checkouts & CI)

`npm run test:e2e` builds `dist/client` and runs Playwright desktop (`1280×800`) and mobile (`390×844`) specs against per-test isolated temporary SQLite databases (`MISE_DB_PATH` under `os.tmpdir()`; `data/mise.db` is never touched) with external browser requests blocked so execution stays completely offline.

On a clean checkout without pre-installed Chrome/Chromium, install Playwright's managed Chromium binary once before running the suite:

```bash
npx playwright install chromium
npm run test:e2e
```

On minimal Linux hosts or CI runners without system browser libraries (for example, GitHub Actions `ubuntu-latest`), install OS dependencies alongside Chromium:

```bash
npx playwright install --with-deps chromium
npm run test:e2e
```

`playwright.config.ts` resolves the browser binary in order:

1. `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` when set to an explicit binary path.
2. Playwright's managed Chromium binary installed by `npx playwright install chromium`.
3. System Google Chrome fallback (`channel: 'chrome'` at `/usr/bin/google-chrome`, `/usr/bin/google-chrome-stable`, or `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`) if managed Chromium is absent.

CI: `.github/workflows/ci.yml` installs Chromium via `npx playwright install --with-deps chromium` and runs `npm run test:e2e` offline (`MISE_E2E_OFFLINE=true`, zero `.env` secrets) alongside `lint`, `typecheck`, `test`, `build`, `verify:runtime`, and `.github/cstack/test-tier-floor.py` on every pull request and push to `main`.

## Production deployment (Railway Hobby)

`mise` ships with a multi-stage Node 22 [Dockerfile](Dockerfile), [railway.json](railway.json), built-in `node:crypto.scrypt` email/password authentication with 30-day `HttpOnly` session cookies, an optional `MISE_INVITE_CODE` signup gate, HTTP security headers, per-IP rate limiting, and graceful SQLite WAL shutdown on a single-replica Railway Persistent Volume (`/data/mise.db`).

See [docs/deploy-railway.md](docs/deploy-railway.md) for the full Railway setup, CLI commands, and WAL-safe backup/restore runbook.

## Features

- **Weekly Meal Planner**: 7-day dinner planner with EUR budget cap, individual meal swaps, day locking, past-week history, dietary/allergen filters, and kitchen appliance filtering.
- **Recipes & Cooking for Engineers View**: Shared community recipe library (starter catalog + manual entry + external URL & public YouTube import with timestamp links), live portion scaling, per-serving cost & nutrition, tap-to-start kitchen countdown timers, and a Cooking for Engineers tabular view with dual-unit toggle and PNG/print export.
- **Multi-User Accounts (Production)**: Built-in email/password auth with persistent 30-day sessions, optional invite-code gating, per-user meal plans, settings, shopping check-offs, recipe favourites, and store-price overrides, plus creator-only edit/delete on shared community recipes.
- **Irish Supermarkets**: Tesco Ireland, Dunnes Stores, SuperValu (with polite read-only public price refresh and local fallback), plus local editable catalogues for Aldi Ireland and Lidl Ireland.
- **Aisle-Grouped Shopping List**: Automatically merges ingredients across your planned week, estimates supermarket basket cost, and supports in-store check-off.
