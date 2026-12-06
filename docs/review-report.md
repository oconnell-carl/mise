# Review: <pull request title>

## Verdict

<!-- PASS, PASS+NOTES, FAIL, or RECONSIDER. PASS requires no open blocker or should, and no must in "Not verified". RECONSIDER means each round opened new failures instead of closing the old ones, and it names two alternatives. -->

## Round

<!-- n of budget. Round 2 and later read only the changed code and the open findings. -->

## Ledger

| id | severity | claim | raised | disposition | outcome |
|---|---|---|---|---|---|
|  |  |  |  |  |  |

<!-- Severity: blocker, should, nit, or pre-existing. Disposition: fixed, rebutted-wrong, intentional, or follow-up. A finding keeps its id across rounds, and a pre-existing finding never blocks. -->

## Findings

### <id> — <blocker | should | nit | pre-existing>: <one-line summary>

- **Where:** `file:line`
- **Failure:** inputs, state, wrong output
- **Why it matters:** the criterion or consequence
- **Fix or rebuttal:** what the writer should do
- **Other instances:** <!-- where else the same wrong state appears, or "none found" -->

## Security pass

<!-- A second session with a security-only brief and nothing else. Findings use S ids
and join the ledger above. Skip at tier A unless the change touches data, access, a
dependency, or something that leaves the device. -->

- **Verdict:** PASS or FAIL
- **Findings:** `S1`, `S2`, or "none"
- **One-way doors touched:** secrets, data leaving the device, wider access, an
  irreversible write, or a claim the product makes. Write "none" when the diff
  touches none of them.

## What I checked

<!-- Name REVIEW.md, the intent criteria, the protected paths, the test changes, and the diff scope. -->

## What I could not check

<!-- Runtime behavior, data-dependent paths, domain correctness. Be specific. -->

## No findings

<!-- If there are none, write "No findings" and list what you checked. Do not leave this blank. -->
