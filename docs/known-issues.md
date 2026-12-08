# Known issues

Defects the reviewer found that the change did not introduce. Append only. The
reviewer adds a row when it marks a finding `pre-existing`. The writer does not edit
this file.

| Found | Defect | Where | Evidence | Status |
|---|---|---|---|---|
| 2026-12-07 | Remote store product `<img>` tags rendered without `safeExternalUrl` or `referrerPolicy="no-referrer"` | `src/client/App.tsx`, `src/client/components/GroceryListView.tsx`, `src/client/components/ProfileTab.tsx` | PR #8 (`S1`), PR #9 (`S2`) | fixed in #22 |
| 2026-12-07 | Hand-crafted recipes referencing unknown ingredient IDs evaluate to €0 cost and empty allergen list | `src/shared/calculations.ts` | PR #18 (`S1`) | open |
| 2026-12-07 | Singular `"sweet potato"` maps to `potatoes` in `matchCatalogIngredient` because `"sweet"` is stripped as a stop-word | `src/server/urlImporter.ts` | PR #2 (review follow-up nit) | open |
| 2026-12-07 | Weekly Dinner Quiz budget slider bounds (€30–€200) are narrower than server settings bounds (€10–€1000) | `src/client/components/WeeklyQuizFlow.tsx` | PR #18 (`F4`) | open |

## Rules

- A pre-existing finding never blocks a merge. It lands here instead.
- A row leaves the open set when a change fixes it, and that change links the row.
- An empty table is normal for a project with no review history yet.
- A defect that repeats here is a candidate for the eval set: it is a real miss the
  reviewer can be scored against.
