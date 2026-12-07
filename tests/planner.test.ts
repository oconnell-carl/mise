import { describe, it, expect } from 'vitest';
import {
  filterEligibleRecipes,
  findSwapCandidates,
  generateWeeklyPlan,
  scoreRecipeForSettings,
} from '../src/shared/planner.js';
import { priceKey } from '../src/shared/calculations.js';
import { ALL_APPLIANCES, type HouseholdSettings } from '../src/shared/types.js';
import { buildSeedRecipes, buildSeedStorePrices, SEED_INGREDIENTS } from '../src/server/seedData.js';

const now = '2026-12-06T00:00:00.000Z';
const catalogMap = new Map(SEED_INGREDIENTS.map((i) => [i.id, i]));
const priceMap = new Map(
  buildSeedStorePrices(now).map((p) => [priceKey(p.storeId, p.ingredientId), p])
);
const recipes = buildSeedRecipes(now);

const baseSettings: HouseholdSettings = {
  servings: 4,
  weeklyBudgetEur: 55,
  selectedStoreId: 'tesco-ie',
  dietaryPreferences: [],
  blockedAllergens: [],
  availableAppliances: [...ALL_APPLIANCES],
  onboardingCompleted: true,
};

describe('generateWeeklyPlan', () => {
  it('generates a 7-day plan strictly within the weekly EUR budget cap', () => {
    const res = generateWeeklyPlan(recipes, baseSettings, catalogMap, priceMap, [], 123);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.days).toHaveLength(7);
    expect(res.totalCostEur).toBeLessThanOrEqual(baseSettings.weeklyBudgetEur);
  });

  it('refuses rather than silently exceeding an impossible budget cap', () => {
    const res = generateWeeklyPlan(
      recipes,
      { ...baseSettings, weeklyBudgetEur: 10 },
      catalogMap,
      priceMap,
      [],
      123
    );
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.minimumPossibleCostEur).toBeGreaterThan(10);
  });

  it('strictly excludes recipes containing blocked allergens', () => {
    const settings: HouseholdSettings = {
      ...baseSettings,
      weeklyBudgetEur: 120,
      blockedAllergens: ['dairy', 'fish', 'peanuts'],
    };
    const res = generateWeeklyPlan(recipes, settings, catalogMap, priceMap, [], 99);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const byId = new Map(recipes.map((r) => [r.id, r]));
    for (const day of res.days) {
      const r = byId.get(day.recipeId)!;
      for (const ing of r.ingredients) {
        const cat = catalogMap.get(ing.ingredientId);
        expect(cat?.allergens.some((a) => settings.blockedAllergens.includes(a))).toBe(false);
      }
    }
  });

  it('respects available kitchen appliances', () => {
    const settings: HouseholdSettings = {
      ...baseSettings,
      weeklyBudgetEur: 120,
      availableAppliances: ['hob'],
    };
    const res = generateWeeklyPlan(recipes, settings, catalogMap, priceMap, [], 7);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const byId = new Map(recipes.map((r) => [r.id, r]));
    for (const day of res.days) {
      const r = byId.get(day.recipeId)!;
      expect(r.appliances.every((a) => a === 'hob')).toBe(true);
    }
  });

  it('returns only budget-safe swap candidates', () => {
    const plan = generateWeeklyPlan(recipes, baseSettings, catalogMap, priceMap, [], 55);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;

    const candidates = findSwapCandidates(plan.days, 0, recipes, baseSettings, catalogMap, priceMap);
    expect(candidates.length).toBeGreaterThan(0);
    expect(candidates.every((c) => c.recipe.id !== plan.days[0]!.recipeId)).toBe(true);
  });

  it('scores recipes higher when they match food priorities and nutrition targets', () => {
    const highProteinSettings: HouseholdSettings = {
      ...baseSettings,
      weeklyBudgetEur: 120,
      foodPriorities: ['high-protein', 'macro-targets'],
      nutritionTargets: { perMealKcal: 600, proteinG: 45, carbsG: 50, fatG: 18 },
    };

    const eligible = filterEligibleRecipes(recipes, highProteinSettings, catalogMap, priceMap);
    const scored = eligible
      .map((e) => ({ e, score: scoreRecipeForSettings(e, highProteinSettings) }))
      .sort((a, b) => b.score - a.score);

    expect(scored.length).toBeGreaterThan(2);
    expect(scored[0]!.score).toBeGreaterThan(scored[scored.length - 1]!.score);
    expect(scored[0]!.e.metrics.nutritionPerServing.proteinG).toBeGreaterThan(
      scored[scored.length - 1]!.e.metrics.nutritionPerServing.proteinG
    );
  });

  it('never violates weekly budget cap or blocked allergens when nutrition targets and priorities are set', () => {
    const strictSettings: HouseholdSettings = {
      ...baseSettings,
      weeklyBudgetEur: 48,
      blockedAllergens: ['dairy', 'fish', 'peanuts', 'sesame'],
      foodPriorities: ['high-protein', 'comfort-food', 'quick-prep', 'macro-targets'],
      nutritionTargets: { dailyKcal: 2400, perMealKcal: 700, proteinG: 50, carbsG: 65, fatG: 20 },
      kidFriendly: true,
    };

    for (const seed of [1, 7, 42, 99, 2026]) {
      const res = generateWeeklyPlan(recipes, strictSettings, catalogMap, priceMap, [], seed);
      expect(res.ok).toBe(true);
      if (!res.ok) continue;

      expect(res.days).toHaveLength(7);
      expect(res.totalCostEur).toBeLessThanOrEqual(strictSettings.weeklyBudgetEur + 0.001);

      const byId = new Map(recipes.map((r) => [r.id, r]));
      for (const day of res.days) {
        const r = byId.get(day.recipeId)!;
        for (const ing of r.ingredients) {
          const cat = catalogMap.get(ing.ingredientId);
          expect(cat?.allergens.some((a) => strictSettings.blockedAllergens.includes(a))).toBe(false);
        }
      }
    }
  });
});
