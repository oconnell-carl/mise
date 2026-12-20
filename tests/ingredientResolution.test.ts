import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  findUnresolvedIngredients,
  hasPositiveStorePrice,
  inferBaseUnitFromRecipeUnit,
  rankCatalogMatches,
  replaceUnknownIngredientInRecipe,
  slugifyIngredientId,
} from '../src/shared/ingredientResolution.js';
import { buildCfeTable } from '../src/shared/cfe.js';
import {
  ALL_APPLIANCES,
  type HouseholdSettings,
  type IngredientCatalogItem,
  type Recipe,
  type StorePrice,
} from '../src/shared/types.js';
import {
  ResolveIngredientSheet,
  parseResolveInitialPriceDraft,
} from '../src/client/components/ResolveIngredientSheet.js';
import { ProfileTab } from '../src/client/components/ProfileTab.js';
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

    const cfe = buildCfeTable({ ...recipe, ingredients: nextIngredients }, 2);
    expect(cfe.rows).toHaveLength(2);
    expect(cfe.unlinkedSteps).toHaveLength(0);
  });

  it('treats legacy €0, sub-cent, negative, and non-positive-pack store rows as unpriced', () => {
    const baseRow: StorePrice = {
      storeId: 'tesco-ie',
      ingredientId: 'chicken-breast',
      packSize: 500,
      packUnit: 'g',
      priceEur: 5.49,
      productName: 'Irish Chicken Breast 500g',
      source: 'local',
      updatedAt: now,
    };

    expect(hasPositiveStorePrice(undefined)).toBe(false);
    expect(hasPositiveStorePrice(baseRow)).toBe(true);
    expect(hasPositiveStorePrice({ ...baseRow, priceEur: 0.01 })).toBe(true);
    expect(hasPositiveStorePrice({ ...baseRow, priceEur: 0.005 })).toBe(true);
    expect(hasPositiveStorePrice({ ...baseRow, priceEur: 0 })).toBe(false);
    expect(hasPositiveStorePrice({ ...baseRow, priceEur: 0.004 })).toBe(false);
    expect(hasPositiveStorePrice({ ...baseRow, priceEur: -1.5 })).toBe(false);
    expect(hasPositiveStorePrice({ ...baseRow, priceEur: Number.NaN })).toBe(false);
    expect(hasPositiveStorePrice({ ...baseRow, packSize: 0 })).toBe(false);
    expect(hasPositiveStorePrice({ ...baseRow, packSize: -100 })).toBe(false);
  });

  it('keeps ingredients visible while omitting legacy €0 and negative prices in rankCatalogMatches', () => {
    const legacyZeroPrice: StorePrice = {
      storeId: 'tesco-ie',
      ingredientId: 'chicken-breast',
      packSize: 500,
      packUnit: 'g',
      priceEur: 0,
      productName: 'Legacy Zero Chicken 500g',
      brand: 'LegacyZeroBrand',
      source: 'local',
      updatedAt: now,
    };
    const legacyNegativePrice: StorePrice = {
      storeId: 'tesco-ie',
      ingredientId: 'soy-sauce',
      packSize: 150,
      packUnit: 'ml',
      priceEur: -2.5,
      productName: 'Legacy Negative Soy',
      source: 'local',
      updatedAt: now,
    };
    const validPrice: StorePrice = {
      storeId: 'tesco-ie',
      ingredientId: 'garlic',
      packSize: 4,
      packUnit: 'pcs',
      priceEur: 0.99,
      productName: 'Garlic Bulbs 4pk',
      source: 'local',
      updatedAt: now,
    };
    const customPrices = [legacyZeroPrice, legacyNegativePrice, validPrice];

    const allMatches = rankCatalogMatches('', SEED_INGREDIENTS, customPrices, 'tesco-ie');
    expect(allMatches).toHaveLength(SEED_INGREDIENTS.length);
    const allChicken = allMatches.find((m) => m.item.id === 'chicken-breast');
    const allSoy = allMatches.find((m) => m.item.id === 'soy-sauce');
    const allGarlic = allMatches.find((m) => m.item.id === 'garlic');
    expect(allChicken?.storePrice).toBeUndefined();
    expect(allSoy?.storePrice).toBeUndefined();
    expect(allGarlic?.storePrice?.priceEur).toBe(0.99);

    const queriedChicken = rankCatalogMatches(
      'chicken breast',
      SEED_INGREDIENTS,
      customPrices,
      'tesco-ie'
    );
    expect(queriedChicken[0]?.item.id).toBe('chicken-breast');
    expect(queriedChicken[0]?.storePrice).toBeUndefined();

    const queriedLegacyBrand = rankCatalogMatches(
      'LegacyZeroBrand',
      SEED_INGREDIENTS,
      customPrices,
      'tesco-ie'
    );
    expect(queriedLegacyBrand).toHaveLength(0);
  });
});

