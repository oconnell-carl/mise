# mise

Locally hosted recipe, budgeting, nutrition, weekly meal planning, and Irish supermarket shopping list app (EUR) with a **Cooking for Engineers** tabular recipe view.

## Quick start

```bash
npm install
npm run build
npm start
```

Open `http://127.0.0.1:3847` on your MacBook. To reach it from your iPhone over Tailscale without exposing it to the local LAN, run:

```bash
tailscale serve --bg 3847
```

(Or set `HOST=0.0.0.0` explicitly if you want direct tailnet/LAN binding.)

For development with hot reload:

```bash
npm run dev
```

## Features

- **Weekly Meal Planner**: 7-day dinner planner with EUR budget cap, individual meal swaps, day locking, past-week history, dietary/allergen filters, and kitchen appliance filtering.
- **Recipes & Cooking for Engineers View**: Seeded starter library, manual recipe entry, external URL import (`schema.org/Recipe`), live portion scaling, per-serving cost & nutrition, and a clean read-only Cooking for Engineers tabular view with a separate Edit Steps & Merges modal.
- **Irish Supermarkets**: Tesco Ireland, Dunnes Stores, SuperValu (with polite read-only public price refresh and local fallback), plus local editable catalogues for Aldi Ireland and Lidl Ireland.
- **Aisle-Grouped Shopping List**: Automatically merges ingredients across your planned week, estimates supermarket basket cost, and supports in-store check-off.
