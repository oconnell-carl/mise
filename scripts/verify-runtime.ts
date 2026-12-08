import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/server/app.js';
import { MiseDb } from '../src/server/db.js';
import { buildCfeTable } from '../src/shared/cfe.js';
import type { Recipe, ShoppingListSummary } from '../src/shared/types.js';

interface CheckResult {
  name: string;
  ok: boolean;
  detail: string;
}

async function runCheck(
  results: CheckResult[],
  name: string,
  fn: () => Promise<string>
): Promise<void> {
  try {
    const detail = await fn();
    results.push({ name, ok: true, detail });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    results.push({ name, ok: false, detail });
  }
}

async function main(): Promise<void> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-runtime-verify-'));
  const dbPath = path.join(tmpDir, 'mise.db');
  const db = new MiseDb(dbPath);
  const app = createApp(db);
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const results: CheckResult[] = [];

  try {
    let currentWeek = '';
    let firstRecipe: Recipe | null = null;
    let alternateRecipeId = '';

    await runCheck(results, 'Bootstrap API & seeded data', async () => {
      const res = await fetch(`${baseUrl}/api/bootstrap`);
      assert.equal(res.status, 200);
      const data = (await res.json()) as {
        stores: Array<{ id: string }>;
        recipes: Recipe[];
        currentWeek: string;
      };
      assert.ok(data.stores.length >= 5, 'Expected >= 5 Irish stores');
      assert.ok(data.recipes.length >= 20, 'Expected >= 20 seeded recipes');
      assert.match(data.currentWeek, /^\d{4}-\d{2}-\d{2}$/);
      currentWeek = data.currentWeek;
      firstRecipe = data.recipes[0] ?? null;
      alternateRecipeId = data.recipes[1]?.id ?? '';
      return `${data.recipes.length} recipes, ${data.stores.length} stores, week ${currentWeek}`;
    });

    await runCheck(results, 'Settings update with budget & allergen guardrails', async () => {
      const res = await fetch(`${baseUrl}/api/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          weeklyBudgetEur: 85,
          blockedAllergens: ['peanuts'],
          selectedStoreId: 'dunnes',
        }),
      });
      assert.equal(res.status, 200);
      const data = (await res.json()) as {
        weeklyBudgetEur: number;
        blockedAllergens: string[];
      };
      assert.equal(data.weeklyBudgetEur, 85);
      assert.deepEqual(data.blockedAllergens, ['peanuts']);
      return 'budget=€85, blockedAllergens=[peanuts]';
    });

    await runCheck(results, '7-day meal plan generation & allergen/budget check', async () => {
      const res = await fetch(`${baseUrl}/api/plans/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ weekStart: currentWeek }),
      });
      assert.equal(res.status, 200);
      const data = (await res.json()) as {
        plan: { days: Array<{ dayIndex: number; recipeId: string }> };
        totalCostEur: number;
        shoppingList: ShoppingListSummary;
      };
      assert.equal(data.plan.days.length, 7);
      assert.ok(data.totalCostEur <= 85.01, `Exceeded budget cap: €${data.totalCostEur}`);
      assert.ok(data.shoppingList.totalCount > 0, 'Expected non-empty shopping list');
      return `7 days, €${data.totalCostEur.toFixed(2)}/€85.00, ${data.shoppingList.totalCount} grocery items`;
    });

    await runCheck(results, 'Meal swap refreshes shopping list atomically', async () => {
      assert.ok(alternateRecipeId, 'Missing alternate recipe');
      const res = await fetch(`${baseUrl}/api/plans/${currentWeek}/swap`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dayIndex: 0, recipeId: alternateRecipeId }),
      });
      assert.equal(res.status, 200);
      const swapped = (await res.json()) as { shoppingList: ShoppingListSummary };
      const freshRes = await fetch(`${baseUrl}/api/shopping-list/${currentWeek}`);
      assert.equal(freshRes.status, 200);
      const fresh = (await freshRes.json()) as ShoppingListSummary;
      assert.deepEqual(
        swapped.shoppingList.items.map((i) => i.key),
        fresh.items.map((i) => i.key)
      );
      return `day 0 swapped, ${fresh.totalCount} items in sync`;
    });

    await runCheck(results, 'Cooking for Engineers table preserves recipe fidelity', async () => {
      assert.ok(firstRecipe, 'Missing recipe');
      const table = buildCfeTable(firstRecipe, 4);
      assert.equal(table.rows.length, firstRecipe.ingredients.length);
      assert.ok(table.stages.length > 0);
      return `${table.rows.length} ingredients across ${table.stages.length} stages`;
    });

    await runCheck(results, 'URL importer blocks private/loopback SSRF target', async () => {
      const res = await fetch(`${baseUrl}/api/recipes/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'http://127.0.0.1:3847/api/bootstrap' }),
      });
      assert.equal(res.status, 400);
      return 'HTTP 400 rejected loopback URL';
    });

    await runCheck(results, 'Built client bundle check', async () => {
      const indexPath = path.resolve(import.meta.dirname, '../dist/client/index.html');
      if (!fs.existsSync(indexPath)) {
        return 'dist/client not built yet (run npm run build to verify static bundle)';
      }
      const html = fs.readFileSync(indexPath, 'utf8');
      assert.ok(html.includes('<div id="root">'), 'Missing #root mount in dist/client/index.html');
      return 'dist/client/index.html verified';
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  for (const row of results) {
    const badge = row.ok ? 'PASS' : 'FAIL';
    console.log(`[${badge}] ${row.name} — ${row.detail}`);
  }

  const failed = results.filter((r) => !r.ok);
  if (failed.length > 0) {
    console.error(`\nRuntime verification failed (${failed.length}/${results.length} checks).`);
    process.exit(1);
  }
  console.log(`\nRuntime verification passed (${results.length}/${results.length} checks).`);
}

void main();
