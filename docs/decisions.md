# Decisions

Architectural decisions and non-obvious external constraints for `mise`. Record
constraints here rather than in inline code comments (`mise/no-comments`).

## 2026-12-08 — Local-first SQLite with zero external accounts

- Data lives in a local SQLite database (`data/mise.db`) via Node's built-in
  `node:sqlite` module, served by one local Express 5 process (`127.0.0.1:3847`).
- Outbound network requests are strictly read-only public fetches (recipe URL
  imports and public Irish supermarket price lookups) guarded against SSRF
  (blocking private, loopback, link-local, and tailnet hosts) with clean local
  fallbacks.

## 2026-12-08 — Deterministic trust-pyramid guardrails

- Strict layer import boundaries (`src/shared/` -> no client/server; `src/client/`
  and `src/server/` cannot cross-import), zero inline comments across `src/`,
  `tests/`, `scripts/`, `e2e/`, and `playwright.config.ts`, zero lint/type
  suppressions, and confined client hooks/timers are enforced by
  `eslint.config.mjs`, `eslint-rules/mise-guardrails.mjs`, and
  `tests/invariants.test.ts`.
- `src/client/download.ts` is the sole explicit allowlist for a blob/print
  cleanup timer outside `src/client/hooks/`.

## 2026-12-10 — CI runs lint and ephemeral runtime verification

- `.github/workflows/ci.yml` executes `npm run lint`, `npm run typecheck`,
  `npm test`, `npm run build`, and `npm run verify:runtime` so every pull request
  proves static guardrails, unit/property invariants, production bundle build,
  and end-to-end loopback API/DB flows.

## 2026-12-16 — Multi-user Railway Hobby hosting with SQLite WAL and built-in auth

- Owner-approved scope expansion from local-only single-household hosting to
  supporting both local single-household hosting (MacBook/NUC over Tailscale)
  and self-hosted multi-user production hosting on Railway Hobby for friends and
  family.
- **Persistence & topology**: SQLite in WAL mode via `node:sqlite` on a Railway
  Persistent Volume (`/data/mise.db` via `MISE_DB_PATH`), strictly **single
  replica** so there are no concurrent multi-node SQLite writers and zero
  external database dependencies. Local zero-key boot (`data/mise.db`, D40) is
  preserved unchanged.
- **Authentication & signup gating**: Built-in email + password authentication
  using Node's `node:crypto.scrypt` password hashing and 30-day `HttpOnly`
  session cookies, plus an optional `MISE_INVITE_CODE` environment variable to
  gate new signups. Uses zero external auth SaaS, OAuth providers, or paid keys.
- **Community library & per-user isolation**: Recipes live in a shared community
  library where any user can browse, scale, and favourite recipes, while edit
  and delete permissions on user-contributed recipes are strictly restricted to
  their creator. Household settings, weekly meal plans, shopping list
  check-offs, recipe favourites, store-price overrides, and auth credentials are
  strictly isolated per user and never leaked across accounts.
- **Production deployment specifics (verified live)**: Deployed on Railway Hobby
  in EU West (`europe-west4-drams3a` / `ams`, 1 replica) via multi-stage Node 22
  `Dockerfile` linked to GitHub `main` auto-deploys, with Railway PR preview
  environments currently enabled on pull requests (observed on PRs `#109`,
  `#111`–`#113`, `#115`–`#117`, `#119`). Uses `RAILWAY_RUN_UID=0` so the mounted
  `/data` volume is writable on boot, and routes the Railway public domain to
  Railway's injected runtime port (`8080`). Public docs and PR cards continue to
  omit live instance URLs, project/service UUIDs, and secrets to keep
  public-repo hygiene clean.

## 2026-12-20 — €0.01 store price floor and "€0 means unpriced" rule

- **Write-side €0.01 minimum store price floor (`MIN_STORE_PRICE_EUR`)**: Every
  valid supermarket pack price must satisfy `priceEur > 0`,
  `round2(priceEur) >= 0.01` (upper bound `€500`), and `packSize > 0`. This
  floor is enforced across `PUT /api/stores/:storeId/prices/:ingredientId`,
  `POST /api/ingredients` (when `initialPrice` is supplied), `ProfileTab`, and
  `ResolveIngredientSheet` so sub-cent inputs (such as `0.004`) cannot round
  down to `€0.00` and masquerade as priced rows.
- **Read-side "€0 means unpriced" rule (non-mutating)**: Missing store price
  rows and any legacy on-disk SQLite rows with `priceEur <= 0`, sub-cent prices
  that round below `€0.01`, or `packSize <= 0` are treated as unpriced by
  `hasValidStorePrice` (`src/shared/calculations.ts`) and
  `hasPositiveStorePrice` (`src/shared/ingredientResolution.ts`) without
  mutating or deleting SQLite rows on read.
- **Explicit surfacing**: Unpriced items are tracked in
  `missingPriceIngredientIds` on both `RecipeMetrics` and `ShoppingListSummary`
  and via `priceMissing: true` on `ShoppingListItem`. The shopping list UI
  (`GroceryListView`) and plain-text / Markdown / CSV / HTML exports render
  explicit unpriced indicators and total-exclusion notes rather than silently
  displaying `€0.00` as a verified pack price.

## 2026-12-22 — Synthetic fallback placeholder nutrition for auto-created imported ingredients

- **Synthetic placeholder profile (`FALLBACK_PLACEHOLDER_NUTRITION`)**: When URL
  or YouTube recipe import encounters an ingredient absent from the local
  catalog, `createFallbackCatalogItem` (`src/server/urlImporter.ts`) assigns
  `gramsPerPiece: 100` and the synthetic placeholder profile
  `{ kcal: 100, proteinG: 4, carbsG: 12, fatG: 3, fiberG: 2 }` per 100 g/ml
  (`src/shared/types.ts`). These values are an intentional generic placeholder
  (not measured from an authoritative food database and not Atwater-calibrated
  to a real food) carried over from initial URL import scaffolding.
- **Explicit estimated provenance (`nutritionEstimated`)**: Every fallback
  catalog item created by `createFallbackCatalogItem` is marked
  `nutritionEstimated: true` and persisted in `ingredients.nutrition_estimated`
  (with a one-time backfill for legacy `custom-%` rows carrying the exact
  placeholder JSON). `hasEstimatedNutrition` (`src/shared/calculations.ts`)
  clears the estimated flag per user as soon as a verified store price supplies
  `nutritionPer100` (and global link/refresh clears `nutritionEstimated: false`
  on the catalog row). UI surfaces (`RecipeDetail`, `RecipesView`,
  `AddToWeekSheet`, `ProfileTab`, `WeeklyQuizFlow`, and the swap modal) always
  annotate estimated nutrition so placeholder values are never presented as
  verified data.
