import { describe, expect, it } from 'vitest';
import {
  findUnresolvedIngredients,
  inferBaseUnitFromRecipeUnit,
  rankCatalogMatches,
  replaceUnknownIngredientInRecipe,
  slugifyIngredientId,
} from '../src/shared/ingredientResolution.js';
import { buildCfeTable } from '../src/shared/cfe.js';
import type { IngredientCatalogItem, Recipe, StorePrice } from '../src/shared/types.js';
import { SEED_INGREDIENTS, buildSeedStorePrices } from '../src/server/seedData.js';

const now = '2026-12-08T00:00:00.000Z';
const catalogMap = new Map(SEED_INGREDIENTS.map((i) => [i.id, i]));
const storePrices: StorePrice[] = buildSeedStorePrices(now);

describe('ingredientResolution helpers', () => {
  it('slugifies ingredient names cleanly and falls back when empty', () => {
    expect(slugifyIngredientId('  Spicy Satay Paste! ')).toBe('spicy-satay-paste');
    expect(slugifyIngredientId('Crème fraîche (30%)')).toBe('cr-me-fra-che-30');
    expect(slugifyIngredientId('   !!!   ')).toBe('custom-ingredient');
  });

  it('infers sensible base units from recipe units', () => {
    expect(inferBaseUnitFromRecipeUnit('ml')).toBe('ml');
    expect(inferBaseUnitFromRecipeUnit('tbsp')).toBe('ml');
    expect(inferBaseUnitFromRecipeUnit('pcs')).toBe('pcs');
    expect(inferBaseUnitFromRecipeUnit('clove')).toBe('pcs');
    expect(inferBaseUnitFromRecipeUnit('g')).toBe('g');
    expect(inferBaseUnitFromRecipeUnit('can')).toBe('g');
  });

  it('finds unique unresolved ingredients in recipe order', () => {
    const recipe: Recipe = {
      id: 'r-test',
      title: 'Test',
      description: '',
      servings: 2,
      prepMin: 5,
      cookMin: 10,
      isFavorite: false,
      dietaryTags: [],
      appliances: ['hob'],
      ingredients: [
        { id: 'ing-1', ingredientId: 'chicken-breast', name: 'Chicken breast', quantity: 300, unit: 'g', orderIndex: 0 },
        { id: 'ing-2', ingredientId: 'unknown-a', name: 'Satay paste', quantity: 50, unit: 'g', orderIndex: 1 },
        { id: 'ing-3', ingredientId: 'unknown-a', name: 'Satay paste (extra)', quantity: 20, unit: 'g', orderIndex: 2 },
        { id: 'ing-4', ingredientId: 'unknown-b', name: 'Tamarind', quantity: 15, unit: 'ml', orderIndex: 3 },
      ],
      steps: [],
      createdAt: now,
      updatedAt: now,
    };

    const unresolved = findUnresolvedIngredients(recipe, catalogMap);
    expect(unresolved.map((u) => u.ingredientId)).toEqual(['unknown-a', 'unknown-b']);
  });

  it('ranks catalog matches by catalog name, id, aisle, and selected store product name/brand', () => {
    const customPrice: StorePrice = {
      storeId: 'tesco-ie',
      ingredientId: 'soy-sauce',
      packSize: 150,
      packUnit: 'ml',
      priceEur: 2.2,
      productName: 'Kikkoman Naturally Brewed Soy Sauce',
      brand: 'Kikkoman',
      source: 'live',
      updatedAt: now,
    };

    const byName = rankCatalogMatches('chicken breast', SEED_INGREDIENTS, storePrices, 'tesco-ie');
    expect(byName[0]?.item.id).toBe('chicken-breast');

    const byBrand = rankCatalogMatches(
      'Kikkoman',
      SEED_INGREDIENTS,
      [...storePrices.filter((p) => !(p.storeId === 'tesco-ie' && p.ingredientId === 'soy-sauce')), customPrice],
      'tesco-ie'
    );
    expect(byBrand[0]?.item.id).toBe('soy-sauce');
    expect(byBrand[0]?.storePrice?.brand).toBe('Kikkoman');
  });

  it('replaces unknown ingredient IDs across a recipe while preserving CFE step links', () => {
    const recipe: Recipe = {
      id: 'r-cfe-preserve',
      title: 'Satay Chicken',
      description: '',
      servings: 2,
      prepMin: 10,
      cookMin: 15,
      isFavorite: false,
      dietaryTags: [],
      appliances: ['hob'],
      ingredients: [
        { id: 'ing-1', ingredientId: 'chicken-breast', name: 'Chicken breast', quantity: 300, unit: 'g', orderIndex: 0 },
        { id: 'ing-2', ingredientId: 'mystery-paste', name: 'mystery-paste', quantity: 50, unit: 'g', orderIndex: 1 },
      ],
      steps: [
        {
          id: 'step-1',
          stageIndex: 0,
          stageLabel: 'Cook',
          instruction: 'Cook chicken with paste',
          ingredientIds: ['ing-1', 'ing-2'],
        },
      ],
      createdAt: now,
      updatedAt: now,
    };

    const targetItem: IngredientCatalogItem = {
      id: 'satay-paste',
      name: 'Satay paste',
      aisle: 'Spices & Oils',
      baseUnit: 'g',
      gramsPerPiece: 100,
      nutritionPer100: { kcal: 200, proteinG: 8, carbsG: 12, fatG: 14, fiberG: 2 },
      allergens: ['peanuts'],
    };

    const nextIngredients = replaceUnknownIngredientInRecipe(recipe, 'mystery-paste', targetItem);
    expect(nextIngredients[1]).toMatchObject({
      id: 'ing-2',
      ingredientId: 'satay-paste',
      name: 'Satay paste',
    });

    // Cooking for Engineers table still links both rows to step-1 cleanly
    const cfe = buildCfeTable({ ...recipe, ingredients: nextIngredients }, 2);
    expect(cfe.rows).toHaveLength(2);
    expect(cfe.unlinkedSteps).toHaveLength(0);
  });
});
