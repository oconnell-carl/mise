import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Server } from 'node:http';
import { MiseDb } from '../src/server/db.js';
import { createApp } from '../src/server/app.js';

let db: MiseDb;
let server: Server;
let baseUrl: string;

beforeAll(async () => {
  db = new MiseDb(':memory:');
  const app = createApp(db);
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

    // Shopping list returns aisle-grouped items and allows checking off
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
    const updated = (await res.json()) as { priceEur: number; source: string };
    expect(updated.priceEur).toBe(4.49);
    expect(updated.source).toBe('local');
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

    // Clearing nutritionTargets with null persists cleanly
    const clearRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nutritionTargets: null }),
    });
    expect(clearRes.status).toBe(200);
    const cleared = (await clearRes.json()) as { nutritionTargets?: unknown };
    expect(cleared.nutritionTargets).toBeUndefined();
  });
});
