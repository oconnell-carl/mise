# mise

Self-hosted recipe, budgeting, nutrition, weekly meal planning, and Irish supermarket shopping list app with Cooking for Engineers tabular recipe view, supporting both local single-household hosting and multi-user Railway deployment.

## Commands

- `npm run dev` — start API server (`:3847`) and Vite client (`:5173`) concurrently
- `npm run build` — build production client (`dist/client`) and typecheck
- `npm start` — run production server on `0.0.0.0:3847` (default when `NODE_ENV=production` or `RAILWAY_ENVIRONMENT` is set; local dev defaults to `127.0.0.1:3847`, and explicit `HOST` always overrides)
- `npm test` — run Vitest unit, integration, invariant, and property-based suite
- `npm run test:coverage` — run Vitest with V8 coverage and write machine-readable `coverage/coverage-summary.json` (gitignored)
- `npm run test:e2e` — build client and run Playwright browser E2E smoke tests across desktop and mobile viewports against isolated temporary SQLite databases (`MISE_DB_PATH`)
- `npm run typecheck` — run `tsc --noEmit`
- `npm run lint` — run ESLint flat config + custom `mise` architecture/code-quality guardrails (`eslint-rules/mise-guardrails.mjs`) and enforced zero-warning cyclomatic complexity ratchet (`max: 20` default, per-file legacy ceilings)
- `npm run lint:metrics` — run ESLint complexity reporting across `src/` as JSON (`npm run -s lint:metrics`) for deterministic worst-function complexity measurement
- `npm run verify:runtime` — run ephemeral, zero-key local server smoke verification (including a scrubbed-env child boot) across core API/domain flows
- `npm run preview:pr` — build the client and boot an isolated temporary-DB PR preview server on `127.0.0.1:3848` (override with `PREVIEW_PORT`/`PREVIEW_HOST`; never touches `data/mise.db` and needs zero `.env` secrets)

## Architecture

- `src/shared/` — pure domain modules (types, unit conversion, cost/nutrition/shopping list calculations, Cooking for Engineers `buildCfeTable`, weekly meal planner). Cannot import `client` or `server`.
- `src/server/` — Express 5 API, `node:sqlite` persistence (`data/mise.db` locally or `MISE_DB_PATH` such as `/data/mise.db` on a single-replica Railway Persistent Volume), SSRF-safe read-only URL recipe importer, and polite read-only Irish supermarket price fetcher with local fallback (multi-user deployment adds built-in `node:crypto.scrypt` + 30-day `HttpOnly` cookie auth and optional `MISE_INVITE_CODE` per `docs/decisions.md`). Cannot import `client`.
- `src/client/` — React 19 + Tailwind CSS v4 mobile-first 4-tab UI (`Plan`, `Recipes`, `Shop`, `Profile`) with original `mise` editorial-kitchen design system (linen/ivory surfaces, espresso ink, burnt copper & dried herb accents, Fraunces + Instrument Sans typography), shared UI primitives in `src/client/components/ui/`, and lifecycle-safe hooks in `src/client/hooks/`. Cannot import `server`; `useEffect` and raw browser timers are confined to `src/client/hooks/` (and `src/client/download.ts` for blob/print cleanup).
- `tests/` — Vitest unit, integration, structural invariant (`tests/invariants.test.ts`), and `fast-check` property-based tests (`tests/properties.test.ts`).
- `e2e/` — Playwright browser E2E smoke suite (desktop and 390px mobile flows) running against per-test isolated temporary SQLite databases (`MISE_DB_PATH`).
- `docs/feature-map.md` — user-facing feature map and T3 browser preview verification checklist.

## Code Quality Guardrails

- Deterministic checks live in `eslint.config.mjs`, `eslint-rules/mise-guardrails.mjs`, and `tests/invariants.test.ts`.
- Zero comments across `src/`, `tests/`, `scripts/`, `e2e/`, and `playwright.config.ts` (`mise/no-comments`); express intent through clear names, types, and tests.
- No `eslint-disable`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`, or `any` suppressions; fix root causes instead.
- Zero-key local simulation (`D40`): the app, `npm run verify:runtime`, and `npm run preview:pr` must boot and run cleanly in a fresh worktree with zero `.env` files or external secrets. Never commit personal hostnames, tailnet domains, or LAN IPs to this public repository.

## Invariants

- See `docs/intent.md` and `REVIEW.md`.
- Single source of truth for recipes: Standard and Cooking for Engineers views both render from `recipe.ingredients` + `recipe.steps`.
- Never silently exceed a weekly budget cap or include a blocked allergen.
- Multi-user isolation & ownership: never leak one user's settings, meal plans, shopping check-offs, favourites, store-price overrides, or credentials to another user, and never allow non-owners to overwrite or delete another user's contributed recipes while keeping the community recipe library shared.
- Outbound network requests are strictly read-only public fetches (recipe URLs and public Irish supermarket pages) with SSRF protection and clean local fallback; never send household data or credentials to third-party SaaS, analytics, or auth providers.
