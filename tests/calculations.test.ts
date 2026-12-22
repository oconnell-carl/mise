import { describe, it, expect } from 'vitest';
import {
  aggregateShoppingList,
  calculateRecipeMetrics,
  hasEstimatedNutrition,
  hasValidStorePrice,
  priceKey,
} from '../src/shared/calculations.js';
import { FALLBACK_PLACEHOLDER_NUTRITION, type IngredientCatalogItem } from '../src/shared/types.js';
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

    const shop = aggregateShoppingList(
      '2026-12-07',
      [{ dayIndex: 0, recipeId: withUnknown.id, servings: 4, locked: false }],
      new Map([[withUnknown.id, withUnknown]]),
      'tesco-ie',
      catalogMap,
      priceMap
    );
    expect(shop.items.some((i) => i.ingredientId === 'mystery-satay-paste')).toBe(true);
    const mysteryItem = shop.items.find((i) => i.ingredientId === 'mystery-satay-paste')!;
    expect(mysteryItem.priceMissing).toBe(true);
    expect(shop.missingPriceIngredientIds).toEqual(['mystery-satay-paste']);
  });

  it('treats legacy €0 and negative store price rows as unpriced without mutating priceMap', () => {
    const tuscan = recipes.find((r) => r.id === 'tuscan-chicken-pasta')!;
    const baseMetrics = calculateRecipeMetrics(tuscan, 4, 'tesco-ie', catalogMap, priceMap);

    const legacyPriceMap = new Map(priceMap);
    const chickenKey = priceKey('tesco-ie', 'chicken-breast');
    const spinachKey = priceKey('tesco-ie', 'baby-spinach');
    const existingChicken = legacyPriceMap.get(chickenKey)!;
    const existingSpinach = legacyPriceMap.get(spinachKey)!;
    legacyPriceMap.set(chickenKey, { ...existingChicken, priceEur: 0 });
    legacyPriceMap.set(spinachKey, { ...existingSpinach, priceEur: -2.5 });

    const missingPriceMap = new Map(priceMap);
    missingPriceMap.delete(chickenKey);
    missingPriceMap.delete(spinachKey);

    const legacyMetrics = calculateRecipeMetrics(tuscan, 4, 'tesco-ie', catalogMap, legacyPriceMap);
    const deletedMetrics = calculateRecipeMetrics(tuscan, 4, 'tesco-ie', catalogMap, missingPriceMap);

    expect(legacyMetrics.missingPriceIngredientIds).toEqual(
      expect.arrayContaining(['chicken-breast', 'baby-spinach'])
    );
    expect(legacyMetrics.missingPriceIngredientIds).toHaveLength(2);
    expect(legacyMetrics.totalCostEur).toBe(deletedMetrics.totalCostEur);
    expect(legacyMetrics.totalCostEur).toBeLessThan(baseMetrics.totalCostEur);
    expect(legacyMetrics.costPerServingEur).toBe(deletedMetrics.costPerServingEur);
    expect(legacyMetrics.nutritionTotal).toEqual(baseMetrics.nutritionTotal);
    expect(legacyMetrics.allergens).toEqual(baseMetrics.allergens);
    expect(legacyPriceMap.get(chickenKey)?.priceEur).toBe(0);
    expect(legacyPriceMap.get(spinachKey)?.priceEur).toBe(-2.5);
  });

  it('enforces the €0.01 post-rounding floor in hasValidStorePrice and calculateRecipeMetrics', () => {
    const baseRow = priceMap.get(priceKey('tesco-ie', 'chicken-breast'))!;
    expect(hasValidStorePrice(undefined)).toBe(false);
    expect(hasValidStorePrice({ ...baseRow, priceEur: 0.01 })).toBe(true);
    expect(hasValidStorePrice({ ...baseRow, priceEur: 0.005 })).toBe(true);
    expect(hasValidStorePrice({ ...baseRow, priceEur: 0.004 })).toBe(false);
    expect(hasValidStorePrice({ ...baseRow, priceEur: 0 })).toBe(false);
    expect(hasValidStorePrice({ ...baseRow, priceEur: -1 })).toBe(false);
    expect(hasValidStorePrice({ ...baseRow, packSize: 0 })).toBe(false);

    const tuscan = recipes.find((r) => r.id === 'tuscan-chicken-pasta')!;
    const subCentMap = new Map(priceMap);
    const chickenKey = priceKey('tesco-ie', 'chicken-breast');
    subCentMap.set(chickenKey, { ...baseRow, priceEur: 0.004 });
    const subCentMetrics = calculateRecipeMetrics(tuscan, 4, 'tesco-ie', catalogMap, subCentMap);
    expect(subCentMetrics.missingPriceIngredientIds).toEqual(['chicken-breast']);

    const floorMap = new Map(priceMap);
    floorMap.set(chickenKey, { ...baseRow, priceEur: 0.01 });
    const floorMetrics = calculateRecipeMetrics(tuscan, 4, 'tesco-ie', catalogMap, floorMap);
    expect(floorMetrics.missingPriceIngredientIds).toEqual([]);
  });

  it('flags estimated placeholder nutrition on fallback catalog items and clears once verified store nutrition exists', () => {
    const base = recipes.find((r) => r.id === 'red-lentil-dahl')!;
    const fallbackItem: IngredientCatalogItem = {
      id: 'custom-truffle-paste-a1b2',
      name: 'Black truffle paste',
      aisle: 'Other',
      baseUnit: 'g',
      gramsPerPiece: 100,
      nutritionPer100: { ...FALLBACK_PLACEHOLDER_NUTRITION },
      allergens: [],
      nutritionEstimated: true,
    };
    const extendedCatalog = new Map(catalogMap);
    extendedCatalog.set(fallbackItem.id, fallbackItem);

    const importedRecipe = {
      ...base,
      id: 'imported-truffle-dahl',
      ingredients: [
        ...base.ingredients,
        {
          id: 'ing-est-1',
          ingredientId: fallbackItem.id,
          name: fallbackItem.name,
          quantity: 50,
          unit: 'g' as const,
          orderIndex: base.ingredients.length,
        },
        {
          id: 'ing-est-2',
          ingredientId: fallbackItem.id,
          name: 'Black truffle paste (drizzle)',
          quantity: 10,
          unit: 'g' as const,
          orderIndex: base.ingredients.length + 1,
        },
      ],
    };

    expect(hasEstimatedNutrition(fallbackItem)).toBe(true);
    expect(hasEstimatedNutrition(SEED_INGREDIENTS[0])).toBe(false);

    const baseMetrics = calculateRecipeMetrics(base, 4, 'tesco-ie', extendedCatalog, priceMap);
    expect(baseMetrics.estimatedNutritionIngredientIds).toEqual([]);

    const estMetrics = calculateRecipeMetrics(
      importedRecipe,
      4,
      'tesco-ie',
      extendedCatalog,
      priceMap
    );
    expect(estMetrics.estimatedNutritionIngredientIds).toEqual([fallbackItem.id]);

    const verifiedPriceMap = new Map(priceMap);
    verifiedPriceMap.set(priceKey('tesco-ie', fallbackItem.id), {
      storeId: 'tesco-ie',
      ingredientId: fallbackItem.id,
      packSize: 100,
      packUnit: 'g',
      priceEur: 4.5,
      productName: 'Tesco Finest Black Truffle Paste 100g',
      nutritionPer100: { kcal: 245, proteinG: 2.1, carbsG: 6.4, fatG: 23.0, fiberG: 3.1 },
      source: 'live',
      updatedAt: now,
    });

    expect(
      hasEstimatedNutrition(fallbackItem, verifiedPriceMap.get(priceKey('tesco-ie', fallbackItem.id)))
    ).toBe(false);
    const verifiedMetrics = calculateRecipeMetrics(
      importedRecipe,
      4,
      'tesco-ie',
      extendedCatalog,
      verifiedPriceMap
    );
    expect(verifiedMetrics.estimatedNutritionIngredientIds).toEqual([]);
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

    const spinachItems = summary.items.filter((i) => i.ingredientId === 'baby-spinach');
    expect(spinachItems).toHaveLength(1);
    expect(spinachItems[0]!.totalBaseQty).toBe(220);
    expect(spinachItems[0]!.packsNeeded).toBe(2);
    expect(spinachItems[0]!.sourceRecipes).toHaveLength(2);

    const expectedIds = new Set([
      ...tuscan.ingredients.map((i) => i.ingredientId),
      ...dahl.ingredients.map((i) => i.ingredientId),
    ]);
    const actualIds = new Set(summary.items.map((i) => i.ingredientId));
    expect(actualIds).toEqual(expectedIds);
    expect(summary.missingPriceIngredientIds).toEqual([]);
    expect(summary.items.every((item) => !item.priceMissing)).toBe(true);
    expect(summary.totalBasketCostEur).toBeGreaterThanOrEqual(summary.mealProportionalCostEur);
    for (const item of summary.items) {
      expect(item.proportionalCostEur).toBeGreaterThanOrEqual(0);
      expect(item.estimatedCostEur).toBeGreaterThanOrEqual(item.proportionalCostEur);
    }
    const sumProportional = summary.items.reduce((acc, i) => acc + i.proportionalCostEur, 0);
    expect(sumProportional).toBeCloseTo(summary.mealProportionalCostEur, 1);
  });

  it('treats legacy €0 and negative store price rows as unpriced in shopping list totals', () => {
    const tuscan = recipes.find((r) => r.id === 'tuscan-chicken-pasta')!;
    const recipesMap = new Map([[tuscan.id, tuscan]]);
    const legacyPriceMap = new Map(priceMap);
    const chickenKey = priceKey('tesco-ie', 'chicken-breast');
    const spinachKey = priceKey('tesco-ie', 'baby-spinach');
    legacyPriceMap.set(chickenKey, { ...legacyPriceMap.get(chickenKey)!, priceEur: 0 });
    legacyPriceMap.set(spinachKey, { ...legacyPriceMap.get(spinachKey)!, priceEur: -3.25 });

    const missingPriceMap = new Map(priceMap);
    missingPriceMap.delete(chickenKey);
    missingPriceMap.delete(spinachKey);

    const legacySummary = aggregateShoppingList(
      '2026-12-07',
      [{ dayIndex: 0, recipeId: tuscan.id, servings: 4, locked: false }],
      recipesMap,
      'tesco-ie',
      catalogMap,
      legacyPriceMap
    );
    const deletedSummary = aggregateShoppingList(
      '2026-12-07',
      [{ dayIndex: 0, recipeId: tuscan.id, servings: 4, locked: false }],
      recipesMap,
      'tesco-ie',
      catalogMap,
      missingPriceMap
    );

    const chickenItem = legacySummary.items.find((i) => i.ingredientId === 'chicken-breast')!;
    const spinachItem = legacySummary.items.find((i) => i.ingredientId === 'baby-spinach')!;
    const garlicItem = legacySummary.items.find((i) => i.ingredientId === 'garlic')!;
    expect(chickenItem.packPriceEur).toBe(0);
    expect(chickenItem.estimatedCostEur).toBe(0);
    expect(chickenItem.proportionalCostEur).toBe(0);
    expect(chickenItem.packsNeeded).toBe(1);
    expect(chickenItem.priceMissing).toBe(true);
    expect(spinachItem.packPriceEur).toBe(0);
    expect(spinachItem.estimatedCostEur).toBe(0);
    expect(spinachItem.proportionalCostEur).toBe(0);
    expect(spinachItem.packsNeeded).toBe(1);
    expect(spinachItem.priceMissing).toBe(true);
    expect(garlicItem.priceMissing).toBe(false);
    expect(legacySummary.missingPriceIngredientIds).toEqual(['baby-spinach', 'chicken-breast']);
    expect(deletedSummary.missingPriceIngredientIds).toEqual(['baby-spinach', 'chicken-breast']);
    expect(legacySummary.totalBasketCostEur).toBe(deletedSummary.totalBasketCostEur);
    expect(legacySummary.mealProportionalCostEur).toBe(deletedSummary.mealProportionalCostEur);
    expect(legacySummary.totalBasketCostEur).toBeGreaterThanOrEqual(
      legacySummary.mealProportionalCostEur
    );

    const subCentPriceMap = new Map(priceMap);
    subCentPriceMap.set(chickenKey, { ...priceMap.get(chickenKey)!, priceEur: 0.004 });
    const subCentSummary = aggregateShoppingList(
      '2026-12-07',
      [{ dayIndex: 0, recipeId: tuscan.id, servings: 4, locked: false }],
      recipesMap,
      'tesco-ie',
      catalogMap,
      subCentPriceMap
    );
    expect(subCentSummary.missingPriceIngredientIds).toEqual(['chicken-breast']);
    expect(
      subCentSummary.items.find((i) => i.ingredientId === 'chicken-breast')?.priceMissing
    ).toBe(true);
  });
});
