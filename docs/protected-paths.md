# Protected paths

These paths must never change silently. They are guarded by `CODEOWNERS` and (for `holdout/`) by `.github/workflows/cstack-holdout.yml`.

- `holdout/` — owner holdout tests; the writer must never edit them.
- `.github/` — CI workflows, PR template, and `cstack/tier-map.json` + `tier-floor.py`.
- `CODEOWNERS` — ownership rules.
- `REVIEW.md` — review criteria.
- `docs/intent.md` — durable product intent and "must never" constraints.
- `docs/review-log.md` — review history.
- `docs/known-issues.md` — tracked known issues.
- `docs/protected-paths.md` — this list.
- `.env*` — local secrets and environment configuration (never committed).

Core calculation and planning modules (`src/shared/calculations.ts`, `src/shared/planner.ts`, `src/shared/weeklyQuiz.ts`) are tracked under `claims` in `.github/cstack/tier-map.json` so changes trigger a domain pass.
