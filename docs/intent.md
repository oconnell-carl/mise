# Intent: mise — locally hosted meal planning, budgeting, nutrition & grocery app

## Outcome

A locally hosted recipe, budgeting, nutrition, and weekly meal planning app for Carl's household (EUR, Irish supermarkets) with feature parity to Whipp — without a subscription or sending household data to the cloud. Every recipe can be viewed and edited both in a standard layout and in the Cooking for Engineers tabular format (ingredients down the left in order of first use, steps merging left-to-right).

## Must

- Recipe library supporting manual entry, external URL import, portion scaling, favourites, and a one-click toggle between Standard view and Cooking for Engineers tabular view (auto-derived from any recipe and directly editable).
- Accurate per-meal and per-serving cost (EUR) and nutrition (calories and macros) calculated from the selected Irish supermarket's pricing and ingredient nutrition data.
- Weekly meal planner with automated 7-day plan generation, individual meal swaps, and past-week history, respecting household size, weekly EUR budget cap, dietary/allergen rules, and available kitchen appliances.
- Selected local Irish supermarket support: live read-only public price fetching (cached locally, with clean fallback to local editable prices) for Tesco Ireland, Dunnes Stores, and SuperValu, plus local editable catalogues for Aldi and Lidl.
- Aisle-grouped shopping list automatically aggregated across the week's planned meals for the selected store, with upfront total cost estimation and interactive in-store check-off.
- Locally hosted on MacBook or NUC and usable from Carl's phone over Tailscale.

## Must never

- Never send household profiles, recipes, meal plans, budgets, or shopping lists to external cloud services (outbound requests are strictly read-only fetches of public recipe URLs and supermarket product pages, cached locally).
- Never require a paid subscription or paid API key to run.
- Never silently exceed a set weekly budget cap or include a blocked allergen in a generated meal plan.
- Never silently drop or duplicate ingredients when scaling a recipe, converting to/from Cooking for Engineers view, or aggregating a weekly shopping list.

## Not building

- Direct online supermarket cart checkout or order placement.
- Multi-user accounts, authentication, cloud sync, or multi-region/non-EUR currency support.
- Bypassing anti-bot or CAPTCHA gates on supermarket sites (fall back cleanly to local cached/editable prices instead).

## Boundary

- **Inside `mise`**: recipe storage, URL import, portion scaling, Standard and Cooking for Engineers tabular views, ingredient nutrition and local store price catalogues, weekly meal plan generation/swapping/history, budget/dietary/appliance filtering, and aisle-grouped shopping list with in-store check-off.
- **Outside `mise`**: actual grocery checkout/delivery (done in-store or in the supermarket's own app); cross-device remote access (handled by local LAN / Tailscale).

## Done predicate

- Import a recipe from a URL and toggle it into Cooking for Engineers tabular view (and edit its steps/merges).
- Generate a 7-day meal plan under a EUR budget cap respecting dietary/allergen and appliance filters, inspect accurate per-meal cost and nutrition for a selected Irish store, swap a meal, and check off an aisle-grouped shopping list.
- Verified running locally on the MacBook and reachable on Carl's iPhone over Tailscale.

## Open

- Public web price availability for Tesco Ireland, Dunnes Stores, and SuperValu depends on whether their public product pages are accessible without anti-bot gates; any gated store falls back cleanly to its seeded, user-editable local catalogue in v1.
