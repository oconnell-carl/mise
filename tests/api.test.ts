import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import http, { type Server } from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AddressInfo } from 'node:net';
import { MiseDb } from '../src/server/db.js';
import { createApp } from '../src/server/app.js';
import { FALLBACK_PLACEHOLDER_NUTRITION } from '../src/shared/types.js';
import {
  createBoundedDnsLookup,
  type PinnedHttpRequest,
  type PublicDnsLookup,
} from '../src/server/urlImporter.js';
import { parseStorePriceDraft } from '../src/client/components/ProfileTab.js';

let db: MiseDb;
let server: Server;
let baseUrl: string;
const dnsLookups: string[] = [];

const mockLookupDns: PublicDnsLookup = async (hostname) => {
  dnsLookups.push(hostname);
  if (hostname === 'cdn.example.com') {
    return [{ address: '198.51.100.10', family: 4 }];
  }
  if (hostname === 'public-img.example.com') {
    return [{ address: '203.0.113.25', family: 4 }];
  }
  if (hostname === 'recipes.example') {
    return [{ address: '198.51.100.20', family: 4 }];
  }
  if (hostname === '127.0.0.1.nip.io') {
    return [{ address: '127.0.0.1', family: 4 }];
  }
  if (hostname === 'rebind-rfc1918.example') {
    return [{ address: '192.168.0.10', family: 4 }];
  }
  if (hostname === 'rebind-cgnat.example') {
    return [{ address: '100.64.0.2', family: 4 }];
  }
  if (hostname === 'rebind-linklocal.example') {
    return [{ address: '169.254.169.254', family: 4 }];
  }
  throw new Error(`Unexpected DNS lookup in test: ${hostname}`);
};

beforeAll(async () => {
  db = new MiseDb(':memory:');
  const app = createApp(db, { lookupDns: mockLookupDns, politeDelayMs: 0 });
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  db.close();
});

