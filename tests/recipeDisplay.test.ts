import { describe, expect, it } from 'vitest';
import {
  computeMacroSegments,
  filterRecipes,
  getIngredientEmoji,
  safeExternalUrl,
} from '../src/client/recipeDisplay.js';
import { buildSeedRecipes, buildSeedStorePrices, SEED_INGREDIENTS } from '../src/server/seedData.js';
import { calculateRecipeMetrics, priceKey } from '../src/shared/calculations.js';
import { buildCfeTable } from '../src/shared/cfe.js';
import { formatQuantity, scaleQuantity } from '../src/shared/units.js';

describe('recipeDisplay helpers', () => {
  it('computes proportional 3-segment macro bar percentages summing to 100', () => {
    const segs = computeMacroSegments(49, 76, 29);
    expect(segs.hasMacros).toBe(true);
    expect(segs.proteinPct).toBeCloseTo(31.8, 1);
    expect(segs.carbsPct).toBeCloseTo(49.4, 1);
    expect(segs.fatPct).toBeCloseTo(18.8, 1);
    expect(segs.proteinPct + segs.carbsPct + segs.fatPct).toBeCloseTo(100, 1);
  });

  it('handles zero or invalid macro inputs cleanly', () => {
    expect(computeMacroSegments(0, 0, 0)).toEqual({
      proteinPct: 0,
      carbsPct: 0,
      fatPct: 0,
      hasMacros: false,
    });
    const partial = computeMacroSegments(-5, Number.NaN, 20);
    expect(partial.hasMacros).toBe(true);
    expect(partial.proteinPct).toBe(0);
    expect(partial.carbsPct).toBe(0);
    expect(partial.fatPct).toBe(100);
  });

  it('filters recipes by All, Favourites, Imported, and search query', () => {
    const base = buildSeedRecipes('2026-01-01T00:00:00.000Z');
    const recipes = base.slice(0, 3).map((r, i) => ({
      ...r,
      isFavorite: i === 1,
      sourceUrl: i === 2 ? 'https://example.com/recipe' : undefined,
    }));

    expect(filterRecipes(recipes, 'all', '')).toHaveLength(3);
    expect(filterRecipes(recipes, 'favorites', '').map((r) => r.id)).toEqual([recipes[1]!.id]);
    expect(filterRecipes(recipes, 'imported', '').map((r) => r.id)).toEqual([recipes[2]!.id]);
    expect(
      filterRecipes(recipes, 'all', recipes[0]!.title.slice(0, 6)).some(
        (r) => r.id === recipes[0]!.id
      )
    ).toBe(true);
  });

  it('maps common ingredients and falls back by aisle', () => {
    expect(getIngredientEmoji('Boneless chicken thighs')).toBe('🍗');
    expect(getIngredientEmoji('Broccoli head')).toBe('🥦');
    expect(getIngredientEmoji('Unknown Mystery Item', 'Dairy & Eggs')).toBe('🧀');
  });

  it('validates external URLs to http/https only', () => {
    expect(safeExternalUrl('https://example.com/photo.jpg')).toBe('https://example.com/photo.jpg');
    expect(safeExternalUrl('http://example.com/recipe')).toBe('http://example.com/recipe');
    expect(safeExternalUrl('javascript:alert(1)')).toBeNull();
    expect(safeExternalUrl('data:image/svg+xml,<svg/>')).toBeNull();
    expect(safeExternalUrl('file:///etc/passwd')).toBeNull();
    expect(safeExternalUrl('not-a-url')).toBeNull();
    expect(safeExternalUrl(undefined)).toBeNull();
  });

  it('keeps scaled ingredients, EUR cost, nutrition, and CFE table in lockstep', () => {
    const nowIso = '2026-01-01T00:00:00.000Z';
    const recipe = buildSeedRecipes(nowIso)[0]!;
    const catalogMap = new Map(SEED_INGREDIENTS.map((i) => [i.id, i]));
    const prices = buildSeedStorePrices(nowIso);
    const priceMap = new Map(prices.map((p) => [priceKey(p.storeId, p.ingredientId), p]));

    const baseServings = recipe.servings;
    const doubledServings = baseServings * 2;

    const mBase = calculateRecipeMetrics(recipe, baseServings, 'tesco-ie', catalogMap, priceMap);
    const mDouble = calculateRecipeMetrics(recipe, doubledServings, 'tesco-ie', catalogMap, priceMap);

    expect(mDouble.totalCostEur).toBeCloseTo(mBase.totalCostEur * 2, 1);
    expect(mDouble.costPerServingEur).toBeCloseTo(mBase.costPerServingEur, 2);
    expect(mDouble.nutritionPerServing.kcal).toBe(mBase.nutritionPerServing.kcal);

    const cfeDouble = buildCfeTable(recipe, doubledServings);
    expect(cfeDouble.rows).toHaveLength(recipe.ingredients.length);

    const cfeById = new Map(cfeDouble.rows.map((r) => [r.ingredient.id, r]));
    for (const ing of recipe.ingredients) {
      const expectedDisplay = formatQuantity(
        scaleQuantity(ing.quantity, baseServings, doubledServings),
        ing.unit
      );
      expect(cfeById.get(ing.id)?.scaledQtyDisplay).toBe(expectedDisplay);
    }
  });
});
