# Intent: mise — self-hosted meal planning, budgeting, nutrition & grocery app

## Outcome

A self-hosted recipe, budgeting, nutrition, and weekly meal planning app (EUR, Irish supermarkets) with feature parity to Whipp — supporting both local single-household hosting (MacBook or NUC over Tailscale) and self-hosted multi-user production deployment on Railway Hobby (SQLite on a Persistent Volume at `/data/mise.db`, 1 replica) so friends and family can keep persistent personal meal plans, household settings, shopping check-offs, recipe favourites, and store-price overrides while sharing a community recipe library, without subscriptions or sending household data to third-party SaaS. Every recipe can be viewed and edited both in a standard layout and in the Cooking for Engineers tabular format (ingredients down the left in order of first use, steps merging left-to-right).

## Must

- Shared community recipe library supporting manual entry, external URL import, portion scaling, per-user favourites, creator-only edit/delete for contributed recipes, and a one-click toggle between Standard view and Cooking for Engineers tabular view (auto-derived from any recipe and directly editable).
- Accurate per-meal and per-serving cost (EUR) and nutrition (calories and macros) calculated from the selected Irish supermarket's pricing (with per-user store-price overrides) and ingredient nutrition data.
- Per-user weekly meal planner with automated 7-day plan generation, individual meal swaps, and past-week history, respecting each user's household size, weekly EUR budget cap, dietary/allergen rules, and available kitchen appliances.
- Selected local Irish supermarket support: live read-only public price fetching (cached locally, with clean fallback to local editable prices) for Tesco Ireland, Dunnes Stores, and SuperValu, plus local editable catalogues for Aldi and Lidl.
- Per-user aisle-grouped shopping list automatically aggregated across the week's planned meals for the selected store, with upfront total cost estimation and interactive in-store check-off.
- Built-in email + password authentication (`node:crypto.scrypt`) with 30-day `HttpOnly` session cookies and an optional `MISE_INVITE_CODE` signup gate — zero external auth SaaS or paid keys, preserving zero-key local boot (D40).
- Deployable both locally for a single household (MacBook or NUC, reachable over Tailscale) and as a self-hosted multi-user production instance on Railway Hobby using SQLite on a Persistent Volume (`/data/mise.db`, 1 replica).

## Must never

- Never send household profiles, meal plans, budgets, shopping lists, or user credentials to third-party cloud SaaS, analytics, or auth providers (outbound requests remain strictly read-only public fetches of recipe URLs and Irish supermarket product pages, SSRF-guarded and cached locally).
- Never leak one user's settings, meal plans, shopping check-offs, favourites, store-price overrides, or credentials to another user, and never allow non-owners to overwrite or delete another user's contributed recipes.
- Never require a paid subscription or paid API key to run.
- Never silently exceed a set weekly budget cap or include a blocked allergen in a generated meal plan.
- Never silently drop or duplicate ingredients when scaling a recipe, converting to/from Cooking for Engineers view, or aggregating a weekly shopping list.

## Not building

- Direct online supermarket cart checkout or order placement.
- Multi-region or non-EUR currency support outside Ireland.
- Third-party OAuth/SSO providers or managed multi-region cloud SaaS sync.
- Bypassing anti-bot or CAPTCHA gates on supermarket sites (fall back cleanly to local cached/editable prices instead).

## Boundary

- **Inside `mise`**: built-in email/password auth with 30-day `HttpOnly` session cookies and optional invite-code gating, shared community recipe storage with per-user favourites and creator ownership, URL import, portion scaling, Standard and Cooking for Engineers tabular views, ingredient nutrition and local/per-user store price catalogues, per-user weekly meal plan generation/swapping/history, budget/dietary/appliance filtering, and aisle-grouped shopping list with in-store check-off.
- **Outside `mise`**: actual grocery checkout/delivery (done in-store or in the supermarket's own app); network ingress and TLS termination (handled by local LAN / Tailscale or Railway's reverse proxy).

## Done predicate

- Import a recipe from a URL and toggle it into Cooking for Engineers tabular view (and edit its steps/merges).
- Generate a 7-day meal plan under a EUR budget cap respecting dietary/allergen and appliance filters, inspect accurate per-meal cost and nutrition for a selected Irish store, swap a meal, and check off an aisle-grouped shopping list.
- Verified running locally with zero keys (reachable over Tailscale) and ready for multi-user self-hosted Railway Hobby deployment with SQLite persistence on `/data/mise.db` and strict per-user data isolation.

## Open

- Public web price availability for Tesco Ireland, Dunnes Stores, and SuperValu depends on whether their public product pages are accessible without anti-bot gates; any gated store falls back cleanly to its seeded, user-editable local catalogue in v1.
