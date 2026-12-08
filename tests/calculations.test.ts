import { describe, it, expect } from 'vitest';
import {
  aggregateShoppingList,
  calculateRecipeMetrics,
  priceKey,
} from '../src/shared/calculations.js';
import { buildSeedRecipes, buildSeedStorePrices, SEED_INGREDIENTS } from '../src/server/seedData.js';

const now = '2026-12-06T00:00:00.000Z';
const catalogMap = new Map(SEED_INGREDIENTS.map((i) => [i.id, i]));
const priceMap = new Map(
  buildSeedStorePrices(now).map((p) => [priceKey(p.storeId, p.ingredientId), p])
);
const recipes = buildSeedRecipes(now);

describe('calculateRecipeMetrics', () => {
  it('computes accurate proportional EUR cost and nutrition for a recipe and scales linearly', () => {
    const tuscan = recipes.find((r) => r.id === 'tuscan-chicken-pasta')!;
    const m4 = calculateRecipeMetrics(tuscan, 4, 'tesco-ie', catalogMap, priceMap);
    const m2 = calculateRecipeMetrics(tuscan, 2, 'tesco-ie', catalogMap, priceMap);

    expect(m4.totalCostEur).toBeGreaterThan(5);
    expect(m4.missingPriceIngredientIds).toEqual([]);
    // Scaling from 4 to 2 halves total cost & total kcal while keeping per-serving equal
    expect(m2.totalCostEur).toBeCloseTo(m4.totalCostEur / 2, 1);
    expect(m2.costPerServingEur).toBeCloseTo(m4.costPerServingEur, 2);
    expect(m2.nutritionPerServing.kcal).toBe(m4.nutritionPerServing.kcal);
    expect(m4.allergens).toContain('gluten');
    expect(m4.allergens).toContain('dairy');
  });

  it('reflects store price differences between Tesco Ireland and Aldi Ireland', () => {
    const dahl = recipes.find((r) => r.id === 'red-lentil-dahl')!;
    const tesco = calculateRecipeMetrics(dahl, 4, 'tesco-ie', catalogMap, priceMap);
    const aldi = calculateRecipeMetrics(dahl, 4, 'aldi-ie', catalogMap, priceMap);
    expect(aldi.totalCostEur).toBeLessThan(tesco.totalCostEur);
  });

  it('detects unknown ingredient IDs explicitly instead of silently evaluating €0 / allergen-free', () => {
    const base = recipes.find((r) => r.id === 'red-lentil-dahl')!;
    const withUnknown = {
      ...base,
      id: 'hand-crafted-unknown',
      ingredients: [
        ...base.ingredients,
        {
          id: 'ing-unknown-1',
          ingredientId: 'mystery-satay-paste',
          name: 'Mystery satay paste',
          quantity: 100,
          unit: 'g' as const,
          orderIndex: base.ingredients.length,
        },
        {
          id: 'ing-unknown-2',
          ingredientId: 'mystery-satay-paste',
          name: 'Mystery satay paste (garnish)',
          quantity: 20,
          unit: 'g' as const,
          orderIndex: base.ingredients.length + 1,
        },
      ],
    };

    // Even if an orphaned store price exists in priceMap, an unknown catalog ID must still be flagged and ignored
    const priceMapWithOrphan = new Map(priceMap);
    priceMapWithOrphan.set(priceKey('tesco-ie', 'mystery-satay-paste'), {
      storeId: 'tesco-ie',
      ingredientId: 'mystery-satay-paste',
      packSize: 200,
      packUnit: 'g',
      priceEur: 3.5,
      productName: 'Orphan Satay',
      source: 'local',
      updatedAt: now,
    });

    const baseMetrics = calculateRecipeMetrics(base, 4, 'tesco-ie', catalogMap, priceMap);
    const unknownMetrics = calculateRecipeMetrics(
      withUnknown,
      4,
      'tesco-ie',
      catalogMap,
      priceMapWithOrphan
    );

    expect(baseMetrics.unknownIngredientIds).toEqual([]);
    expect(unknownMetrics.unknownIngredientIds).toEqual(['mystery-satay-paste']);
    expect(unknownMetrics.missingPriceIngredientIds).toEqual([]);
    expect(unknownMetrics.totalCostEur).toBe(baseMetrics.totalCostEur);

    // Shopping list aggregation still handles an existing saved recipe with an unknown ID without crashing
    const shop = aggregateShoppingList(
      '2026-12-07',
      [{ dayIndex: 0, recipeId: withUnknown.id, servings: 4, locked: false }],
      new Map([[withUnknown.id, withUnknown]]),
      'tesco-ie',
      catalogMap,
      priceMap
    );
    expect(shop.items.some((i) => i.ingredientId === 'mystery-satay-paste')).toBe(true);
  });
});

describe('aggregateShoppingList', () => {
  it('merges shared ingredients across meals without dropping or duplicating items', () => {
    const tuscan = recipes.find((r) => r.id === 'tuscan-chicken-pasta')!;
    const dahl = recipes.find((r) => r.id === 'red-lentil-dahl')!;
    const recipesMap = new Map([
      [tuscan.id, tuscan],
      [dahl.id, dahl],
    ]);

    const summary = aggregateShoppingList(
      '2026-12-07',
      [
        { dayIndex: 0, recipeId: tuscan.id, servings: 4, locked: false },
        { dayIndex: 1, recipeId: dahl.id, servings: 4, locked: false },
      ],
      recipesMap,
      'tesco-ie',
      catalogMap,
      priceMap
    );

    // Baby spinach appears in both Tuscan (120g) and Dahl (100g) -> 220g total (2 packs of 200g)
    const spinachItems = summary.items.filter((i) => i.ingredientId === 'baby-spinach');
    expect(spinachItems).toHaveLength(1);
    expect(spinachItems[0]!.totalBaseQty).toBe(220);
    expect(spinachItems[0]!.packsNeeded).toBe(2);
    expect(spinachItems[0]!.sourceRecipes).toHaveLength(2);

    // Every unique ingredientId from both recipes is present
    const expectedIds = new Set([
      ...tuscan.ingredients.map((i) => i.ingredientId),
      ...dahl.ingredients.map((i) => i.ingredientId),
    ]);
    const actualIds = new Set(summary.items.map((i) => i.ingredientId));
    expect(actualIds).toEqual(expectedIds);
    expect(summary.totalBasketCostEur).toBeGreaterThanOrEqual(summary.mealProportionalCostEur);
    // Proportional item costs are computed consistently and never exceed full pack cost
    for (const item of summary.items) {
      expect(item.proportionalCostEur).toBeGreaterThanOrEqual(0);
      expect(item.estimatedCostEur).toBeGreaterThanOrEqual(item.proportionalCostEur);
    }
    const sumProportional = summary.items.reduce((acc, i) => acc + i.proportionalCostEur, 0);
    expect(sumProportional).toBeCloseTo(summary.mealProportionalCostEur, 1);
  });
});
