# mise

Locally hosted recipe, budgeting, nutrition, weekly meal planning, and Irish supermarket shopping list app with Cooking for Engineers tabular recipe view.

## Commands

- `npm run dev` — start API server (`:3847`) and Vite client (`:5173`) concurrently
- `npm run build` — build production client (`dist/client`) and typecheck
- `npm start` — run production server on `127.0.0.1:3847` (serves API + built frontend; expose to iPhone over Tailscale with `tailscale serve --bg 3847` or override `HOST`)
- `npm test` — run Vitest unit & integration suite
- `npm run typecheck` — run `tsc --noEmit`

## Architecture

- `src/shared/` — pure domain modules (types, unit conversion, cost/nutrition/shopping list calculations, Cooking for Engineers `buildCfeTable`, weekly meal planner).
- `src/server/` — Express 5 API, `node:sqlite` persistence (`data/mise.db`), SSRF-safe read-only URL recipe importer, and polite read-only Irish supermarket price fetcher with local fallback.
- `src/client/` — React 19 + Tailwind CSS v4 mobile-first 4-tab UI (`Plan`, `Recipes`, `Shop`, `Profile`) with original `mise` editorial-kitchen design system (linen/ivory surfaces, espresso ink, burnt copper & dried herb accents, Fraunces + Instrument Sans typography) and shared UI primitives in `src/client/components/ui/`.
- `tests/` — Vitest unit and integration tests.

## Invariants

- See `docs/intent.md` and `REVIEW.md`.
- Single source of truth for recipes: Standard and Cooking for Engineers views both render from `recipe.ingredients` + `recipe.steps`.
- Never silently exceed a weekly budget cap or include a blocked allergen.
- Outbound network requests are strictly read-only public fetches (recipe URLs and public supermarket pages) with SSRF protection and clean local fallback.
