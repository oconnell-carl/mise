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

A class with two rows and an empty "where the check now lives" column is a check
that was written down and never built. That is an audit finding, not a note.

## Eval runs

| Date | Set size | Recall | False positives | Change tested | Result |
|---|---|---|---|---|---|
| | | | | <!-- prompt, model, harness, or REVIEW.md --> | keep, revert, or none |

Keep the run history. A reviewer that looks fine today and was better last month is
a regression, and this table is the only place it shows.
