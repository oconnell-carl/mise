# Reviewing this repository

The reviewer reads this before the diff. `CLAUDE.md` says how to write code here.
This file says how to judge it. Keep it short: every line is read on every review.

## What failure looks like

Costs, nutrition figures, or scaled ingredient quantities disagree with the underlying
ingredient and store price data; a shopping list drops or duplicates items across a
week's meal plan; a weekly plan silently violates a budget cap or dietary/allergen rule;
or the Cooking for Engineers tabular recipe view drops or misorders steps and ingredients.

## Check these first

- Cost-per-meal, nutrition, and portion-scaling calculations against the underlying ingredient and store unit prices.
- Shopping list aggregation across a week's planned meals (no dropped items, no double-counting, correct unit conversion and aisle grouping).
- Plan-mutation freshness: any route or client action that mutates a week's meal plan (`generate`, `save`, `swap`, `lock`) returns/refreshes the updated shopping list and prunes stale checked keys.
- Budget cap enforcement and dietary/allergen filtering during meal plan generation or swaps.
- Cooking for Engineers tabular recipe view fidelity (every ingredient and step preserved in chronological/dependency order with accurate cell merges).
- Multi-user tenant isolation, auth session cookies, and recipe-creator ownership: verify per-user data (settings, meal plans, shopping check-offs, favourites, store-price overrides, credentials) cannot leak across accounts, cookies keep `HttpOnly`/`SameSite`/conditional `Secure` flags, and only recipe creators (or admins) can edit or delete user-contributed recipes.
- SSRF and external URL safety: verify outbound fetches block loopback, private LAN, link-local, CGNAT/tailnet, and DNS-rebinding targets, stored external URLs (`imageUrl`, `sourceUrl`, `productUrl`) are sanitized server-side, and client `<img>`/`<a>` tags use `safeExternalUrl` / `buildYouTubeTimestampUrl` with `referrerPolicy="no-referrer"` or `rel="noopener noreferrer"`.
- Sibling-surface single-source sweeps: whenever a change tightens or adds a shared validation bound, price/budget floor, or formatting rule, verify every sibling route, UI form, helper, and export surface consumes the same shared constant/helper rather than duplicating literals.
- Protected paths (`CODEOWNERS`, `holdout/`, `.github/`, `docs/intent.md`).

## Skip

- Generated files, lockfiles and vendored code.

## Nits

Report at most two. A third is a follow-up, not a finding, and it costs the writer a
commit and another round.

## Evidence

Every finding names a file and a line, the inputs or state, and the wrong output.
"This could be a problem" is not a finding. "With an empty list, `formatTotal`
returns `NaN` at `src/total.ts:42`" is a finding.

## Document drift

Flag any change that makes a claim in `CLAUDE.md`, this file, or the tier map false.
A stale instruction is read as true by the next review.

## The summary

Start with the count: "3 findings, 1 blocker." When there is nothing to fix, say so
plainly and name what you checked: "No findings. I checked the criteria, the
protected paths, and the test changes."

## When this file is wrong

If the same comment comes back twice and a line here could have prevented it, add
the line. That is how the reviewer learns this project without a prompt rewrite.