describe('mise API integration', () => {
  it('bootstraps with seeded recipes, Irish stores, and an initial 7-day plan', async () => {
    const res = await fetch(`${baseUrl}/api/bootstrap`);
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      stores: unknown[];
      recipes: unknown[];
      plans: Array<{ weekStart: string; days: unknown[] }>;
      currentWeek: string;
    };
    expect(data.stores).toHaveLength(5);
    expect(data.recipes.length).toBeGreaterThanOrEqual(12);
    expect(data.plans.length).toBeGreaterThanOrEqual(1);
    expect(data.plans[0]!.days).toHaveLength(7);

    const shopRes = await fetch(`${baseUrl}/api/shopping-list/${data.currentWeek}`);
    expect(shopRes.status).toBe(200);
    const shop = (await shopRes.json()) as { items: Array<{ key: string }>; totalCount: number };
    expect(shop.totalCount).toBeGreaterThan(5);

    const firstKey = shop.items[0]!.key;
    const checkRes = await fetch(`${baseUrl}/api/shopping-list/${data.currentWeek}/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ itemKey: firstKey, checked: true }),
    });
    expect(checkRes.status).toBe(200);

    const shopAfter = (await (await fetch(`${baseUrl}/api/shopping-list/${data.currentWeek}`)).json()) as {
      checkedCount: number;
    };
    expect(shopAfter.checkedCount).toBe(1);
  });

  it('rejects private URLs on /api/recipes/import', async () => {
    const res = await fetch(`${baseUrl}/api/recipes/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'http://127.0.0.1:3847/api/health' }),
    });
    expect(res.status).toBe(400);
  });

  it('updates a local store price and persists it', async () => {
    const res = await fetch(`${baseUrl}/api/stores/aldi-ie/prices/chicken-breast`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ priceEur: 4.49, packSize: 500 }),
    });
    expect(res.status).toBe(200);
    const updated = (await res.json()) as { priceEur: number; packSize: number; source: string };
    expect(updated.priceEur).toBe(4.49);
    expect(updated.packSize).toBe(500);
    expect(updated.source).toBe('local');
  });

  it('rejects empty, null, non-numeric, zero, negative, and out-of-bounds store price edits without overwriting stored prices', async () => {
    const validRes = await fetch(`${baseUrl}/api/stores/aldi-ie/prices/chicken-breast`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ priceEur: 4.75, packSize: 500 }),
    });
    expect(validRes.status).toBe(200);

    const invalidPayloads: Array<Record<string, unknown>> = [
      { priceEur: '', packSize: 500 },
      { priceEur: '   ', packSize: 500 },
      { priceEur: null, packSize: 500 },
      { packSize: 500 },
      { priceEur: 'abc', packSize: 500 },
      { priceEur: '4.75', packSize: 500 },
      { priceEur: false, packSize: 500 },
      { priceEur: true, packSize: 500 },
      { priceEur: 0, packSize: 500 },
      { priceEur: -2.5, packSize: 500 },
      { priceEur: 0.001, packSize: 500 },
      { priceEur: 500.01, packSize: 500 },
      { priceEur: 4.75, packSize: '' },
      { priceEur: 4.75, packSize: null },
      { priceEur: 4.75 },
      { priceEur: 4.75, packSize: '500' },
      { priceEur: 4.75, packSize: 'abc' },
      { priceEur: 4.75, packSize: 0 },
      { priceEur: 4.75, packSize: -100 },
      { priceEur: 4.75, packSize: 100001 },
      { priceEur: 4.75, packSize: 500, packUnit: '' },
      { priceEur: 4.75, packSize: 500, packUnit: '   ' },
      { priceEur: 4.75, packSize: 500, packUnit: 'kg' },
      { priceEur: 4.75, packSize: 500, packUnit: 'oz' },
      { priceEur: 4.75, packSize: 500, packUnit: 'G' },
      { priceEur: 4.75, packSize: 500, packUnit: null },
      { priceEur: 4.75, packSize: 500, packUnit: 123 },
      { priceEur: 4.75, packSize: 500, packUnit: true },
      { priceEur: 4.75, packSize: 500, packUnit: [] },
      { priceEur: 4.75, packSize: 500, packUnit: {} },
    ];

    for (const payload of invalidPayloads) {
      const res = await fetch(`${baseUrl}/api/stores/aldi-ie/prices/chicken-breast`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      expect(res.status, `expected 400 for ${JSON.stringify(payload)}`).toBe(400);
    }

    const bootRes = await fetch(`${baseUrl}/api/bootstrap`);
    expect(bootRes.status).toBe(200);
    const boot = (await bootRes.json()) as {
      prices: Array<{
        storeId: string;
        ingredientId: string;
        priceEur: number;
        packSize: number;
        packUnit: string;
      }>;
    };
    const stored = boot.prices.find(
      (p) => p.storeId === 'aldi-ie' && p.ingredientId === 'chicken-breast'
    );
    expect(stored).toBeDefined();
    expect(stored?.priceEur).toBe(4.75);
    expect(stored?.packSize).toBe(500);
    expect(stored?.packUnit).toBe('g');

    const validPackUnits: Array<{ ingredientId: string; packSize: number; packUnit: 'g' | 'ml' | 'pcs' }> = [
      { ingredientId: 'chicken-breast', packSize: 500, packUnit: 'g' },
      { ingredientId: 'olive-oil', packSize: 500, packUnit: 'ml' },
      { ingredientId: 'onion', packSize: 3, packUnit: 'pcs' },
    ];
    for (const validCase of validPackUnits) {
      const validPackUnitRes = await fetch(
        `${baseUrl}/api/stores/aldi-ie/prices/${validCase.ingredientId}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            priceEur: 4.75,
            packSize: validCase.packSize,
            packUnit: validCase.packUnit,
          }),
        }
      );
      expect(validPackUnitRes.status).toBe(200);
      const validPackUnitBody = (await validPackUnitRes.json()) as { packUnit: string };
      expect(validPackUnitBody.packUnit).toBe(validCase.packUnit);
    }

    const unpricedIngRes = await fetch(`${baseUrl}/api/ingredients`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'saffron-threads-test',
        name: 'Saffron threads',
        aisle: 'Spices & Oils',
        baseUnit: 'g',
        allergens: [],
      }),
    });
    expect(unpricedIngRes.status).toBe(201);

    for (const payload of [
      { priceEur: '', packSize: 10 },
      { priceEur: null, packSize: 10 },
      { priceEur: 0, packSize: 10 },
      { priceEur: 'free', packSize: 10 },
    ]) {
      const res = await fetch(`${baseUrl}/api/stores/tesco-ie/prices/saffron-threads-test`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      expect(res.status).toBe(400);
    }

    const recipeRes = await fetch(`${baseUrl}/api/recipes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Saffron Broth Test',
        servings: 2,
        ingredients: [
          {
            id: 'ing-saffron',
            ingredientId: 'saffron-threads-test',
            name: 'Saffron threads',
            quantity: 2,
            unit: 'g',
            orderIndex: 0,
          },
        ],
        steps: [
          {
            id: 'step-saffron',
            stageIndex: 0,
            stageLabel: 'Simmer',
            instruction: 'Steep saffron threads.',
            ingredientIds: ['ing-saffron'],
          },
        ],
      }),
    });
    expect(recipeRes.status).toBe(201);
    const saffronRecipe = (await recipeRes.json()) as { id: string };

    const recipesRes = await fetch(`${baseUrl}/api/recipes`);
    const recipesData = (await recipesRes.json()) as {
      metricsByRecipeId: Record<string, { missingPriceIngredientIds: string[] }>;
    };
    expect(recipesData.metricsByRecipeId[saffronRecipe.id]?.missingPriceIngredientIds).toEqual([
      'saffron-threads-test',
    ]);
  });

  it('validates ProfileTab store price drafts strictly before submission', () => {
    expect(parseStorePriceDraft({ priceEur: '', packSize: '500' }).ok).toBe(false);
    expect(parseStorePriceDraft({ priceEur: '   ', packSize: '500' }).ok).toBe(false);
    expect(parseStorePriceDraft({ priceEur: '0', packSize: '500' }).ok).toBe(false);
    expect(parseStorePriceDraft({ priceEur: '0.00', packSize: '500' }).ok).toBe(false);
    expect(parseStorePriceDraft({ priceEur: '0.001', packSize: '500' }).ok).toBe(false);
    expect(parseStorePriceDraft({ priceEur: '-1.25', packSize: '500' }).ok).toBe(false);
    expect(parseStorePriceDraft({ priceEur: 'abc', packSize: '500' }).ok).toBe(false);
    expect(parseStorePriceDraft({ priceEur: '500.01', packSize: '500' }).ok).toBe(false);
    expect(parseStorePriceDraft({ priceEur: '3.50', packSize: '' }).ok).toBe(false);
    expect(parseStorePriceDraft({ priceEur: '3.50', packSize: '0' }).ok).toBe(false);
    expect(parseStorePriceDraft({ priceEur: '3.50', packSize: '-5' }).ok).toBe(false);
    expect(parseStorePriceDraft({ priceEur: '3.50', packSize: 'abc' }).ok).toBe(false);
    expect(parseStorePriceDraft({ priceEur: '3.50', packSize: '100001' }).ok).toBe(false);
    expect(parseStorePriceDraft({ priceEur: ' 4.49 ', packSize: ' 500 ' })).toEqual({
      ok: true,
      priceEur: 4.49,
      packSize: 500,
    });
  });

  it('strips non-http sourceUrl on manual recipe create (S6 regression)', async () => {
    const res = await fetch(`${baseUrl}/api/recipes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Safe Link Test',
        sourceUrl: 'javascript:alert(1)',
      }),
    });
    expect(res.status).toBe(201);
    const created = (await res.json()) as { sourceUrl?: string };
    expect(created.sourceUrl).toBeUndefined();
  });

  it('defaults onboardingCompleted to false and persists onboarding preferences + generates compliant plan', async () => {
    const bootRes = await fetch(`${baseUrl}/api/bootstrap`);
    expect(bootRes.status).toBe(200);
    const boot = (await bootRes.json()) as {
      settings: { onboardingCompleted: boolean };
      currentWeek: string;
    };
    expect(boot.settings.onboardingCompleted).toBe(false);

    const putRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        selectedStoreId: 'dunnes',
        weeklyBudgetEur: 75,
        servings: 2,
        kidFriendly: true,
        foodPriorities: ['high-protein', 'quick-prep', 'high-protein'],
        nutritionTargets: {
          dailyKcal: 2100,
          perMealKcal: 620,
          proteinG: 42,
          carbsG: 55,
          fatG: 18,
        },
        blockedAllergens: ['peanuts', 'shellfish'],
        availableAppliances: ['hob', 'oven', 'air-fryer'],
        onboardingCompleted: true,
      }),
    });
    expect(putRes.status).toBe(200);
    const saved = (await putRes.json()) as {
      selectedStoreId: string;
      weeklyBudgetEur: number;
      servings: number;
      kidFriendly: boolean;
      foodPriorities: string[];
      nutritionTargets?: {
        dailyKcal?: number;
        perMealKcal?: number;
        proteinG?: number;
        carbsG?: number;
        fatG?: number;
      };
      blockedAllergens: string[];
      onboardingCompleted: boolean;
    };
    expect(saved.onboardingCompleted).toBe(true);
    expect(saved.selectedStoreId).toBe('dunnes');
    expect(saved.weeklyBudgetEur).toBe(75);
    expect(saved.servings).toBe(2);
    expect(saved.kidFriendly).toBe(true);
    expect(saved.foodPriorities).toEqual(['high-protein', 'quick-prep']);
    expect(saved.nutritionTargets).toEqual({
      dailyKcal: 2100,
      perMealKcal: 620,
      proteinG: 42,
      carbsG: 55,
      fatG: 18,
    });
    expect(saved.blockedAllergens).toEqual(['peanuts', 'shellfish']);

    const planRes = await fetch(`${baseUrl}/api/plans/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ weekStart: boot.currentWeek, keepLocked: false }),
    });
    expect(planRes.status).toBe(200);
    const planData = (await planRes.json()) as {
      plan: { days: unknown[]; budgetCapEur: number; storeId: string };
      totalCostEur: number;
    };
    expect(planData.plan.days).toHaveLength(7);
    expect(planData.plan.storeId).toBe('dunnes');
    expect(planData.totalCostEur).toBeLessThanOrEqual(75);

    const clearRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nutritionTargets: null }),
    });
    expect(clearRes.status).toBe(200);
    const cleared = (await clearRes.json()) as { nutritionTargets?: unknown };
    expect(cleared.nutritionTargets).toBeUndefined();
  });

  it('serves bundled local imageUrl on seeded recipes and sanitizes unsafe/private imageUrl on create/update', async () => {
    const bootRes = await fetch(`${baseUrl}/api/bootstrap`);
    const boot = (await bootRes.json()) as { recipes: Array<{ id: string; imageUrl?: string }> };
    const seeded = boot.recipes.filter((r) => !r.id.startsWith('recipe-'));
    expect(seeded.length).toBeGreaterThanOrEqual(14);
    expect(
      seeded.every((r) => typeof r.imageUrl === 'string' && r.imageUrl.startsWith('/api/recipe-images/'))
    ).toBe(true);

    const imgRes = await fetch(`${baseUrl}${seeded[0]!.imageUrl}`);
    expect(imgRes.status).toBe(200);
    expect(imgRes.headers.get('content-type')).toMatch(/^image\/jpeg/);

    const createRes = await fetch(`${baseUrl}/api/recipes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Photo Sanitize Test',
        imageUrl: 'javascript:alert(1)',
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { id: string; imageUrl?: string };
    expect(created.imageUrl).toBeUndefined();

    const privateRes = await fetch(`${baseUrl}/api/recipes/${created.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageUrl: 'http://192.168.1.1/pixel.png' }),
    });
    expect(privateRes.status).toBe(200);
    const afterPrivate = (await privateRes.json()) as { imageUrl?: string };
    expect(afterPrivate.imageUrl).toBeUndefined();

    const updateRes = await fetch(`${baseUrl}/api/recipes/${created.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageUrl: 'https://cdn.example.com/dish.jpg' }),
    });
    expect(updateRes.status).toBe(200);
    const updated = (await updateRes.json()) as { imageUrl?: string };
    expect(updated.imageUrl).toBe('https://cdn.example.com/dish.jpg');
  });

  it('PUT /api/plans/:weekStart saves valid custom weeks and rejects over-budget or allergen-violating plans with 422', async () => {
    const settingsRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        selectedStoreId: 'tesco-ie',
        weeklyBudgetEur: 60,
        servings: 4,
        blockedAllergens: ['dairy'],
        dietaryPreferences: [],
        availableAppliances: ['hob', 'oven', 'air-fryer', 'slow-cooker', 'microwave', 'blender'],
      }),
    });
    expect(settingsRes.status).toBe(200);

    const bootRes = await fetch(`${baseUrl}/api/bootstrap`);
    const boot = (await bootRes.json()) as {
      currentWeek: string;
      recipes: Array<{ id: string }>;
      metricsByRecipeId: Record<string, { totalCostEur: number; allergens: string[] }>;
    };

    const dairyFreeRecipes = boot.recipes
      .filter((r) => !(boot.metricsByRecipeId[r.id]?.allergens ?? []).includes('dairy'))
      .sort(
        (a, b) =>
          (boot.metricsByRecipeId[a.id]?.totalCostEur ?? 999) -
          (boot.metricsByRecipeId[b.id]?.totalCostEur ?? 999)
      );
    const dairyRecipe = boot.recipes.find((r) =>
      (boot.metricsByRecipeId[r.id]?.allergens ?? []).includes('dairy')
    );
    expect(dairyFreeRecipes.length).toBeGreaterThanOrEqual(7);
    expect(dairyRecipe).toBeDefined();

    const validDays = dairyFreeRecipes.slice(0, 7).map((r, idx) => ({
      dayIndex: idx,
      recipeId: r.id,
      servings: 4,
      locked: idx === 0,
    }));
    const okRes = await fetch(`${baseUrl}/api/plans/${boot.currentWeek}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ days: validDays }),
    });
    expect(okRes.status).toBe(200);
    const okData = (await okRes.json()) as {
      plan: { weekStart: string; days: Array<{ dayIndex: number; recipeId: string; locked: boolean }> };
      totalCostEur: number;
      remainingBudgetEur: number;
    };
    expect(okData.plan.days).toHaveLength(7);
    expect(okData.plan.days[0]!.locked).toBe(true);
    expect(okData.totalCostEur).toBeLessThanOrEqual(60);
    expect(okData.remainingBudgetEur).toBeGreaterThanOrEqual(0);

    const allergenDays = validDays.map((d, idx) =>
      idx === 3 ? { ...d, recipeId: dairyRecipe!.id } : d
    );
    const allergenRes = await fetch(`${baseUrl}/api/plans/${boot.currentWeek}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ days: allergenDays }),
    });
    expect(allergenRes.status).toBe(422);
    const allergenErr = (await allergenRes.json()) as { error: string; offendingAllergens?: string[] };
    expect(allergenErr.error).toMatch(/blocked allergen/i);
    expect(allergenErr.offendingAllergens).toContain('dairy');

    await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ weeklyBudgetEur: 12 }),
    });
    const overBudgetRes = await fetch(`${baseUrl}/api/plans/${boot.currentWeek}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ days: validDays }),
    });
    expect(overBudgetRes.status).toBe(422);
    const overBudgetErr = (await overBudgetRes.json()) as { error: string };
    expect(overBudgetErr.error).toMatch(/exceeds your weekly budget cap/i);

    const missingRecipeRes = await fetch(`${baseUrl}/api/plans/${boot.currentWeek}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        days: validDays.map((d, idx) => (idx === 0 ? { ...d, recipeId: 'does-not-exist' } : d)),
      }),
    });
    expect(missingRecipeRes.status).toBe(422);

    const badRes = await fetch(`${baseUrl}/api/plans/${boot.currentWeek}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ days: validDays.slice(0, 3) }),
    });
    expect(badRes.status).toBe(400);

    await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        selectedStoreId: 'tesco-ie',
        weeklyBudgetEur: 80,
        servings: 4,
        blockedAllergens: [],
        dietaryPreferences: [],
      }),
    });
  });

  it('POST /api/plans/generate refreshes unlocked meals, updates shopping list, clears checks, and sets no-store', async () => {
    const bootRes = await fetch(`${baseUrl}/api/bootstrap`);
    expect(bootRes.headers.get('cache-control')).toBe('no-store');
    const boot = (await bootRes.json()) as { currentWeek: string };

    const gen1Res = await fetch(`${baseUrl}/api/plans/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ weekStart: boot.currentWeek, keepLocked: false }),
    });
    expect(gen1Res.status).toBe(200);
    const gen1 = (await gen1Res.json()) as {
      plan: { days: Array<{ recipeId: string }> };
      shoppingList: { items: Array<{ key: string }>; checkedCount: number; totalCount: number };
    };
    expect(gen1.shoppingList.totalCount).toBeGreaterThan(0);

    const firstKey = gen1.shoppingList.items[0]!.key;
    await fetch(`${baseUrl}/api/shopping-list/${boot.currentWeek}/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ itemKey: firstKey, checked: true }),
    });

    const gen2Res = await fetch(`${baseUrl}/api/plans/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ weekStart: boot.currentWeek, keepLocked: true }),
    });
    expect(gen2Res.status).toBe(200);
    const gen2 = (await gen2Res.json()) as {
      plan: { days: Array<{ recipeId: string }> };
      shoppingList: { items: Array<{ key: string }>; checkedCount: number; totalCount: number };
    };

    const set1 = new Set(gen1.plan.days.map((d) => d.recipeId));
    const set2 = new Set(gen2.plan.days.map((d) => d.recipeId));
    const overlap = Array.from(set2).filter((id) => set1.has(id));
    expect(overlap.length).toBeLessThan(set1.size);
    expect(gen2.shoppingList.checkedCount).toBe(0);

    const shopRes = await fetch(`${baseUrl}/api/shopping-list/${boot.currentWeek}`);
    expect(shopRes.headers.get('cache-control')).toBe('no-store');
    const shop = (await shopRes.json()) as { totalCount: number; items: Array<{ key: string }> };
    expect(shop.totalCount).toBe(gen2.shoppingList.totalCount);
    expect(shop.items.map((i) => i.key)).toEqual(gen2.shoppingList.items.map((i) => i.key));
  });

  it('flags unknown ingredient IDs, blocks unresolved recipes from plans, and supports local catalog creation with allergens & price', async () => {
    const createRecipeRes = await fetch(`${baseUrl}/api/recipes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Peanut Satay Noodles',
        servings: 2,
        prepMin: 10,
        cookMin: 15,
        appliances: ['hob'],
        ingredients: [
          {
            id: 'ing-1',
            ingredientId: 'custom-unregistered-satay',
            name: 'Satay paste',
            quantity: 100,
            unit: 'g',
            orderIndex: 0,
          },
        ],
        steps: [
          {
            id: 'step-1',
            stageIndex: 0,
            stageLabel: 'Cook',
            instruction: 'Warm satay paste with water.',
            ingredientIds: ['ing-1'],
          },
        ],
      }),
    });
    expect(createRecipeRes.status).toBe(201);
    const createdRecipe = (await createRecipeRes.json()) as {
      id: string;
      ingredients: Array<{ id: string; ingredientId: string; name: string; quantity: number; unit: string; orderIndex: number }>;
    };

    const recipesRes = await fetch(`${baseUrl}/api/recipes`);
    const recipesPayload = (await recipesRes.json()) as {
      metricsByRecipeId: Record<string, { unknownIngredientIds: string[]; allergens: string[]; totalCostEur: number }>;
    };
    expect(recipesPayload.metricsByRecipeId[createdRecipe.id]?.unknownIngredientIds).toEqual([
      'custom-unregistered-satay',
    ]);

    const bootRes = await fetch(`${baseUrl}/api/bootstrap`);
    const boot = (await bootRes.json()) as { currentWeek: string; recipes: Array<{ id: string }> };
    const safeRecipeId = boot.recipes.find((r) => r.id !== createdRecipe.id)!.id;
    const rejectPlanRes = await fetch(`${baseUrl}/api/plans/${boot.currentWeek}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        days: [
          { dayIndex: 0, recipeId: createdRecipe.id, servings: 2, locked: false },
          ...([1, 2, 3, 4, 5, 6].map((dayIndex) => ({
            dayIndex,
            recipeId: safeRecipeId,
            servings: 2,
            locked: false,
          }))),
        ],
      }),
    });
    expect(rejectPlanRes.status).toBe(422);
    const rejectBody = (await rejectPlanRes.json()) as { unknownIngredientIds?: string[] };
    expect(rejectBody.unknownIngredientIds).toEqual(['custom-unregistered-satay']);

    const rejectSwapRes = await fetch(`${baseUrl}/api/plans/${boot.currentWeek}/swap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dayIndex: 0, recipeId: createdRecipe.id }),
    });
    expect(rejectSwapRes.status).toBe(422);
    const rejectSwapBody = (await rejectSwapRes.json()) as {
      error?: string;
      unknownIngredientIds?: string[];
    };
    expect(rejectSwapBody.unknownIngredientIds).toEqual(['custom-unregistered-satay']);
    expect(rejectSwapBody.error).toMatch(/unresolved ingredient/i);

    const missingAllergensRes = await fetch(`${baseUrl}/api/ingredients`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Satay paste', aisle: 'Spices & Oils', baseUnit: 'g' }),
    });
    expect(missingAllergensRes.status).toBe(400);

    const badAllergenRes = await fetch(`${baseUrl}/api/ingredients`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Satay paste',
        aisle: 'Spices & Oils',
        baseUnit: 'g',
        allergens: ['not-a-real-allergen'],
      }),
    });
    expect(badAllergenRes.status).toBe(400);

    const nullKcalRes = await fetch(`${baseUrl}/api/ingredients`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Satay paste',
        aisle: 'Spices & Oils',
        baseUnit: 'g',
        allergens: ['peanuts'],
        nutritionPer100: { kcal: null, proteinG: 5, carbsG: 10, fatG: 10, fiberG: 2 },
      }),
    });
    expect(nullKcalRes.status).toBe(400);

    const zeroGramsRes = await fetch(`${baseUrl}/api/ingredients`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Satay paste',
        aisle: 'Spices & Oils',
        baseUnit: 'g',
        gramsPerPiece: 0,
        allergens: ['peanuts'],
      }),
    });
    expect(zeroGramsRes.status).toBe(400);

    const emptyPriceCoerceRes = await fetch(`${baseUrl}/api/ingredients`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Satay paste',
        aisle: 'Spices & Oils',
        baseUnit: 'g',
        allergens: ['peanuts'],
        initialPrice: { storeId: 'tesco-ie', priceEur: '', packSize: 200, packUnit: 'g' },
      }),
    });
    expect(emptyPriceCoerceRes.status).toBe(400);

    for (const invalidInitialPrice of [0, -1.5, 0.001]) {
      const nonPositivePriceRes = await fetch(`${baseUrl}/api/ingredients`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Satay paste',
          aisle: 'Spices & Oils',
          baseUnit: 'g',
          allergens: ['peanuts'],
          initialPrice: {
            storeId: 'tesco-ie',
            priceEur: invalidInitialPrice,
            packSize: 200,
            packUnit: 'g',
          },
        }),
      });
      expect(
        nonPositivePriceRes.status,
        `expected 400 for initialPrice.priceEur=${invalidInitialPrice}`
      ).toBe(400);
    }

    const overMaxPriceRes = await fetch(`${baseUrl}/api/ingredients`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Satay paste',
        aisle: 'Spices & Oils',
        baseUnit: 'g',
        allergens: ['peanuts'],
        initialPrice: { storeId: 'tesco-ie', priceEur: 600, packSize: 200, packUnit: 'g' },
      }),
    });
    expect(overMaxPriceRes.status).toBe(400);

    const mismatchUnitRes = await fetch(`${baseUrl}/api/ingredients`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Satay paste',
        aisle: 'Spices & Oils',
        baseUnit: 'g',
        allergens: ['peanuts'],
        initialPrice: { storeId: 'tesco-ie', priceEur: 2.5, packSize: 1, packUnit: 'pcs' },
      }),
    });
    expect(mismatchUnitRes.status).toBe(400);

    const createIngRes = await fetch(`${baseUrl}/api/ingredients`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'satay-paste-test',
        name: 'Satay paste',
        aisle: 'Spices & Oils',
        baseUnit: 'g',
        allergens: ['peanuts', 'soy'],
        nutritionPer100: { kcal: 240, proteinG: 10, carbsG: 16, fatG: 14, fiberG: 4 },
        initialPrice: {
          storeId: 'tesco-ie',
          priceEur: 2.5,
          packSize: 200,
          packUnit: 'g',
          imageUrl: 'http://127.0.0.1/evil.png',
          productUrl: 'http://localhost:3847/admin',
        },
      }),
    });
    expect(createIngRes.status).toBe(201);
    const createdIng = (await createIngRes.json()) as {
      ingredient: { id: string; allergens: string[] };
      storePrice: { priceEur: number; imageUrl?: string; productUrl?: string } | null;
    };
    expect(createdIng.ingredient.id).toBe('satay-paste-test');
    expect(createdIng.ingredient.allergens).toEqual(['peanuts', 'soy']);
    expect(createdIng.storePrice?.priceEur).toBe(2.5);
    expect(createdIng.storePrice?.imageUrl).toBeUndefined();
    expect(createdIng.storePrice?.productUrl).toBeUndefined();

    const dupRes = await fetch(`${baseUrl}/api/ingredients`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'satay-paste-test',
        name: 'Duplicate',
        aisle: 'Spices & Oils',
        baseUnit: 'g',
        allergens: [],
      }),
    });
    expect(dupRes.status).toBe(409);

    const noAllergenRes = await fetch(`${baseUrl}/api/ingredients`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Smoked Sea Salt',
        aisle: 'Spices & Oils',
        baseUnit: 'g',
        allergens: [],
      }),
    });
    expect(noAllergenRes.status).toBe(201);
    const noAllergenData = (await noAllergenRes.json()) as {
      ingredient: { id: string; allergens: string[] };
    };
    expect(noAllergenData.ingredient.id).toBe('smoked-sea-salt');
    expect(noAllergenData.ingredient.allergens).toEqual([]);

    await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ selectedStoreId: 'tesco-ie', servings: 2, blockedAllergens: ['peanuts'] }),
    });

    const linkRes = await fetch(`${baseUrl}/api/recipes/${createdRecipe.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ingredients: createdRecipe.ingredients.map((i) => ({
          ...i,
          ingredientId: createdIng.ingredient.id,
        })),
      }),
    });
    expect(linkRes.status).toBe(200);

    const afterRecipesRes = await fetch(`${baseUrl}/api/recipes`);
    const afterRecipes = (await afterRecipesRes.json()) as {
      metricsByRecipeId: Record<
        string,
        {
          unknownIngredientIds: string[];
          allergens: string[];
          totalCostEur: number;
          nutritionPerServing: { kcal: number; proteinG: number; carbsG: number; fatG: number; fiberG: number };
        }
      >;
    };
    const resolvedMetrics = afterRecipes.metricsByRecipeId[createdRecipe.id]!;
    expect(resolvedMetrics.unknownIngredientIds).toEqual([]);
    expect(resolvedMetrics.allergens).toEqual(['peanuts', 'soy']);
    expect(resolvedMetrics.totalCostEur).toBeCloseTo(1.25, 2);
    expect(resolvedMetrics.nutritionPerServing).toEqual({
      kcal: 120,
      proteinG: 5,
      carbsG: 8,
      fatG: 7,
      fiberG: 2,
    });

    const peanutRejectRes = await fetch(`${baseUrl}/api/plans/${boot.currentWeek}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        days: [
          { dayIndex: 0, recipeId: createdRecipe.id, servings: 2, locked: false },
          ...([1, 2, 3, 4, 5, 6].map((dayIndex) => ({
            dayIndex,
            recipeId: safeRecipeId,
            servings: 2,
            locked: false,
          }))),
        ],
      }),
    });
    expect(peanutRejectRes.status).toBe(422);
    const peanutRejectBody = (await peanutRejectRes.json()) as { offendingAllergens?: string[] };
    expect(peanutRejectBody.offendingAllergens).toEqual(['peanuts']);
  });

  it('rejects DNS-rebinding imageUrl on recipe create/update while allowing local paths without DNS lookups', async () => {
    dnsLookups.length = 0;

    const localCreateRes = await fetch(`${baseUrl}/api/recipes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Local Image Recipe',
        imageUrl: '/api/recipe-images/tuscan-chicken-pasta.jpg',
      }),
    });
    expect(localCreateRes.status).toBe(201);
    const localCreated = (await localCreateRes.json()) as { id: string; imageUrl?: string };
    expect(localCreated.imageUrl).toBe('/api/recipe-images/tuscan-chicken-pasta.jpg');
    expect(dnsLookups).toEqual([]);

    for (const rebindingUrl of [
      'https://127.0.0.1.nip.io/evil.jpg',
      'https://rebind-rfc1918.example/lan.jpg',
      'https://rebind-cgnat.example/tailnet.jpg',
      'https://rebind-linklocal.example/meta.jpg',
    ]) {
      const createRes = await fetch(`${baseUrl}/api/recipes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Rebinding Create Test',
          imageUrl: rebindingUrl,
        }),
      });
      expect(createRes.status).toBe(201);
      const created = (await createRes.json()) as { id: string; imageUrl?: string };
      expect(created.imageUrl).toBeUndefined();
      expect(db.getRecipe(created.id)?.imageUrl).toBeUndefined();
    }

    const validCreateRes = await fetch(`${baseUrl}/api/recipes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Public Image Recipe',
        imageUrl: 'https://public-img.example.com/meal.jpg',
      }),
    });
    expect(validCreateRes.status).toBe(201);
    const validCreated = (await validCreateRes.json()) as { id: string; imageUrl?: string };
    expect(validCreated.imageUrl).toBe('https://public-img.example.com/meal.jpg');

    dnsLookups.length = 0;
    const omitImageRes = await fetch(`${baseUrl}/api/recipes/${validCreated.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Public Image Recipe Renamed' }),
    });
    expect(omitImageRes.status).toBe(200);
    const afterOmit = (await omitImageRes.json()) as { imageUrl?: string };
    expect(afterOmit.imageUrl).toBe('https://public-img.example.com/meal.jpg');
    expect(dnsLookups).toEqual([]);

    const rebindUpdateRes = await fetch(`${baseUrl}/api/recipes/${validCreated.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageUrl: 'https://127.0.0.1.nip.io/updated.jpg' }),
    });
    expect(rebindUpdateRes.status).toBe(200);
    const afterRebindUpdate = (await rebindUpdateRes.json()) as { imageUrl?: string };
    expect(afterRebindUpdate.imageUrl).toBeUndefined();
    expect(db.getRecipe(validCreated.id)?.imageUrl).toBeUndefined();

    dnsLookups.length = 0;
    const localUpdateRes = await fetch(`${baseUrl}/api/recipes/${validCreated.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageUrl: '/api/recipe-images/tuscan-chicken-pasta.jpg' }),
    });
    expect(localUpdateRes.status).toBe(200);
    const afterLocalUpdate = (await localUpdateRes.json()) as { imageUrl?: string };
    expect(afterLocalUpdate.imageUrl).toBe('/api/recipe-images/tuscan-chicken-pasta.jpg');
    expect(dnsLookups).toEqual([]);
  });

  it('rejects DNS-rebinding and local imageUrl on POST /api/ingredients while accepting valid public hosts', async () => {
    const rebindIngRes = await fetch(`${baseUrl}/api/ingredients`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'rebind-ing-test',
        name: 'Rebind Test Spice',
        aisle: 'Spices & Oils',
        baseUnit: 'g',
        allergens: [],
        initialPrice: {
          storeId: 'tesco-ie',
          priceEur: 1.99,
          packSize: 100,
          packUnit: 'g',
          imageUrl: 'https://rebind-cgnat.example/spice.jpg',
        },
      }),
    });
    expect(rebindIngRes.status).toBe(201);
    const rebindIng = (await rebindIngRes.json()) as {
      storePrice: { imageUrl?: string } | null;
    };
    expect(rebindIng.storePrice?.imageUrl).toBeUndefined();

    dnsLookups.length = 0;
    const localStoreIngRes = await fetch(`${baseUrl}/api/ingredients`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'local-path-store-ing-test',
        name: 'Local Path Store Spice',
        aisle: 'Spices & Oils',
        baseUnit: 'g',
        allergens: [],
        initialPrice: {
          storeId: 'tesco-ie',
          priceEur: 1.99,
          packSize: 100,
          packUnit: 'g',
          imageUrl: '/api/recipe-images/tuscan-chicken-pasta.jpg',
        },
      }),
    });
    expect(localStoreIngRes.status).toBe(201);
    const localStoreIng = (await localStoreIngRes.json()) as {
      storePrice: { imageUrl?: string } | null;
    };
    expect(localStoreIng.storePrice?.imageUrl).toBeUndefined();
    expect(dnsLookups).toEqual([]);

    const publicIngRes = await fetch(`${baseUrl}/api/ingredients`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'public-img-ing-test',
        name: 'Public Image Spice',
        aisle: 'Spices & Oils',
        baseUnit: 'g',
        allergens: [],
        initialPrice: {
          storeId: 'tesco-ie',
          priceEur: 2.25,
          packSize: 100,
          packUnit: 'g',
          imageUrl: 'https://public-img.example.com/spice.jpg',
        },
      }),
    });
    expect(publicIngRes.status).toBe(201);
    const publicIng = (await publicIngRes.json()) as {
      storePrice: { imageUrl?: string } | null;
    };
    expect(publicIng.storePrice?.imageUrl).toBe('https://public-img.example.com/spice.jpg');
  });

  it('rejects DNS-rebinding imageUrl on POST /api/recipes/import and keeps valid public imageUrl', async () => {
    const upstream = http.createServer((req, res) => {
      if (req.url === '/rebind') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(`
          <html><head><script type="application/ld+json">
          {
            "@type": "Recipe",
            "name": "Imported Rebind Dish",
            "image": "https://127.0.0.1.nip.io/evil.jpg",
            "recipeYield": "2 servings",
            "recipeIngredient": ["200g spaghetti"],
            "recipeInstructions": ["Boil spaghetti."]
          }
          </script></head></html>
        `);
        return;
      }
      if (req.url === '/public') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(`
          <html><head><script type="application/ld+json">
          {
            "@type": "Recipe",
            "name": "Imported Public Dish",
            "image": "https://public-img.example.com/imported.jpg",
            "recipeYield": "2 servings",
            "recipeIngredient": ["200g spaghetti"],
            "recipeInstructions": ["Boil spaghetti."]
          }
          </script></head></html>
        `);
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => {
      upstream.listen(0, '127.0.0.1', () => resolve());
    });
    const upstreamPort = (upstream.address() as AddressInfo).port;

    const requestHttp: PinnedHttpRequest = (options, callback) =>
      http.request(
        {
          ...options,
          port: upstreamPort,
          lookup: (_host, opts, cb) => {
            if (opts?.all) {
              cb(null, [{ address: '127.0.0.1', family: 4 }]);
              return;
            }
            cb(null, '127.0.0.1', 4);
          },
        },
        callback
      );

    const importDb = new MiseDb(':memory:');
    const importApp = createApp(importDb, { lookupDns: mockLookupDns, requestHttp });
    let importServer!: Server;
    await new Promise<void>((resolve) => {
      importServer = importApp.listen(0, '127.0.0.1', () => resolve());
    });
    const importPort = (importServer.address() as AddressInfo).port;

    try {
      const rebindRes = await fetch(`http://127.0.0.1:${importPort}/api/recipes/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: `http://recipes.example:${upstreamPort}/rebind` }),
      });
      expect(rebindRes.status).toBe(201);
      const rebindPayload = (await rebindRes.json()) as {
        recipe: { id: string; imageUrl?: string };
      };
      expect(rebindPayload.recipe.imageUrl).toBeUndefined();
      expect(importDb.getRecipe(rebindPayload.recipe.id)?.imageUrl).toBeUndefined();

      const publicRes = await fetch(`http://127.0.0.1:${importPort}/api/recipes/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: `http://recipes.example:${upstreamPort}/public` }),
      });
      expect(publicRes.status).toBe(201);
      const publicPayload = (await publicRes.json()) as {
        recipe: { id: string; imageUrl?: string };
      };
      expect(publicPayload.recipe.imageUrl).toBe('https://public-img.example.com/imported.jpg');
      expect(importDb.getRecipe(publicPayload.recipe.id)?.imageUrl).toBe(
        'https://public-img.example.com/imported.jpg'
      );
    } finally {
      await new Promise<void>((resolve) => importServer.close(() => resolve()));
      importDb.close();
      upstream.closeAllConnections();
      await new Promise<void>((resolve) => upstream.close(() => resolve()));
    }
  });

  it('sanitizes DNS-rebinding store imageUrl on search, link-product, and refresh routes', async () => {
    const originalFetch = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.startsWith(baseUrl)) {
          return originalFetch(input, init);
        }
        if (url.includes('storefrontgateway.dunnesstoresgrocery.com') && url.includes('/search?')) {
          if (url.includes('brown%20onions')) {
            return new Response(
              JSON.stringify({
                items: [
                  {
                    sku: 'dn-rebind-onion',
                    name: 'Dunnes Brown Onions 1kg',
                    brand: 'Dunnes Stores',
                    priceNumeric: 1.49,
                    available: true,
                    unitOfSize: { abbreviation: 'kg', size: 1 },
                    image: { cell: 'https://rebind-rfc1918.example/onion-evil.jpg' },
                  },
                ],
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            );
          }
          return new Response(
            JSON.stringify({
              items: [
                {
                  sku: 'dn-rebind',
                  name: 'Dunnes Rebinding Chicken 500g',
                  brand: 'Dunnes Stores',
                  priceNumeric: 4.5,
                  available: true,
                  unitOfSize: { abbreviation: 'g', size: 500 },
                  image: { cell: 'https://127.0.0.1.nip.io/search-evil.jpg' },
                },
                {
                  sku: 'dn-public',
                  name: 'Dunnes Public Chicken 500g',
                  brand: 'Dunnes Stores',
                  priceNumeric: 4.99,
                  available: true,
                  unitOfSize: { abbreviation: 'g', size: 500 },
                  image: { cell: 'https://public-img.example.com/search-ok.jpg' },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.endsWith('/products/dn-rebind-onion')) {
          return new Response(
            JSON.stringify({
              sku: 'dn-rebind-onion',
              name: 'Dunnes Brown Onions 1kg',
              brand: 'Dunnes Stores',
              price: '€1.49',
              unitsOfSize: { abbreviation: 'kg', size: 1 },
              primaryImage: { cell: 'https://rebind-rfc1918.example/onion-detail-evil.jpg' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.endsWith('/products/dn-rebind')) {
          return new Response(
            JSON.stringify({
              sku: 'dn-rebind',
              name: 'Dunnes Rebinding Chicken 500g',
              brand: 'Dunnes Stores',
              price: '€4.50',
              unitsOfSize: { abbreviation: 'g', size: 500 },
              primaryImage: { cell: 'https://rebind-cgnat.example/detail-evil.jpg' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.endsWith('/products/dn-public')) {
          return new Response(
            JSON.stringify({
              sku: 'dn-public',
              name: 'Dunnes Public Chicken 500g',
              brand: 'Dunnes Stores',
              price: '€4.99',
              unitsOfSize: { abbreviation: 'g', size: 500 },
              primaryImage: { cell: 'https://public-img.example.com/detail-ok.jpg' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        throw new Error(`Unexpected fetch URL in test: ${url}`);
      })
    );

    try {
      const searchRes = await originalFetch(`${baseUrl}/api/stores/dunnes/search?q=chicken`);
      expect(searchRes.status).toBe(200);
      const searchData = (await searchRes.json()) as {
        products: Array<{ sku: string; imageUrl?: string }>;
      };
      const rebindCand = searchData.products.find((p) => p.sku === 'dn-rebind');
      const publicCand = searchData.products.find((p) => p.sku === 'dn-public');
      expect(rebindCand?.imageUrl).toBeUndefined();
      expect(publicCand?.imageUrl).toBe('https://public-img.example.com/search-ok.jpg');

      const linkRebindRes = await originalFetch(
        `${baseUrl}/api/stores/dunnes/prices/chicken-breast/link-product`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sku: 'dn-rebind' }),
        }
      );
      expect(linkRebindRes.status).toBe(200);
      const linkedRebind = (await linkRebindRes.json()) as { imageUrl?: string };
      expect(linkedRebind.imageUrl).toBeUndefined();
      expect(
        db.getStorePrices('dunnes').find((p) => p.ingredientId === 'chicken-breast')?.imageUrl
      ).toBeUndefined();

      const linkPublicRes = await originalFetch(
        `${baseUrl}/api/stores/dunnes/prices/chicken-breast/link-product`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sku: 'dn-public' }),
        }
      );
      expect(linkPublicRes.status).toBe(200);
      const linkedPublic = (await linkPublicRes.json()) as { imageUrl?: string };
      expect(linkedPublic.imageUrl).toBe('https://public-img.example.com/detail-ok.jpg');
      expect(
        db.getStorePrices('dunnes').find((p) => p.ingredientId === 'chicken-breast')?.imageUrl
      ).toBe('https://public-img.example.com/detail-ok.jpg');

      const refreshRes = await originalFetch(`${baseUrl}/api/stores/dunnes/refresh`, {
        method: 'POST',
      });
      expect(refreshRes.status).toBe(200);
      const refreshData = (await refreshRes.json()) as { status: string; updatedLive: number };
      expect(refreshData.status).toBe('live_updated');
      expect(refreshData.updatedLive).toBeGreaterThan(0);
      const dunnesPrices = db.getStorePrices('dunnes');
      const refreshedOnion = dunnesPrices.find((p) => p.ingredientId === 'onion');
      expect(refreshedOnion?.sku).toBe('dn-rebind-onion');
      expect(refreshedOnion?.priceEur).toBe(1.49);
      expect(refreshedOnion?.imageUrl).toBeUndefined();
      expect(
        dunnesPrices.some(
          (p) =>
            p.imageUrl?.includes('127.0.0.1.nip.io') ||
            p.imageUrl?.includes('rebind-cgnat.example') ||
            p.imageUrl?.includes('rebind-rfc1918.example')
        )
      ).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('surfaces legacy €0 SQLite store price rows in missingPriceIngredientIds without mutating them on read', async () => {
    const createIngRes = await fetch(`${baseUrl}/api/ingredients`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'legacy-zero-price-ing',
        name: 'Legacy Zero Herb',
        aisle: 'Spices & Oils',
        baseUnit: 'g',
        allergens: [],
      }),
    });
    expect(createIngRes.status).toBe(201);

    db.upsertStorePrice({
      storeId: 'tesco-ie',
      ingredientId: 'legacy-zero-price-ing',
      packSize: 50,
      packUnit: 'g',
      priceEur: 0,
      productName: 'Legacy Zero Herb 50g',
      source: 'local',
      updatedAt: '2026-12-01T00:00:00.000Z',
    });

    const recipeRes = await fetch(`${baseUrl}/api/recipes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Legacy Zero Herb Soup',
        servings: 2,
        ingredients: [
          {
            id: 'ing-legacy-zero',
            ingredientId: 'legacy-zero-price-ing',
            name: 'Legacy Zero Herb',
            quantity: 10,
            unit: 'g',
            orderIndex: 0,
          },
          {
            id: 'ing-priced-onion',
            ingredientId: 'onion',
            name: 'Onion',
            quantity: 1,
            unit: 'pcs',
            orderIndex: 1,
          },
        ],
        steps: [
          {
            id: 'step-legacy-zero',
            stageIndex: 0,
            stageLabel: 'Simmer',
            instruction: 'Simmer onion with herb.',
            ingredientIds: ['ing-legacy-zero', 'ing-priced-onion'],
          },
        ],
      }),
    });
    expect(recipeRes.status).toBe(201);
    const createdRecipe = (await recipeRes.json()) as { id: string };

    const settingsRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ selectedStoreId: 'tesco-ie' }),
    });
    expect(settingsRes.status).toBe(200);

    const recipesRes = await fetch(`${baseUrl}/api/recipes`);
    expect(recipesRes.status).toBe(200);
    const recipesData = (await recipesRes.json()) as {
      metricsByRecipeId: Record<
        string,
        { totalCostEur: number; missingPriceIngredientIds: string[] }
      >;
    };
    const metrics = recipesData.metricsByRecipeId[createdRecipe.id];
    expect(metrics).toBeDefined();
    expect(metrics?.missingPriceIngredientIds).toEqual(['legacy-zero-price-ing']);
    expect(metrics?.totalCostEur).toBeGreaterThan(0);

    const bootRes = await fetch(`${baseUrl}/api/bootstrap`);
    expect(bootRes.status).toBe(200);
    const bootData = (await bootRes.json()) as {
      currentWeek: string;
      plan?: { days: Array<{ dayIndex: number; recipeId: string; servings: number; locked: boolean }> };
    };

    const updatedDays = (
      bootData.plan?.days ??
      Array.from({ length: 7 }, (_, dayIndex) => ({
        dayIndex,
        recipeId: createdRecipe.id,
        servings: 2,
        locked: false,
      }))
    ).map((day) =>
      day.dayIndex === 0 ? { ...day, recipeId: createdRecipe.id, servings: 2 } : day
    );

    const planRes = await fetch(`${baseUrl}/api/plans/${bootData.currentWeek}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ days: updatedDays }),
    });
    expect(planRes.status).toBe(200);
    const planData = (await planRes.json()) as {
      shoppingList: {
        missingPriceIngredientIds: string[];
        items: Array<{ ingredientId: string; priceMissing: boolean; packPriceEur: number }>;
      };
    };
    expect(planData.shoppingList.missingPriceIngredientIds).toEqual(['legacy-zero-price-ing']);
    const legacyShopItem = planData.shoppingList.items.find(
      (i) => i.ingredientId === 'legacy-zero-price-ing'
    );
    const onionShopItem = planData.shoppingList.items.find((i) => i.ingredientId === 'onion');
    expect(legacyShopItem?.priceMissing).toBe(true);
    expect(legacyShopItem?.packPriceEur).toBe(0);
    expect(onionShopItem?.priceMissing).toBe(false);

    const getShopRes = await fetch(`${baseUrl}/api/shopping-list/${bootData.currentWeek}`);
    expect(getShopRes.status).toBe(200);
    const getShopData = (await getShopRes.json()) as {
      missingPriceIngredientIds: string[];
      items: Array<{ ingredientId: string; priceMissing: boolean }>;
    };
    expect(getShopData.missingPriceIngredientIds).toEqual(['legacy-zero-price-ing']);
    expect(
      getShopData.items.find((i) => i.ingredientId === 'legacy-zero-price-ing')?.priceMissing
    ).toBe(true);

    const storedRow = db
      .getStorePrices('tesco-ie')
      .find((p) => p.ingredientId === 'legacy-zero-price-ing');
    expect(storedRow).toBeDefined();
    expect(storedRow?.priceEur).toBe(0);
    expect(storedRow?.packSize).toBe(50);
    expect(storedRow?.productName).toBe('Legacy Zero Herb 50g');
  });

  it('accepts minimum valid positive initialPrice.priceEur (€0.01) on POST /api/ingredients', async () => {
    const minPriceRes = await fetch(`${baseUrl}/api/ingredients`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'min-cent-ingredient',
        name: 'Pinch of Salt Pack',
        aisle: 'Spices & Oils',
        baseUnit: 'g',
        allergens: [],
        initialPrice: {
          storeId: 'tesco-ie',
          priceEur: 0.01,
          packSize: 100,
          packUnit: 'g',
        },
      }),
    });
    expect(minPriceRes.status).toBe(201);
    const created = (await minPriceRes.json()) as {
      storePrice: { priceEur: number; packUnit: string } | null;
    };
    expect(created.storePrice?.priceEur).toBe(0.01);
    expect(created.storePrice?.packUnit).toBe('g');
  });

  it('deduplicates repeated CDN hostnames and bounds DNS timeout per request on store search without caching across requests', async () => {
    const isolatedDb = new MiseDb(':memory:');
    let rebindSharedCdn = false;
    const lookupCalls: string[] = [];

    const countingLookup: PublicDnsLookup = async (hostname) => {
      lookupCalls.push(hostname);
      if (hostname === 'cdn-shared.example.com') {
        return rebindSharedCdn
          ? [{ address: '127.0.0.1', family: 4 }]
          : [{ address: '198.51.100.40', family: 4 }];
      }
      if (hostname === 'cdn-private.example.com') {
        return [{ address: '100.64.0.5', family: 4 }];
      }
      if (hostname === 'cdn-hung.example.com') {
        return new Promise(() => undefined);
      }
      throw new Error(`Unexpected hostname in search dedupe test: ${hostname}`);
    };

    const isolatedApp = createApp(isolatedDb, {
      lookupDns: createBoundedDnsLookup(countingLookup, 40),
    });

    let isolatedServer!: Server;
    let isolatedBaseUrl = '';
    await new Promise<void>((resolve) => {
      isolatedServer = isolatedApp.listen(0, '127.0.0.1', () => {
        const addr = isolatedServer.address() as AddressInfo;
        isolatedBaseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const originalFetch = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.startsWith(isolatedBaseUrl)) {
          return originalFetch(input, init);
        }
        if (url.includes('/search?')) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  sku: 'dn-shared-1',
                  name: 'Dunnes Chicken Fillets 500g',
                  brand: 'Dunnes Stores',
                  priceNumeric: 4.5,
                  available: true,
                  unitOfSize: { abbreviation: 'g', size: 500 },
                  image: { cell: 'https://cdn-shared.example.com/1.jpg' },
                },
                {
                  sku: 'dn-shared-2',
                  name: 'Dunnes Chicken Breast 500g',
                  brand: 'Dunnes Stores',
                  priceNumeric: 4.75,
                  available: true,
                  unitOfSize: { abbreviation: 'g', size: 500 },
                  image: { cell: 'https://CDN-SHARED.EXAMPLE.COM./2.jpg' },
                },
                {
                  sku: 'dn-shared-3',
                  name: 'Dunnes Chicken Thighs 500g',
                  brand: 'Dunnes Stores',
                  priceNumeric: 3.99,
                  available: true,
                  unitOfSize: { abbreviation: 'g', size: 500 },
                  image: { cell: 'https://cdn-shared.example.com/3.jpg' },
                },
                {
                  sku: 'dn-private-1',
                  name: 'Dunnes Private Img Chicken 500g',
                  brand: 'Dunnes Stores',
                  priceNumeric: 4.1,
                  available: true,
                  unitOfSize: { abbreviation: 'g', size: 500 },
                  image: { cell: 'https://cdn-private.example.com/p1.jpg' },
                },
                {
                  sku: 'dn-private-2',
                  name: 'Dunnes Private Img Chicken Two 500g',
                  brand: 'Dunnes Stores',
                  priceNumeric: 4.2,
                  available: true,
                  unitOfSize: { abbreviation: 'g', size: 500 },
                  image: { cell: 'https://cdn-private.example.com/p2.jpg' },
                },
                {
                  sku: 'dn-hung-1',
                  name: 'Dunnes Slow DNS Chicken 500g',
                  brand: 'Dunnes Stores',
                  priceNumeric: 4.3,
                  available: true,
                  unitOfSize: { abbreviation: 'g', size: 500 },
                  image: { cell: 'https://cdn-hung.example.com/slow1.jpg' },
                },
                {
                  sku: 'dn-hung-2',
                  name: 'Dunnes Slow DNS Chicken Two 500g',
                  brand: 'Dunnes Stores',
                  priceNumeric: 4.4,
                  available: true,
                  unitOfSize: { abbreviation: 'g', size: 500 },
                  image: { cell: 'https://cdn-hung.example.com/slow2.jpg' },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        throw new Error(`Unexpected fetch URL in search dedupe test: ${url}`);
      })
    );

    try {
      const search1Res = await originalFetch(`${isolatedBaseUrl}/api/stores/dunnes/search?q=chicken`);
      expect(search1Res.status).toBe(200);
      const search1 = (await search1Res.json()) as {
        products: Array<{ sku: string; imageUrl?: string }>;
      };
      expect(search1.products.find((p) => p.sku === 'dn-shared-1')?.imageUrl).toBe(
        'https://cdn-shared.example.com/1.jpg'
      );
      expect(search1.products.find((p) => p.sku === 'dn-shared-2')?.imageUrl).toBe(
        'https://cdn-shared.example.com./2.jpg'
      );
      expect(search1.products.find((p) => p.sku === 'dn-shared-3')?.imageUrl).toBe(
        'https://cdn-shared.example.com/3.jpg'
      );
      expect(search1.products.find((p) => p.sku === 'dn-private-1')?.imageUrl).toBeUndefined();
      expect(search1.products.find((p) => p.sku === 'dn-private-2')?.imageUrl).toBeUndefined();
      expect(search1.products.find((p) => p.sku === 'dn-hung-1')?.imageUrl).toBeUndefined();
      expect(search1.products.find((p) => p.sku === 'dn-hung-2')?.imageUrl).toBeUndefined();
      expect(lookupCalls.filter((h) => h === 'cdn-shared.example.com')).toHaveLength(1);
      expect(lookupCalls.filter((h) => h === 'cdn-private.example.com')).toHaveLength(1);
      expect(lookupCalls.filter((h) => h === 'cdn-hung.example.com')).toHaveLength(1);

      lookupCalls.length = 0;
      rebindSharedCdn = true;

      const search2Res = await originalFetch(`${isolatedBaseUrl}/api/stores/dunnes/search?q=chicken`);
      expect(search2Res.status).toBe(200);
      const search2 = (await search2Res.json()) as {
        products: Array<{ sku: string; imageUrl?: string }>;
      };
      expect(search2.products.every((p) => p.imageUrl === undefined)).toBe(true);
      expect(lookupCalls.filter((h) => h === 'cdn-shared.example.com')).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
      await new Promise<void>((resolve) => isolatedServer.close(() => resolve()));
      isolatedDb.close();
    }
  });

  it(
    'deduplicates repeated CDN hostnames per request on store refresh without caching across requests',
    async () => {
      const isolatedDb = new MiseDb(':memory:');
      let nowMs = 1_700_000_000_000;
      let rebindSharedCdn = false;
      const lookupCalls: string[] = [];

      const countingLookup: PublicDnsLookup = async (hostname) => {
        lookupCalls.push(hostname);
        if (hostname === 'cdn-shared.example.com') {
          return rebindSharedCdn
            ? [{ address: '127.0.0.1', family: 4 }]
            : [{ address: '198.51.100.40', family: 4 }];
        }
        throw new Error(`Unexpected hostname in refresh dedupe test: ${hostname}`);
      };

      const isolatedApp = createApp(isolatedDb, {
        lookupDns: createBoundedDnsLookup(countingLookup, 40),
        politeDelayMs: 0,
        rateLimits: {
          now: () => nowMs,
          refreshCooldownMs: 1_000,
        },
      });

      let isolatedServer!: Server;
      let isolatedBaseUrl = '';
      await new Promise<void>((resolve) => {
        isolatedServer = isolatedApp.listen(0, '127.0.0.1', () => {
          const addr = isolatedServer.address() as AddressInfo;
          isolatedBaseUrl = `http://127.0.0.1:${addr.port}`;
          resolve();
        });
      });

      const originalFetch = globalThis.fetch;
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const url =
            typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
          if (url.startsWith(isolatedBaseUrl)) {
            return originalFetch(input, init);
          }
          if (url.includes('/search?')) {
            return new Response(
              JSON.stringify({
                items: [
                  {
                    sku: 'dn-shared-1',
                    name: 'Dunnes Refreshed Product 500g',
                    brand: 'Dunnes Stores',
                    priceNumeric: 4.5,
                    available: true,
                    unitOfSize: { abbreviation: 'g', size: 500 },
                    image: { cell: 'https://cdn-shared.example.com/search.jpg' },
                  },
                ],
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            );
          }
          if (url.includes('/products/')) {
            return new Response(
              JSON.stringify({
                sku: 'dn-shared-1',
                name: 'Dunnes Refreshed Product 500g',
                brand: 'Dunnes Stores',
                price: '€4.50',
                unitsOfSize: { abbreviation: 'g', size: 500 },
                primaryImage: { cell: 'https://cdn-shared.example.com/detail.jpg' },
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            );
          }
          throw new Error(`Unexpected fetch URL in refresh dedupe test: ${url}`);
        })
      );

      try {
        const refresh1Res = await originalFetch(`${isolatedBaseUrl}/api/stores/dunnes/refresh`, {
          method: 'POST',
        });
        expect(refresh1Res.status).toBe(200);
        const refresh1 = (await refresh1Res.json()) as { status: string; updatedLive: number };
        expect(refresh1.status).toBe('live_updated');
        expect(refresh1.updatedLive).toBeGreaterThan(1);
        expect(lookupCalls.filter((h) => h === 'cdn-shared.example.com')).toHaveLength(1);
        const refreshedPrices1 = isolatedDb
          .getStorePrices('dunnes')
          .filter((p) => p.source === 'live');
        expect(refreshedPrices1.length).toBeGreaterThan(1);
        expect(
          refreshedPrices1.every((p) => p.imageUrl === 'https://cdn-shared.example.com/detail.jpg')
        ).toBe(true);

        lookupCalls.length = 0;
        nowMs += 5_000;
        rebindSharedCdn = true;

        const refresh2Res = await originalFetch(`${isolatedBaseUrl}/api/stores/dunnes/refresh`, {
          method: 'POST',
        });
        expect(refresh2Res.status).toBe(200);
        const refresh2 = (await refresh2Res.json()) as { status: string; updatedLive: number };
        expect(refresh2.status).toBe('live_updated');
        expect(refresh2.updatedLive).toBeGreaterThan(1);
        expect(lookupCalls.filter((h) => h === 'cdn-shared.example.com')).toHaveLength(1);
        const refreshedPrices2 = isolatedDb
          .getStorePrices('dunnes')
          .filter((p) => p.source === 'live');
        expect(refreshedPrices2.every((p) => p.imageUrl === undefined)).toBe(true);
      } finally {
        vi.unstubAllGlobals();
        await new Promise<void>((resolve) => isolatedServer.close(() => resolve()));
        isolatedDb.close();
      }
    },
    15_000
  );

  it('strips unsafe productUrl values on link-product while preserving valid public HTTPS URLs', async () => {
    const productUrlBySku: Record<string, string> = {
      'sku-js': 'javascript:alert(1)',
      'sku-file': 'file:///etc/passwd',
      'sku-data': 'data:text/html,<svg onload=alert(1)>',
      'sku-loopback': 'http://127.0.0.1:3847/admin',
      'sku-localhost': 'http://localhost:3847/internal',
      'sku-lan': 'http://10.20.30.40/product',
      'sku-tailnet': 'https://box.example.ts.net/product',
      'sku-local-asset': '/api/recipe-images/tuscan-chicken-pasta.jpg',
      'sku-creds': 'https://user:secret@www.dunnesstoresgrocery.com/sm/delivery/rsid/258/product/-id-dn-123',
      'sku-valid': 'https://www.dunnesstoresgrocery.com/sm/delivery/rsid/258/product/-id-dn-123',
    };

    const isolatedDb = new MiseDb(':memory:');
    const isolatedApp = createApp(isolatedDb, {
      offlineMode: false,
      fetchStoreProductDetail: async (storeId, sku) => {
        const productUrl = productUrlBySku[sku];
        if (productUrl === undefined) return null;
        return {
          storeId,
          sku,
          name: `Test Product ${sku}`,
          brand: 'Dunnes Stores',
          priceEur: 3.5,
          packSize: 500,
          packUnit: 'g',
          rawSizeLabel: '500g',
          productUrl,
        };
      },
    });
    let isolatedBaseUrl = '';
    const isolatedServer = await new Promise<ReturnType<typeof isolatedApp.listen>>((resolve) => {
      const s = isolatedApp.listen(0, '127.0.0.1', () => {
        const addr = s.address() as AddressInfo;
        isolatedBaseUrl = `http://127.0.0.1:${addr.port}`;
        resolve(s);
      });
    });

    try {
      const unsafeSkus = [
        'sku-js',
        'sku-file',
        'sku-data',
        'sku-loopback',
        'sku-localhost',
        'sku-lan',
        'sku-tailnet',
        'sku-local-asset',
      ];
      for (const sku of unsafeSkus) {
        const res = await fetch(
          `${isolatedBaseUrl}/api/stores/dunnes/prices/chicken-breast/link-product`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sku }),
          }
        );
        expect(res.status, `sku ${sku}`).toBe(200);
        const body = (await res.json()) as { productUrl?: string; sku?: string };
        expect(body.sku).toBe(sku);
        expect(body.productUrl, `response productUrl for ${sku}`).toBeUndefined();
        const stored = isolatedDb
          .getStorePrices('dunnes')
          .find((p) => p.ingredientId === 'chicken-breast');
        expect(stored?.productUrl, `stored productUrl for ${sku}`).toBeUndefined();
      }

      const validRes = await fetch(
        `${isolatedBaseUrl}/api/stores/dunnes/prices/chicken-breast/link-product`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sku: 'sku-valid' }),
        }
      );
      expect(validRes.status).toBe(200);
      const validBody = (await validRes.json()) as { productUrl?: string };
      expect(validBody.productUrl).toBe(
        'https://www.dunnesstoresgrocery.com/sm/delivery/rsid/258/product/-id-dn-123'
      );
      expect(
        isolatedDb.getStorePrices('dunnes').find((p) => p.ingredientId === 'chicken-breast')
          ?.productUrl
      ).toBe('https://www.dunnesstoresgrocery.com/sm/delivery/rsid/258/product/-id-dn-123');

      const credsRes = await fetch(
        `${isolatedBaseUrl}/api/stores/dunnes/prices/chicken-breast/link-product`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sku: 'sku-creds' }),
        }
      );
      expect(credsRes.status).toBe(200);
      const credsBody = (await credsRes.json()) as { productUrl?: string };
      expect(credsBody.productUrl).toBe(
        'https://www.dunnesstoresgrocery.com/sm/delivery/rsid/258/product/-id-dn-123'
      );
    } finally {
      await new Promise<void>((resolve) => isolatedServer.close(() => resolve()));
      isolatedDb.close();
    }
  });

  it('persists nutritionEstimated on auto-created imported ingredients, surfaces it in recipe metrics, clears on live nutrition link, and backfills legacy DBs', async () => {
    const isolatedDb = new MiseDb(':memory:');
    const isolatedApp = createApp(isolatedDb, {
      offlineMode: false,
      fetchStoreProductDetail: async (storeId, sku) => ({
        storeId,
        sku,
        name: 'Tesco Fermented Chilli Crisp 200g',
        brand: 'Tesco',
        priceEur: 3.75,
        packSize: 200,
        packUnit: 'g',
        rawSizeLabel: '200g',
        productUrl: 'https://www.tesco.ie/groceries/en-IE/products/123456',
        nutritionPer100: { kcal: 520, proteinG: 6.2, carbsG: 14.0, fatG: 48.0, fiberG: 4.5 },
      }),
    });

    let isolatedBaseUrl = '';
    const isolatedServer = await new Promise<ReturnType<typeof isolatedApp.listen>>((resolve) => {
      const s = isolatedApp.listen(0, '127.0.0.1', () => {
        const addr = s.address() as AddressInfo;
        isolatedBaseUrl = `http://127.0.0.1:${addr.port}`;
        resolve(s);
      });
    });

    try {
      const createRes = await fetch(`${isolatedBaseUrl}/api/recipes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Chilli Crisp Noodles',
          servings: 2,
          prepMin: 5,
          cookMin: 10,
          autoCreateCustomIngredients: true,
          ingredients: [
            {
              id: 'ing-1',
              ingredientId: 'spaghetti',
              name: 'Spaghetti',
              quantity: 200,
              unit: 'g',
              orderIndex: 0,
            },
            {
              id: 'ing-2',
              ingredientId: 'custom-chilli-crisp-a1b2',
              name: 'Fermented chilli crisp',
              quantity: 30,
              unit: 'g',
              orderIndex: 1,
            },
          ],
          steps: [
            {
              id: 's-1',
              stageIndex: 0,
              stageLabel: 'Cook',
              instruction: 'Boil noodles and toss with chilli crisp.',
              ingredientIds: ['ing-1', 'ing-2'],
            },
          ],
        }),
      });
      expect(createRes.status).toBe(201);
      const created = (await createRes.json()) as { id: string };

      const storedIng = isolatedDb.getIngredient('custom-chilli-crisp-a1b2');
      expect(storedIng?.nutritionEstimated).toBe(true);
      expect(storedIng?.nutritionPer100).toEqual(FALLBACK_PLACEHOLDER_NUTRITION);

      const recipesRes = await fetch(`${isolatedBaseUrl}/api/recipes`);
      expect(recipesRes.status).toBe(200);
      const recipesPayload = (await recipesRes.json()) as {
        metricsByRecipeId: Record<string, { estimatedNutritionIngredientIds: string[] }>;
      };
      expect(recipesPayload.metricsByRecipeId[created.id]?.estimatedNutritionIngredientIds).toEqual([
        'custom-chilli-crisp-a1b2',
      ]);

      const linkRes = await fetch(
        `${isolatedBaseUrl}/api/stores/tesco-ie/prices/custom-chilli-crisp-a1b2/link-product`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sku: '123456' }),
        }
      );
      expect(linkRes.status).toBe(200);

      const updatedIng = isolatedDb.getIngredient('custom-chilli-crisp-a1b2');
      expect(updatedIng?.nutritionEstimated).toBeUndefined();
      expect(updatedIng?.nutritionPer100.kcal).toBe(520);

      const recipesAfterRes = await fetch(`${isolatedBaseUrl}/api/recipes`);
      const recipesAfter = (await recipesAfterRes.json()) as {
        metricsByRecipeId: Record<string, { estimatedNutritionIngredientIds: string[] }>;
      };
      expect(
        recipesAfter.metricsByRecipeId[created.id]?.estimatedNutritionIngredientIds
      ).toEqual([]);
    } finally {
      await new Promise<void>((resolve) => isolatedServer.close(() => resolve()));
      isolatedDb.close();
    }

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-legacy-est-'));
    const dbPath = path.join(tmpDir, 'legacy.db');
    try {
      const legacy = new DatabaseSync(dbPath);
      legacy.exec(`
        CREATE TABLE ingredients (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          aisle TEXT NOT NULL,
          base_unit TEXT NOT NULL,
          grams_per_piece REAL NOT NULL,
          nutrition_json TEXT NOT NULL,
          allergens_json TEXT NOT NULL
        );
      `);
      legacy
        .prepare(
          'INSERT INTO ingredients (id, name, aisle, base_unit, grams_per_piece, nutrition_json, allergens_json) VALUES (?, ?, ?, ?, ?, ?, ?)'
        )
        .run(
          'custom-legacy-paste-9f9f',
          'Legacy paste',
          'Other',
          'g',
          100,
          JSON.stringify(FALLBACK_PLACEHOLDER_NUTRITION),
          '[]'
        );
      legacy
        .prepare(
          'INSERT INTO ingredients (id, name, aisle, base_unit, grams_per_piece, nutrition_json, allergens_json) VALUES (?, ?, ?, ?, ?, ?, ?)'
        )
        .run(
          'custom-verified-paste-1111',
          'Verified paste',
          'Other',
          'g',
          100,
          JSON.stringify({ kcal: 240, proteinG: 5, carbsG: 15, fatG: 18, fiberG: 2 }),
          '[]'
        );
      legacy.exec('PRAGMA user_version = 5');
      legacy.close();

      const upgraded = new MiseDb(dbPath);
      try {
        expect(upgraded.getIngredient('custom-legacy-paste-9f9f')?.nutritionEstimated).toBe(true);
        expect(upgraded.getIngredient('custom-verified-paste-1111')?.nutritionEstimated).toBeUndefined();
      } finally {
        upgraded.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('isolates per-user store-price nutrition overrides when clearing estimated nutrition in multi-user mode', async () => {
    const isolatedDb = new MiseDb(':memory:');
    const isolatedApp = createApp(isolatedDb, {
      authRequired: true,
      offlineMode: false,
      fetchStoreProductDetail: async (storeId, sku) => ({
        storeId,
        sku,
        name: 'Member Verified Yuzu Sauce 200ml',
        brand: 'Tesco',
        priceEur: 3.25,
        packSize: 200,
        packUnit: 'ml',
        rawSizeLabel: '200ml',
        productUrl: 'https://www.tesco.ie/groceries/en-IE/products/654321',
        nutritionPer100: { kcal: 140, proteinG: 2.0, carbsG: 28.0, fatG: 1.0, fiberG: 0.5 },
      }),
    });

    let isolatedBaseUrl = '';
    const isolatedServer = await new Promise<ReturnType<typeof isolatedApp.listen>>((resolve) => {
      const s = isolatedApp.listen(0, '127.0.0.1', () => {
        const addr = s.address() as AddressInfo;
        isolatedBaseUrl = `http://127.0.0.1:${addr.port}`;
        resolve(s);
      });
    });

    const extractCookie = (res: Response): string => {
      const raw = res.headers.get('set-cookie') ?? '';
      return raw.split(';')[0] ?? '';
    };

    try {
      const regAdmin = await fetch(`${isolatedBaseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'admin@example.ie',
          password: 'password-admin-123',
          displayName: 'Admin',
        }),
      });
      expect(regAdmin.status).toBe(201);

      const regMemberA = await fetch(`${isolatedBaseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'member-a@example.ie',
          password: 'password-member-a-123',
          displayName: 'Member A',
        }),
      });
      expect(regMemberA.status).toBe(201);
      const cookieA = extractCookie(regMemberA);

      const regMemberB = await fetch(`${isolatedBaseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'member-b@example.ie',
          password: 'password-member-b-123',
          displayName: 'Member B',
        }),
      });
      expect(regMemberB.status).toBe(201);
      const cookieB = extractCookie(regMemberB);

      const createRecipeRes = await fetch(`${isolatedBaseUrl}/api/recipes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieA },
        body: JSON.stringify({
          title: 'Member Yuzu Stir-Fry',
          servings: 2,
          prepMin: 5,
          cookMin: 10,
          autoCreateCustomIngredients: true,
          ingredients: [
            {
              id: 'ing-1',
              ingredientId: 'custom-yuzu-sauce-44cc',
              name: 'Yuzu glaze sauce',
              quantity: 40,
              unit: 'ml',
              orderIndex: 0,
            },
          ],
          steps: [
            {
              id: 's-1',
              stageIndex: 0,
              stageLabel: 'Toss',
              instruction: 'Glaze with yuzu sauce.',
              ingredientIds: ['ing-1'],
            },
          ],
        }),
      });
      expect(createRecipeRes.status).toBe(201);
      const created = (await createRecipeRes.json()) as { id: string };

      const linkMemberARes = await fetch(
        `${isolatedBaseUrl}/api/stores/tesco-ie/prices/custom-yuzu-sauce-44cc/link-product`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookieA },
          body: JSON.stringify({ sku: '654321' }),
        }
      );
      expect(linkMemberARes.status).toBe(200);

      expect(isolatedDb.getIngredient('custom-yuzu-sauce-44cc')?.nutritionEstimated).toBe(true);

      const memberARecipes = (await (
        await fetch(`${isolatedBaseUrl}/api/recipes`, { headers: { Cookie: cookieA } })
      ).json()) as {
        metricsByRecipeId: Record<string, { estimatedNutritionIngredientIds: string[] }>;
      };
      expect(memberARecipes.metricsByRecipeId[created.id]?.estimatedNutritionIngredientIds).toEqual(
        []
      );

      const memberBRecipes = (await (
        await fetch(`${isolatedBaseUrl}/api/recipes`, { headers: { Cookie: cookieB } })
      ).json()) as {
        metricsByRecipeId: Record<string, { estimatedNutritionIngredientIds: string[] }>;
      };
      expect(memberBRecipes.metricsByRecipeId[created.id]?.estimatedNutritionIngredientIds).toEqual([
        'custom-yuzu-sauce-44cc',
      ]);
    } finally {
      await new Promise<void>((resolve) => isolatedServer.close(() => resolve()));
      isolatedDb.close();
    }
  });
});
