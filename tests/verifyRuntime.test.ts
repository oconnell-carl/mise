import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/app.js';
import { MiseDb } from '../src/server/db.js';
import type { MealPlan, Recipe } from '../src/shared/types.js';
import { verifyMealSwap } from '../scripts/verify-runtime.js';

interface TestServerContext {
  db: MiseDb;
  server: ReturnType<ReturnType<typeof createApp>['listen']>;
  baseUrl: string;
}

async function startTempServer(): Promise<TestServerContext> {
  const db = new MiseDb(':memory:');
  const app = createApp(db);
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address() as AddressInfo;
  return {
    db,
    server,
    baseUrl: `http://127.0.0.1:${addr.port}`,
  };
}

async function stopTempServer(ctx: TestServerContext): Promise<void> {
  await new Promise<void>((resolve) => ctx.server.close(() => resolve()));
  ctx.db.close();
}

describe('verifyMealSwap runtime check', () => {
  const contexts: TestServerContext[] = [];

  afterEach(async () => {
    while (contexts.length > 0) {
      const ctx = contexts.pop();
      if (ctx) {
        await stopTempServer(ctx);
      }
    }
  });

  it('selects an eligible swap candidate and persists the swap even when recipes[1] is already on day 0', async () => {
    const ctx = await startTempServer();
    contexts.push(ctx);

    const bootRes = await fetch(`${ctx.baseUrl}/api/bootstrap`);
    expect(bootRes.status).toBe(200);
    const boot = (await bootRes.json()) as {
      currentWeek: string;
      recipes: Recipe[];
      metricsByRecipeId: Record<string, { totalCostEur: number }>;
    };

    const settingsRes = await fetch(`${ctx.baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        weeklyBudgetEur: 85,
        blockedAllergens: ['peanuts'],
        selectedStoreId: 'dunnes',
      }),
    });
    expect(settingsRes.status).toBe(200);

    const secondRecipe = boot.recipes[1];
    expect(secondRecipe).toBeDefined();

    const otherCheapRecipes = boot.recipes
      .filter((r) => r.id !== secondRecipe!.id)
      .sort(
        (a, b) =>
          (boot.metricsByRecipeId[a.id]?.totalCostEur ?? 999) -
          (boot.metricsByRecipeId[b.id]?.totalCostEur ?? 999)
      )
      .slice(0, 6);

    const days = [secondRecipe!, ...otherCheapRecipes].map((recipe, dayIndex) => ({
      dayIndex,
      recipeId: recipe.id,
      servings: 4,
      locked: false,
    }));

    const putRes = await fetch(`${ctx.baseUrl}/api/plans/${boot.currentWeek}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ days }),
    });
    expect(putRes.status).toBe(200);

    const directSwapSameRecipeRes = await fetch(`${ctx.baseUrl}/api/plans/${boot.currentWeek}/swap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dayIndex: 0, recipeId: secondRecipe!.id }),
    });
    expect(directSwapSameRecipeRes.status).toBe(422);

    const summary = await verifyMealSwap(ctx.baseUrl, boot.currentWeek);
    expect(summary).toMatch(/^day 0 swapped to .+, \d+ items in sync$/);

    const afterBootRes = await fetch(`${ctx.baseUrl}/api/bootstrap`);
    expect(afterBootRes.status).toBe(200);
    const afterBoot = (await afterBootRes.json()) as { plans: MealPlan[] };
    const persistedPlan = afterBoot.plans.find((p) => p.weekStart === boot.currentWeek);
    const day0RecipeId = persistedPlan?.days.find((d) => d.dayIndex === 0)?.recipeId;
    expect(day0RecipeId).toBeDefined();
    expect(day0RecipeId).not.toBe(secondRecipe!.id);
    expect(summary).toContain(day0RecipeId!);
  });

  it('fails with a clear error when swap-candidates returns no eligible recipes', async () => {
    const ctx = await startTempServer();
    contexts.push(ctx);

    const bootRes = await fetch(`${ctx.baseUrl}/api/bootstrap`);
    expect(bootRes.status).toBe(200);
    const boot = (await bootRes.json()) as {
      currentWeek: string;
      recipes: Recipe[];
    };

    const keptRecipe = boot.recipes[0];
    expect(keptRecipe).toBeDefined();
    for (const recipe of boot.recipes.slice(1)) {
      const delRes = await fetch(`${ctx.baseUrl}/api/recipes/${recipe.id}`, {
        method: 'DELETE',
      });
      expect(delRes.status).toBe(200);
    }

    const days = Array.from({ length: 7 }, (_, dayIndex) => ({
      dayIndex,
      recipeId: keptRecipe!.id,
      servings: 4,
      locked: false,
    }));
    const putRes = await fetch(`${ctx.baseUrl}/api/plans/${boot.currentWeek}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ days }),
    });
    expect(putRes.status).toBe(200);

    await expect(verifyMealSwap(ctx.baseUrl, boot.currentWeek)).rejects.toThrow(
      /No eligible swap candidates returned/
    );
  });
});
