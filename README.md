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

## Production deployment (Railway Hobby)

`mise` ships with a multi-stage Node 22 [Dockerfile](Dockerfile), [railway.json](railway.json), built-in `node:crypto.scrypt` email/password authentication with 30-day `HttpOnly` session cookies, an optional `MISE_INVITE_CODE` signup gate, HTTP security headers, per-IP rate limiting, and graceful SQLite WAL shutdown on a single-replica Railway Persistent Volume (`/data/mise.db`).

See [docs/deploy-railway.md](docs/deploy-railway.md) for the full Railway setup, CLI commands, and WAL-safe backup/restore runbook.

## Features

- **Weekly Meal Planner**: 7-day dinner planner with EUR budget cap, individual meal swaps, day locking, past-week history, dietary/allergen filters, and kitchen appliance filtering.
- **Recipes & Cooking for Engineers View**: Shared community recipe library (starter catalog + manual entry + external URL & public YouTube import with timestamp links), live portion scaling, per-serving cost & nutrition, tap-to-start kitchen countdown timers, and a Cooking for Engineers tabular view with dual-unit toggle and PNG/print export.
- **Multi-User Accounts (Production)**: Built-in email/password auth with persistent 30-day sessions, optional invite-code gating, per-user meal plans, settings, shopping check-offs, recipe favourites, and store-price overrides, plus creator-only edit/delete on shared community recipes.
- **Irish Supermarkets**: Tesco Ireland, Dunnes Stores, SuperValu (with polite read-only public price refresh and local fallback), plus local editable catalogues for Aldi Ireland and Lidl Ireland.
- **Aisle-Grouped Shopping List**: Automatically merges ingredients across your planned week, estimates supermarket basket cost, and supports in-store check-off.
