import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/app.js';
import { MiseDb } from '../src/server/db.js';
import {
  MAX_WEEKLY_BUDGET_EUR,
  MIN_WEEKLY_BUDGET_EUR,
  type Allergen,
  type HouseholdSettings,
  type MealPlan,
  type Recipe,
  type RecipeMetrics,
} from '../src/shared/types.js';
import { verifyMealSwap } from '../scripts/verify-runtime.js';

interface TestServerContext {
  db: MiseDb;
  server: ReturnType<ReturnType<typeof createApp>['listen']>;
  baseUrl: string;
}

interface BootstrapFixturePayload {
  currentWeek: string;
  settings: HouseholdSettings;
  recipes: Recipe[];
  metricsByRecipeId: Record<string, RecipeMetrics>;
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

function getEligibleRecipesByCost(
  recipes: Recipe[],
  metricsByRecipeId: Record<string, RecipeMetrics>,
  settings: HouseholdSettings
): Recipe[] {
  const blockedAllergens = new Set<Allergen>(settings.blockedAllergens);
  const availableAppliances = new Set(settings.availableAppliances);
  const requiredDiets = settings.dietaryPreferences;

  return recipes
    .filter((recipe) => {
      const metrics = metricsByRecipeId[recipe.id];
      if (!metrics || metrics.unknownIngredientIds.length > 0) return false;
      if (metrics.allergens.some((allergen) => blockedAllergens.has(allergen))) return false;
      if (requiredDiets.length > 0) {
        const tags = new Set(recipe.dietaryTags);
        if (!requiredDiets.every((diet) => tags.has(diet))) return false;
      }
      if (availableAppliances.size > 0 && recipe.appliances.length > 0) {
        if (!recipe.appliances.every((appliance) => availableAppliances.has(appliance))) {
          return false;
        }
      }
      return true;
    })
    .sort(
      (a, b) =>
        (metricsByRecipeId[a.id]?.totalCostEur ?? Number.POSITIVE_INFINITY) -
        (metricsByRecipeId[b.id]?.totalCostEur ?? Number.POSITIVE_INFINITY)
    );
}

describe('verifyMealSwap runtime check', () => {
  const contexts: TestServerContext[] = [];
  const extraServers: http.Server[] = [];

  afterEach(async () => {
    while (contexts.length > 0) {
      const ctx = contexts.pop();
      if (ctx) {
        await stopTempServer(ctx);
      }
    }
    while (extraServers.length > 0) {
      const server = extraServers.pop();
      if (server) {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    }
  });

  it('selects an eligible swap candidate and persists the swap even when recipes[1] is already on day 0', async () => {
    const ctx = await startTempServer();
    contexts.push(ctx);

    const initialSettingsRes = await fetch(`${ctx.baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        weeklyBudgetEur: MAX_WEEKLY_BUDGET_EUR,
        blockedAllergens: ['peanuts'],
        selectedStoreId: 'dunnes',
      }),
    });
    expect(initialSettingsRes.status).toBe(200);

    const bootRes = await fetch(`${ctx.baseUrl}/api/bootstrap`);
    expect(bootRes.status).toBe(200);
    const boot = (await bootRes.json()) as BootstrapFixturePayload;

    const eligibleByCost = getEligibleRecipesByCost(
      boot.recipes,
      boot.metricsByRecipeId,
      boot.settings
    );
    expect(eligibleByCost.length).toBeGreaterThanOrEqual(2);

    const eligibleIds = new Set(eligibleByCost.map((recipe) => recipe.id));
    const seededSecond = boot.recipes[1];
    const day0Recipe =
      seededSecond && eligibleIds.has(seededSecond.id) ? seededSecond : eligibleByCost[1]!;

    const otherEligible = eligibleByCost.filter((recipe) => recipe.id !== day0Recipe.id);
    expect(otherEligible.length).toBeGreaterThanOrEqual(1);
    const otherSixRecipes = Array.from(
      { length: 6 },
      (_, idx) => otherEligible[idx % otherEligible.length]!
    );

    const day0Cost = boot.metricsByRecipeId[day0Recipe.id]!.totalCostEur;
    const cheapestSwapCost = boot.metricsByRecipeId[otherEligible[0]!.id]!.totalCostEur;
    const otherSixCost = otherSixRecipes.reduce(
      (sum, recipe) => sum + boot.metricsByRecipeId[recipe.id]!.totalCostEur,
      0
    );
    const minBudgetForPlanAndSwap = Math.ceil(Math.max(day0Cost, cheapestSwapCost) + otherSixCost) + 1;
    const explicitBudgetCap = Math.min(
      MAX_WEEKLY_BUDGET_EUR,
      Math.max(85, minBudgetForPlanAndSwap)
    );
    expect(minBudgetForPlanAndSwap).toBeLessThanOrEqual(explicitBudgetCap);

    const settingsRes = await fetch(`${ctx.baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        weeklyBudgetEur: explicitBudgetCap,
        blockedAllergens: boot.settings.blockedAllergens,
        selectedStoreId: boot.settings.selectedStoreId,
        servings: boot.settings.servings,
      }),
    });
    expect(settingsRes.status).toBe(200);

    const days = [day0Recipe, ...otherSixRecipes].map((recipe, dayIndex) => ({
      dayIndex,
      recipeId: recipe.id,
      servings: boot.settings.servings,
      locked: false,
    }));

    const encodedWeek = encodeURIComponent(boot.currentWeek);
    const putRes = await fetch(`${ctx.baseUrl}/api/plans/${encodedWeek}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ days }),
    });
    expect(putRes.status).toBe(200);

    const directSwapSameRecipeRes = await fetch(`${ctx.baseUrl}/api/plans/${encodedWeek}/swap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dayIndex: 0, recipeId: day0Recipe.id }),
    });
    expect(directSwapSameRecipeRes.status).toBe(422);

