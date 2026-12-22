# Known issues

Defects the reviewer found that the change did not introduce. Append only. The
reviewer adds a row when it marks a finding `pre-existing`. The writer does not edit
this file.

| Found | Defect | Where | Evidence | Status |
|---|---|---|---|---|
| 2026-12-07 | Remote store product `<img>` tags rendered without `safeExternalUrl` or `referrerPolicy="no-referrer"` | `src/client/App.tsx`, `src/client/components/GroceryListView.tsx`, `src/client/components/ProfileTab.tsx` | PR #8 (`S1`), PR #9 (`S2`) | fixed in #22 |
| 2026-12-07 | Hand-crafted recipes referencing unknown ingredient IDs evaluate to €0 cost and empty allergen list | `src/shared/calculations.ts` | PR #18 (`S1`) | fixed in #27 |
| 2026-12-07 | Singular `"sweet potato"` maps to `potatoes` in `matchCatalogIngredient` because `"sweet"` is stripped as a stop-word | `src/server/urlImporter.ts` | PR #2 (review follow-up nit) | fixed in #31 |
| 2026-12-07 | Weekly Dinner Quiz budget slider bounds (€30–€200) are narrower than server settings bounds (€10–€1000) | `src/client/components/WeeklyQuizFlow.tsx` | PR #18 (`F4`) | fixed in #32 |
| 2026-12-08 | `"sweet potato wedges"` returns `null` because `"wedges"` is missing from `INGREDIENT_STOP_WORDS` (only `"wedge"` is listed) | `src/server/urlImporter.ts:504` | PR #31 (verifier note) | open |
| 2026-12-10 | Prior commits in public git history retain personal network literals removed from `main` in PR #51 | git history (`tests/urlImporter.test.ts`) | PR #51 (`S1`) | closed (accepted residual risk in #53) |
| 2026-12-14 | Pre-existing stored `image_url` loaded verbatim from SQLite on read without read-time DNS revalidation (lexical `safeExternalUrl` remains defense in depth) | `src/server/db.ts` | PR #72 (`P1`) | open |
| 2026-12-14 | `POST /api/stores/:storeId/prices/:ingredientId/link-product` persists `detail.productUrl` without URL validation | `src/server/app.ts:1623` | PR #72 (`S4`) | fixed in #126 |
| 2026-12-15 | `createFallbackCatalogItem` assigns placeholder `100 kcal/100g` nutrition without surfacing an estimated-nutrition indicator in `RecipeDetail` | `src/server/urlImporter.ts` | PR #79 (`F2`) | open (tracked in #80) |
| 2026-12-16 | `ProfileTab` and `WeeklyQuizFlow` weekly budget inputs still use `step={5}`, snapping off-grid saved budgets | `src/client/components/ProfileTab.tsx:558,576`, `src/client/components/WeeklyQuizFlow.tsx:732` | PR #87 (review) | open (tracked in #88) |
| 2026-12-20 | `ProfileTab` partial-input validation copy says `"above €0.00"` while enforced floor is `€0.01` | `src/client/components/ProfileTab.tsx:141` | PR #117 (`F2`) | open (tracked in #118) |

## Rules

- A pre-existing finding never blocks a merge. It lands here instead.
- A row leaves the open set when a change fixes it, and that change links the row.
- An empty table is normal for a project with no review history yet.
- A defect that repeats here is a candidate for the eval set: it is a real miss the
  reviewer can be scored against.