describe('ResolveIngredientSheet price validation and legacy €0 rendering', () => {
  it('enforces the €0.01 post-rounding floor and €0.01 – €500 copy in parseResolveInitialPriceDraft', () => {
    expect(parseResolveInitialPriceDraft({ priceEur: '', packSize: '' })).toEqual({
      ok: true,
      price: null,
    });
    expect(parseResolveInitialPriceDraft({ priceEur: '   ', packSize: '   ' })).toEqual({
      ok: true,
      price: null,
    });

    for (const badPrice of ['0', '0.00', '0.004', '-0.50', '500.01', 'abc', 'Infinity']) {
      const res = parseResolveInitialPriceDraft({ priceEur: badPrice, packSize: '250' });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error).toContain('€0.01 – €500');
        expect(res.error).not.toContain('€0.00');
      }
    }

    const partial = parseResolveInitialPriceDraft({ priceEur: '2.50', packSize: '' });
    expect(partial.ok).toBe(false);

    for (const badPack of ['0', '0.004', '-10', '100001', 'abc']) {
      expect(parseResolveInitialPriceDraft({ priceEur: '2.50', packSize: badPack }).ok).toBe(false);
    }

    expect(parseResolveInitialPriceDraft({ priceEur: '0.005', packSize: '100' })).toEqual({
      ok: true,
      price: { priceEur: 0.01, packSize: 100 },
    });
    expect(parseResolveInitialPriceDraft({ priceEur: '0.01', packSize: '100' })).toEqual({
      ok: true,
      price: { priceEur: 0.01, packSize: 100 },
    });
    expect(parseResolveInitialPriceDraft({ priceEur: ' 500 ', packSize: ' 250.256 ' })).toEqual({
      ok: true,
      price: { priceEur: 500, packSize: 250.26 },
    });
  });

  it('renders legacy €0 and negative prices as unpriced in ResolveIngredientSheet without dropping ingredients', () => {
    const chicken = SEED_INGREDIENTS.find((i) => i.id === 'chicken-breast')!;
    const garlic = SEED_INGREDIENTS.find((i) => i.id === 'garlic')!;
    const recipe: Recipe = {
      id: 'r-resolve-zero',
      title: 'Test Stew',
      description: '',
      servings: 2,
      prepMin: 5,
      cookMin: 10,
      isFavorite: false,
      dietaryTags: [],
      appliances: ['hob'],
      ingredients: [
        {
          id: 'ing-1',
          ingredientId: 'mystery-item',
          name: 'Chicken',
          quantity: 200,
          unit: 'g',
          orderIndex: 0,
        },
      ],
      steps: [],
      createdAt: now,
      updatedAt: now,
    };
    const prices: StorePrice[] = [
      {
        storeId: 'tesco-ie',
        ingredientId: chicken.id,
        packSize: 500,
        packUnit: 'g',
        priceEur: 0,
        productName: 'Legacy Zero Chicken 500g',
        source: 'local',
        updatedAt: now,
      },
      {
        storeId: 'tesco-ie',
        ingredientId: garlic.id,
        packSize: 4,
        packUnit: 'pcs',
        priceEur: 0.99,
        productName: 'Garlic Bulbs 4pk',
        source: 'local',
        updatedAt: now,
      },
    ];

    const html = renderToStaticMarkup(
      createElement(ResolveIngredientSheet, {
        recipe,
        unresolvedIngredients: recipe.ingredients,
        catalog: [chicken, garlic],
        prices,
        storeId: 'tesco-ie',
        storeName: 'Tesco Ireland',
        supportsLiveStoreSearch: false,
        onMatchExisting: async () => {},
        onCreateAndLink: async () => {},
        onClose: () => {},
      })
    );

    expect(html).toContain(chicken.name);
    expect(html).toContain('No Tesco Ireland price yet');
    expect(html).not.toContain('€0.00');
    expect(html).not.toContain('Legacy Zero Chicken 500g');
  });

  it('renders legacy €0 and negative prices as unpriced in ProfileTab while keeping catalog rows intact', () => {
    const chicken = SEED_INGREDIENTS.find((i) => i.id === 'chicken-breast')!;
    const garlic = SEED_INGREDIENTS.find((i) => i.id === 'garlic')!;
    const soy = SEED_INGREDIENTS.find((i) => i.id === 'soy-sauce')!;
    const settings: HouseholdSettings = {
      servings: 2,
      weeklyBudgetEur: 80,
      selectedStoreId: 'tesco-ie',
      dietaryPreferences: [],
      blockedAllergens: [],
      availableAppliances: [...ALL_APPLIANCES],
      onboardingCompleted: true,
    };
    const prices: StorePrice[] = [
      {
        storeId: 'tesco-ie',
        ingredientId: chicken.id,
        packSize: 500,
        packUnit: 'g',
        priceEur: 0,
        productName: 'Legacy Zero Chicken 500g',
        source: 'local',
        updatedAt: now,
      },
      {
        storeId: 'tesco-ie',
        ingredientId: soy.id,
        packSize: 150,
        packUnit: 'ml',
        priceEur: -1,
        productName: 'Legacy Negative Soy',
        source: 'local',
        updatedAt: now,
      },
      {
        storeId: 'tesco-ie',
        ingredientId: garlic.id,
        packSize: 4,
        packUnit: 'pcs',
        priceEur: 1.25,
        productName: 'Garlic Bulbs 4pk',
        source: 'local',
        updatedAt: now,
      },
    ];

    const html = renderToStaticMarkup(
      createElement(ProfileTab, {
        settings,
        stores: [],
        selectedStore: null,
        ingredients: [chicken, soy, garlic],
        prices,
        refreshingStore: false,
        onUpdateSettings: async () => {},
        onRefreshStore: async () => {},
        onOpenProductPicker: () => {},
        onSavePrice: async () => {},
        onRestartOnboarding: () => {},
      })
    );

    expect(html).toContain(chicken.name);
    expect(html).toContain(soy.name);
    expect(html).toContain(garlic.name);
    expect(html).toContain('€1.25');
    expect(html).toContain('—');
    expect(html).not.toContain('€0.00');
    expect(html).not.toContain('-€1.00');
    expect(html).not.toContain('Legacy Zero Chicken 500g');
    expect(html).not.toContain('Legacy Negative Soy');
  });
});