    const summary = await verifyMealSwap(ctx.baseUrl, boot.currentWeek);
    expect(summary).toMatch(/^day 0 swapped to .+, \d+ items in sync$/);

    const afterBootRes = await fetch(`${ctx.baseUrl}/api/bootstrap`);
    expect(afterBootRes.status).toBe(200);
    const afterBoot = (await afterBootRes.json()) as {
      plans: MealPlan[];
      metricsByRecipeId: Record<string, RecipeMetrics>;
    };
    const persistedPlan = afterBoot.plans.find((p) => p.weekStart === boot.currentWeek);
    const day0RecipeId = persistedPlan?.days.find((d) => d.dayIndex === 0)?.recipeId;
    expect(day0RecipeId).toBeDefined();
    expect(day0RecipeId).not.toBe(day0Recipe.id);
    expect(summary).toContain(day0RecipeId!);
    expect(afterBoot.metricsByRecipeId[day0RecipeId!]?.allergens ?? []).not.toContain('peanuts');
  });

  it('fails with a clear error when swap-candidates returns no eligible recipes', async () => {
    const ctx = await startTempServer();
    contexts.push(ctx);

    const bootRes = await fetch(`${ctx.baseUrl}/api/bootstrap`);
    expect(bootRes.status).toBe(200);
    const boot = (await bootRes.json()) as BootstrapFixturePayload;

    const eligibleByCost = getEligibleRecipesByCost(
      boot.recipes,
      boot.metricsByRecipeId,
      boot.settings
    );
    const keptRecipe = eligibleByCost[0];
    expect(keptRecipe).toBeDefined();

    const keptRecipeCost = boot.metricsByRecipeId[keptRecipe!.id]!.totalCostEur;
    const minBudgetForSevenDays = Math.ceil(keptRecipeCost * 7) + 1;
    const explicitBudgetCap = Math.min(
      MAX_WEEKLY_BUDGET_EUR,
      Math.max(MIN_WEEKLY_BUDGET_EUR, minBudgetForSevenDays)
    );
    expect(minBudgetForSevenDays).toBeLessThanOrEqual(explicitBudgetCap);

    const settingsRes = await fetch(`${ctx.baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        weeklyBudgetEur: explicitBudgetCap,
        blockedAllergens: boot.settings.blockedAllergens,
        selectedStoreId: boot.settings.selectedStoreId,
        servings: boot.settings.servings,
      }),
    });
    expect(settingsRes.status).toBe(200);

    for (const recipe of boot.recipes) {
      if (recipe.id === keptRecipe!.id) continue;
      const delRes = await fetch(`${ctx.baseUrl}/api/recipes/${encodeURIComponent(recipe.id)}`, {
        method: 'DELETE',
      });
      expect(delRes.status).toBe(200);
    }

    const days = Array.from({ length: 7 }, (_, dayIndex) => ({
      dayIndex,
      recipeId: keptRecipe!.id,
      servings: boot.settings.servings,
      locked: false,
    }));
    const putRes = await fetch(`${ctx.baseUrl}/api/plans/${encodeURIComponent(boot.currentWeek)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ days }),
    });
    expect(putRes.status).toBe(200);

    await expect(verifyMealSwap(ctx.baseUrl, boot.currentWeek)).rejects.toThrow(
      /No eligible swap candidates returned/
    );
  });

  it('URL-encodes weekStart across all verifyMealSwap API requests', async () => {
    const rawWeekStart = '2026-04-13/extra?injected=1#frag';
    const encodedWeekStart = encodeURIComponent(rawWeekStart);
    const requestedUrls: string[] = [];

    const stubServer = http.createServer((req, res) => {
      const url = req.url ?? '';
      requestedUrls.push(url);
      res.setHeader('Content-Type', 'application/json');

      if (req.method === 'GET' && url === `/api/plans/${encodedWeekStart}/swap-candidates/0`) {
        res.statusCode = 200;
        res.end(JSON.stringify({ candidates: [{ recipe: { id: 'recipe-swapped' } }] }));
        return;
      }
      if (req.method === 'POST' && url === `/api/plans/${encodedWeekStart}/swap`) {
        res.statusCode = 200;
        res.end(
          JSON.stringify({
            plan: {
              id: `plan-${rawWeekStart}`,
              weekStart: rawWeekStart,
              storeId: 'dunnes',
              budgetCapEur: 85,
              days: [{ dayIndex: 0, recipeId: 'recipe-swapped', servings: 4, locked: false }],
              createdAt: '2026-04-13T00:00:00.000Z',
            },
            shoppingList: {
              storeId: 'dunnes',
              weekStart: rawWeekStart,
              items: [{ key: 'item-1' }],
              byAisle: {},
              totalBasketCostEur: 10,
              mealProportionalCostEur: 10,
              checkedCount: 0,
              totalCount: 1,
              missingPriceIngredientIds: [],
            },
          })
        );
        return;
      }
      if (req.method === 'GET' && url === '/api/bootstrap') {
        res.statusCode = 200;
        res.end(
          JSON.stringify({
            plans: [
              {
                id: `plan-${rawWeekStart}`,
                weekStart: rawWeekStart,
                storeId: 'dunnes',
                budgetCapEur: 85,
                days: [{ dayIndex: 0, recipeId: 'recipe-swapped', servings: 4, locked: false }],
                createdAt: '2026-04-13T00:00:00.000Z',
              },
            ],
          })
        );
        return;
      }
      if (req.method === 'GET' && url === `/api/shopping-list/${encodedWeekStart}`) {
        res.statusCode = 200;
        res.end(
          JSON.stringify({
            storeId: 'dunnes',
            weekStart: rawWeekStart,
            items: [{ key: 'item-1' }],
            byAisle: {},
            totalBasketCostEur: 10,
            mealProportionalCostEur: 10,
            checkedCount: 0,
            totalCount: 1,
            missingPriceIngredientIds: [],
          })
        );
        return;
      }

      res.statusCode = 404;
      res.end(JSON.stringify({ error: `Unexpected request: ${req.method} ${url}` }));
    });

    await new Promise<void>((resolve) => stubServer.listen(0, '127.0.0.1', () => resolve()));
    extraServers.push(stubServer);
    const addr = stubServer.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const summary = await verifyMealSwap(baseUrl, rawWeekStart);
    expect(summary).toBe('day 0 swapped to recipe-swapped, 1 items in sync');
    expect(requestedUrls).toEqual([
      `/api/plans/${encodedWeekStart}/swap-candidates/0`,
      `/api/plans/${encodedWeekStart}/swap`,
      '/api/bootstrap',
      `/api/shopping-list/${encodedWeekStart}`,
    ]);
  });
});
