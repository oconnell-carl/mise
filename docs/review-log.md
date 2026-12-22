# Review log

Append only. One row per repeated finding class, and one row per eval run.

## Finding classes

A class is what repeats, not the line. "Screen-reader labels missing on new
controls" is a class. "Missing label on line 42" is not.

| Date | Class | Where the check now lives | Evidence |
|---|---|---|---|
| 2026-12-08 | External `<img>` / `imageUrl` rendered without `safeExternalUrl` or `referrerPolicy="no-referrer"` | `tests/invariants.test.ts` (PR #22) | PR #12 (`S1`/`S2`), PR #9 (`S1`/`S2`), PR #8 (`S1`) |
| 2026-12-08 | Missing required CI checks preventing unattended Tier B merges and allowing broken PR cards/direct pushes | `.github/workflows/ci.yml` (PR #21) + `main` branch protection | PR #12, #9, #8, #20, #17, #18, #19, `1754a6c`, `8107c4a` |
| 2026-12-08 | Plan mutations leaving stale shopping-list UI or orphaned checked keys | `tests/invariants.test.ts` (PR #22), `REVIEW.md` | PR #2 escaped defect fixed in `8107c4a` |
| 2026-12-20 | Store price / numeric validation & `€0.01` floor drift across routes/UI | `docs/decisions.md` + `REVIEW.md` sibling-sweep check (tracked in `#118`/`#120`) | PR `#27`, `#43`, `#76`, `#117`, `#119` |
| 2026-12-20 | Weekly budget bounds & slider `step={5}` drift across sibling screens | `src/shared/types.ts` (`MIN_WEEKLY_BUDGET_EUR`/`MAX_WEEKLY_BUDGET_EUR`) + `REVIEW.md` (remaining siblings in `#88`) | PR `#32`, `#48`, `#87` |
| 2026-12-20 | SSRF / external URL host, DNS timeout, and link validation edge cases | `src/shared/urlSafety.ts`, `tests/urlSafety.test.ts`, `tests/invariants.test.ts` | PR `#52`, `#72`, `#74`, `#115`, `#116` |
| 2026-12-20 | Interactive multi-PR sprint omitting `**Tier:**`, `<!-- cstack-run -->`, and independent Verifier | `.github/workflows/cstack-tier.yml`, `.github/cstack/tier-map.json` + upstream `cstack-ship` | PR `#99`–`#107` (7 CI `tier-floor` failures, escapes `#101`/`#105`) |

A class with two rows and an empty "where the check now lives" column is a check
that was written down and never built. That is an audit finding, not a note.

## Eval runs

| Date | Set size | Recall | False positives | Change tested | Result |
|---|---|---|---|---|---|
| | | | | <!-- prompt, model, harness, or REVIEW.md --> | keep, revert, or none |

Keep the run history. A reviewer that looks fine today and was better last month is
a regression, and this table is the only place it shows.
