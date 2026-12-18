# mise Feature Map

Shared vocabulary of user-facing surfaces, controls, backing endpoints, and runtime verification flows. Agents use this map instead of guessing UI structure.

## Top-level Navigation (4-tab mobile shell)

| Tab | Landmark / Heading | Key User Actions | Primary API Endpoints |
|---|---|---|---|
| **Plan** | Weekly Dinner Plan (`WeeklyPlanView`) | Switch weeks, launch Weekly Dinner Quiz (`WeeklyQuizFlow`), auto-generate 7-day plan, lock/unlock a day, swap a meal, adjust servings, open recipe detail | `GET /api/bootstrap`, `POST /api/plans/generate`, `PUT /api/plans/:weekStart`, `POST /api/plans/:weekStart/swap`, `POST /api/plans/:weekStart/lock` |
| **Recipes** | Recipe Library (`RecipesView`, `RecipeDetail`, `CfeTableView`) | Search & filter 160+ recipes (grouped Chefs / Sites / Classics / Favourites / Imported tabs, exact chef/site picker, cuisines, quick filters, sort), create manual recipe (`NewRecipeModal`), import from public recipe URL or public YouTube cooking video into an editable draft (`ImportRecipeSheet`), toggle Standard vs Cooking for Engineers table, jump to YouTube step timestamp pills (`videoTimestampSec`), edit CFE merges & step timestamps (`CfeEditModal`), start/pause/reset local step countdown timers (`KitchenTimerPill`, `KitchenTimerDock`) in Preparation & Engineers Table, scale servings, resolve unknown ingredients (`ResolveIngredientSheet`), add to week (`AddToWeekSheet`) | `GET /api/bootstrap`, `POST /api/recipes`, `PUT /api/recipes/:id`, `POST /api/recipes/:id/favorite`, `DELETE /api/recipes/:id`, `POST /api/recipes/import`, `POST /api/ingredients` |
| **Shop** | Grocery List (`GroceryListView`) | Switch Irish supermarket, switch week, toggle Store Packs vs Meal Portions pricing, check/uncheck items by aisle, copy plain text, export Markdown / printable HTML | `GET /api/shopping-list/:weekStart`, `POST /api/shopping-list/:weekStart/check` |
| **Profile** | Household & Store Settings (`ProfileTab`, `OnboardingFlow`) | Set household size, weekly EUR budget cap, blocked allergens, dietary preferences, available appliances, food priorities, nutrition targets, select Irish supermarket, sync live Dunnes/SuperValu prices, edit local store prices, restart onboarding | `PUT /api/settings`, `POST /api/stores/:storeId/refresh`, `GET /api/stores/:storeId/search`, `PUT /api/stores/:storeId/prices/:ingredientId`, `POST /api/stores/:storeId/prices/:ingredientId/link-product` |

## Reusable Runtime Verification

### 1. Fast automated flow check (MacBook & NUC)

```bash
npm run verify:runtime
```

Spins up `mise` on an ephemeral `127.0.0.1` port with a temporary SQLite database and verifies:
- Scrubbed-env zero-key child-process boot (`src/server/index.ts` boots with no `.env` or inherited project secrets and serves `/api/bootstrap`)
- Bootstrap payload (seeded recipes, 5 Irish stores, current week)
- Household settings persistence (budget cap, blocked allergens, selected store)
- 7-day meal plan generation respecting budget cap and allergens
- Meal swap and atomic shopping-list freshness
- Cooking for Engineers table ingredient/stage fidelity
- URL importer SSRF rejection on loopback targets
- Production client bundle presence (`dist/client/index.html`)

### 2. Interactive UI verification via T3 Code Browser Preview

When running in T3 Code, verify UI changes against the live app (`npm run dev` on port `5173`, or `npm start` on port `3847`) using T3's `preview_*` tools:

1. `preview_open` with `target: { kind: "environment-port", port: 3847 }` (or `5173` for dev).
2. `preview_snapshot` to inspect the accessibility tree and confirm zero console/page errors.
3. Verify the 4 tabs via `preview_act`:
   - **Plan**: confirm 7-day plan renders with EUR budget summary; open Weekly Dinner Quiz or swap a day and confirm totals update.
   - **Recipes**: open any recipe, toggle **Standard** ↔ **Cooking for Engineers**, scale servings, and confirm quantities update without dropping ingredients.
   - **Shop**: confirm aisle-grouped items match the planned week, check off an item, and confirm checked count increments.
   - **Profile**: confirm household budget cap, allergen toggles, and selected Irish supermarket render accurately.
4. Close the verification tab with `t3_preview_close` when finished.

### 3. Isolated PR preview server (`D40`)

```bash
npm run preview:pr
```

Builds `dist/client` and boots an isolated temporary-SQLite preview instance on `127.0.0.1:3848` (`PREVIEW_PORT`/`PREVIEW_HOST` overridable, zero `.env` keys required) so a pull request can be tested live without touching `data/mise.db`. Cleanly removes its temporary database on exit (`SIGINT`/`SIGTERM`).

### 4. Playwright browser E2E suite

```bash
npx playwright install chromium
npm run test:e2e
```

On clean checkouts without pre-installed Chrome/Chromium, run `npx playwright install chromium` once (or `npx playwright install --with-deps chromium` on minimal Linux/CI runners missing shared browser libraries). `playwright.config.ts` checks `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`, then Playwright's managed Chromium binary, and finally system Google Chrome (`channel: 'chrome'`). Each spec runs against an ephemeral `127.0.0.1` server with an isolated temporary SQLite DB (`MISE_DB_PATH`) and blocks external browser network calls (`e2e/fixtures.ts`).
