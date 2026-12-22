import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  classifyCreatorGroup,
  computeMacroSegments,
  extractChefs,
  extractCuisines,
  filterRecipes,
  formatChefAttribution,
  formatKcalDisplay,
  getCfeDesktopMaxWidthClass,
  getEstimatedNutritionNames,
  getIngredientEmoji,
  queryRecipes,
  safeExternalUrl,
} from '../src/client/recipeDisplay.js';
import { RecipeDetail } from '../src/client/components/RecipeDetail.js';
import {
  ArrangedNutritionSummary,
  QuizCardNutritionStats,
  computeArrangedQuizStats,
} from '../src/client/components/WeeklyQuizFlow.js';
import { FALLBACK_PLACEHOLDER_NUTRITION, type IngredientCatalogItem, type Recipe, type RecipeMetrics } from '../src/shared/types.js';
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

  it('validates external URLs to public http/https and safe local recipe image paths only', () => {
    expect(safeExternalUrl('https://example.com/photo.jpg')).toBe('https://example.com/photo.jpg');
    expect(safeExternalUrl('http://example.com/recipe')).toBe('http://example.com/recipe');
    expect(safeExternalUrl('https://cdn.tesco.ie/groceries/photo.jpg')).toBe(
      'https://cdn.tesco.ie/groceries/photo.jpg'
    );
    expect(safeExternalUrl('https://198.51.100.10/photo.jpg')).toBe(
      'https://198.51.100.10/photo.jpg'
    );
    expect(safeExternalUrl('https://203.0.113.5/img.png')).toBe('https://203.0.113.5/img.png');
    expect(safeExternalUrl('https://[2001:db8::1]/photo.jpg')).toBe(
      'https://[2001:db8::1]/photo.jpg'
    );
    expect(safeExternalUrl('https://[::ffff:198.51.100.1]/photo.jpg')).toBe(
      'https://[::ffff:c633:6401]/photo.jpg'
    );
    expect(safeExternalUrl('https://[::ffff:c633:6401]/photo.jpg')).toBe(
      'https://[::ffff:c633:6401]/photo.jpg'
    );
    expect(safeExternalUrl('https://chef:secret@example.com/photo.jpg')).toBe(
      'https://example.com/photo.jpg'
    );
    expect(safeExternalUrl('https://user@example.com/recipe')).toBe(
      'https://example.com/recipe'
    );
    expect(safeExternalUrl('https://172.15.255.254/photo.jpg')).toBe(
      'https://172.15.255.254/photo.jpg'
    );
    expect(safeExternalUrl('https://172.32.0.1/photo.jpg')).toBe('https://172.32.0.1/photo.jpg');
    expect(safeExternalUrl('https://100.63.255.255/photo.jpg')).toBe(
      'https://100.63.255.255/photo.jpg'
    );
    expect(safeExternalUrl('https://100.128.0.1/photo.jpg')).toBe('https://100.128.0.1/photo.jpg');
    expect(safeExternalUrl('https://localhost.example.com/photo.jpg')).toBe(
      'https://localhost.example.com/photo.jpg'
    );
    expect(safeExternalUrl('https://local.example.com/photo.jpg')).toBe(
      'https://local.example.com/photo.jpg'
    );
    expect(safeExternalUrl('/api/recipe-images/tuscan-chicken-pasta.jpg')).toBe(
      '/api/recipe-images/tuscan-chicken-pasta.jpg'
    );
    expect(safeExternalUrl('/api/recipe-images/tuscan-chicken-pasta.jpg?v=2')).toBe(
      '/api/recipe-images/tuscan-chicken-pasta.jpg?v=2'
    );

    expect(safeExternalUrl('/api/recipe-images/tuscan-chicken-pasta.jpg?v=abc')).toBeNull();
    expect(safeExternalUrl('/api/recipe-images/tuscan-chicken-pasta.jpg?v=2&x=1')).toBeNull();
    expect(safeExternalUrl('/api/recipe-images/../secret.txt')).toBeNull();
    expect(safeExternalUrl('/api/recipe-images/..\\secret.txt')).toBeNull();
    expect(safeExternalUrl('/api/recipe-images/%2e%2e/health')).toBeNull();
    expect(safeExternalUrl('/api/recipe-images/x.svg')).toBeNull();
    expect(safeExternalUrl('/api/other/image.jpg')).toBeNull();
    expect(safeExternalUrl('//example.com/photo.jpg')).toBeNull();
    expect(safeExternalUrl('javascript:alert(1)')).toBeNull();
    expect(safeExternalUrl('data:image/svg+xml,<svg/>')).toBeNull();
    expect(safeExternalUrl('file:///etc/passwd')).toBeNull();
    expect(safeExternalUrl('not-a-url')).toBeNull();
    expect(safeExternalUrl('   ')).toBeNull();
    expect(safeExternalUrl(undefined)).toBeNull();
  });

  it('blocks loopback, private LAN, link-local, CGNAT, IPv6-private, and local/tailnet hosts in safeExternalUrl', () => {
    const blockedUrls = [
      'http://localhost/image.jpg',
      'http://localhost:3847/api/health',
      'https://LOCALHOST/photo.jpg',
      'http://localhost./photo.jpg',
      'http://sub.localhost/photo.jpg',
      'http://router:5000/photo.jpg',
      'http://intranet/photo.jpg',
      'http://device.local/photo.jpg',
      'http://device.local./photo.jpg',
      'http://host.localdomain/photo.jpg',
      'http://printer.lan/photo.jpg',
      'http://myhost.home.arpa/photo.jpg',
      'http://metadata.internal/status',
      'http://metadata.google.internal/computeMetadata/v1/',
      'http://service.internal./photo.jpg',
      'https://node.example.ts.net/photo.jpg',
      'https://node.example.ts.net./photo.jpg',
      'http://127.0.0.1/photo.jpg',
      'http://127.255.255.254:8080/photo.jpg',
      'http://127.1/photo.jpg',
      'http://0x7f000001/photo.jpg',
      'http://2130706433/photo.jpg',
      'http://0.0.0.0/photo.jpg',
      'http://0.1.2.3/photo.jpg',
      'http://10.0.0.1/photo.jpg',
      'http://172.16.0.1/photo.jpg',
      'http://172.31.255.254/photo.jpg',
      'http://192.168.0.1/photo.jpg',
      'http://192.168.255.254:8123/photo.jpg',
      'http://169.254.169.254/latest/meta-data/',
      'http://169.254.0.1/photo.jpg',
      'http://100.64.0.1/photo.jpg',
      'http://100.127.255.254/photo.jpg',
      'http://224.0.0.1/photo.jpg',
      'http://255.255.255.255/photo.jpg',
      'http://[::1]/photo.jpg',
      'http://[0:0:0:0:0:0:0:1]/photo.jpg',
      'http://[::]/photo.jpg',
      'http://[fc00::1]/photo.jpg',
      'http://[fd12:3456:789a::1]/photo.jpg',
      'http://[fe80::1]/photo.jpg',
      'http://[febf::1]/photo.jpg',
      'http://[fec0::1]/photo.jpg',
      'http://[ff02::1]/photo.jpg',
      'http://[::ffff:127.0.0.1]/photo.jpg',
      'http://[::ffff:7f00:1]/photo.jpg',
      'http://[::ffff:0:127.0.0.1]/photo.jpg',
      'http://[::ffff:0:10.0.0.1]/photo.jpg',
      'http://[::ffff:192.168.0.1]/photo.jpg',
      'http://[::ffff:10.0.0.1]/photo.jpg',
      'http://[::ffff:172.16.0.1]/photo.jpg',
      'http://[::ffff:169.254.169.254]/photo.jpg',
      'http://[::ffff:100.64.0.1]/photo.jpg',
      'http://[::ffff:0.0.0.0]/photo.jpg',
      'http://[::127.0.0.1]/photo.jpg',
      'http://[64:ff9b::127.0.0.1]/photo.jpg',
      'http://[64:ff9b::10.0.0.1]/photo.jpg',
      'http://[64:ff9b:1::1]/photo.jpg',
      'http://[2002:7f00:1::]/photo.jpg',
    ];

    for (const url of blockedUrls) {
      expect(safeExternalUrl(url), `expected ${url} to be blocked`).toBeNull();
    }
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

describe('recipe discovery filtering & sorting', () => {
  const baseSeed = buildSeedRecipes('2026-01-01T00:00:00.000Z');
  const template = baseSeed[0]!;

  function makeRecipe(overrides: Partial<Recipe> & { id: string; title: string }): Recipe {
    return {
      ...template,
      description: 'Test recipe',
      prepMin: 10,
      cookMin: 20,
      isFavorite: false,
      sourceUrl: undefined,
      cuisine: undefined,
      inspiredBy: undefined,
      dietaryTags: [],
      ...overrides,
    };
  }

  function makeMetrics(
    costPerServingEur: number,
    kcal: number,
    proteinG: number
  ): RecipeMetrics {
    return {
      servings: 2,
      totalCostEur: costPerServingEur * 2,
      costPerServingEur,
      nutritionTotal: { kcal: kcal * 2, proteinG: proteinG * 2, carbsG: 80, fatG: 30, fiberG: 12 },
      nutritionPerServing: { kcal, proteinG, carbsG: 40, fatG: 15, fiberG: 6 },
      allergens: [],
      missingPriceIngredientIds: [],
      unknownIngredientIds: [],
      estimatedNutritionIngredientIds: [],
    };
  }

  const catalog: Recipe[] = [
    makeRecipe({
      id: 'r-babish',
      title: 'Aglio e Olio',
      cuisine: 'Italian',
      inspiredBy: 'Binging with Babish',
      prepMin: 5,
      cookMin: 15,
      dietaryTags: ['vegetarian', 'budget'],
    }),
    makeRecipe({
      id: 'r-weissman',
      title: 'But Better Chicken Katsu Curry',
      cuisine: 'Japanese',
      inspiredBy: 'Joshua Weissman',
      prepMin: 20,
      cookMin: 25,
      isFavorite: true,
      dietaryTags: ['high-protein'],
    }),
    makeRecipe({
      id: 'r-ba',
      title: 'Crispy Chickpea Shawarma Bowls',
      cuisine: 'Middle Eastern',
      inspiredBy: 'Bon Appetit',
      prepMin: 10,
      cookMin: 20,
      dietaryTags: ['vegan'],
    }),
    makeRecipe({
      id: 'r-imported',
      title: 'Imported Weeknight Tacos',
      cuisine: 'Mexican',
      sourceUrl: 'https://example.com/tacos',
      prepMin: 0,
      cookMin: 0,
      dietaryTags: [],
    }),
    makeRecipe({
      id: 'r-plain',
      title: 'Simple Roast Salmon',
      prepMin: 10,
      cookMin: 18,
      dietaryTags: ['pescatarian'],
    }),
  ];

  const metrics: Record<string, RecipeMetrics> = {
    'r-babish': makeMetrics(1.8, 520, 16),
    'r-weissman': makeMetrics(3.4, 780, 48),
    'r-ba': makeMetrics(2.2, 460, 19),
    'r-plain': makeMetrics(4.1, 610, 38),
  };

  it('filters by grouped Creator Collections and exact chef/site picker including accent-insensitive names', () => {
    expect(queryRecipes(catalog, { collection: 'all' }).map((r) => r.id)).toHaveLength(5);
    expect(queryRecipes(catalog, { collection: 'chefs' }).map((r) => r.id)).toEqual([
      'r-babish',
      'r-weissman',
    ]);
    expect(queryRecipes(catalog, { collection: 'sites' }).map((r) => r.id)).toEqual(['r-ba']);
    expect(queryRecipes(catalog, { collection: 'classics' }).map((r) => r.id)).toEqual([]);
    expect(queryRecipes(catalog, { collection: 'favorites' }).map((r) => r.id)).toEqual(['r-weissman']);
    expect(queryRecipes(catalog, { collection: 'imported' }).map((r) => r.id)).toEqual(['r-imported']);

    expect(queryRecipes(catalog, { chef: 'Binging with Babish' }).map((r) => r.id)).toEqual(['r-babish']);
    expect(queryRecipes(catalog, { chef: 'Bon Appétit' }).map((r) => r.id)).toEqual(['r-ba']);
    expect(classifyCreatorGroup('Gordon Ramsay')).toBe('chefs');
    expect(classifyCreatorGroup('NYT Cooking')).toBe('sites');
    expect(classifyCreatorGroup('Mise Classics')).toBe('classics');
    expect(classifyCreatorGroup(undefined)).toBeNull();

    expect(extractChefs(catalog)).toEqual([
      { name: 'Binging with Babish', count: 1, group: 'chefs' },
      { name: 'Joshua Weissman', count: 1, group: 'chefs' },
      { name: 'Bon Appetit', count: 1, group: 'sites' },
    ]);
  });

  it('applies quick filters individually and in combination (AND)', () => {
    expect(queryRecipes(catalog, { quickFilters: ['quick-30'] }, metrics).map((r) => r.id)).toEqual([
      'r-babish',
      'r-ba',
      'r-plain',
    ]);

    expect(
      queryRecipes(catalog, { quickFilters: ['high-protein'] }, metrics).map((r) => r.id)
    ).toEqual(['r-weissman', 'r-plain']);

    expect(queryRecipes(catalog, { quickFilters: ['veg'] }, metrics).map((r) => r.id)).toEqual([
      'r-babish',
      'r-ba',
    ]);

    expect(queryRecipes(catalog, { quickFilters: ['budget'] }, metrics).map((r) => r.id)).toEqual([
      'r-babish',
      'r-ba',
    ]);

    expect(
      queryRecipes(catalog, { quickFilters: ['quick-30', 'high-protein'] }, metrics).map((r) => r.id)
    ).toEqual(['r-plain']);
  });

  it('extracts sorted unique cuisines and filters by cuisine and chef search terms', () => {
    expect(extractCuisines(catalog)).toEqual(['Italian', 'Japanese', 'Mexican', 'Middle Eastern']);
    expect(extractCuisines([catalog[4]!])).toEqual([]);

    expect(queryRecipes(catalog, { cuisine: 'Japanese' }).map((r) => r.id)).toEqual(['r-weissman']);
    expect(queryRecipes(catalog, { searchQuery: 'babish' }).map((r) => r.id)).toEqual(['r-babish']);
    expect(queryRecipes(catalog, { searchQuery: 'middle eastern' }).map((r) => r.id)).toEqual(['r-ba']);
  });

  it('sorts recipes by Featured, Cheapest pp, Fastest, Highest Protein, and Lowest kcal', () => {
    expect(queryRecipes(catalog, { sortBy: 'featured' }, metrics).map((r) => r.id)).toEqual([
      'r-babish',
      'r-weissman',
      'r-ba',
      'r-imported',
      'r-plain',
    ]);

    expect(queryRecipes(catalog, { sortBy: 'cheapest' }, metrics).map((r) => r.id)).toEqual([
      'r-babish',
      'r-ba',
      'r-weissman',
      'r-plain',
      'r-imported',
    ]);

    expect(queryRecipes(catalog, { sortBy: 'fastest' }, metrics).map((r) => r.id)).toEqual([
      'r-babish',
      'r-plain',
      'r-ba',
      'r-weissman',
      'r-imported',
    ]);

    expect(queryRecipes(catalog, { sortBy: 'highest-protein' }, metrics).map((r) => r.id)).toEqual([
      'r-weissman',
      'r-plain',
      'r-ba',
      'r-babish',
      'r-imported',
    ]);

    expect(queryRecipes(catalog, { sortBy: 'lowest-kcal' }, metrics).map((r) => r.id)).toEqual([
      'r-ba',
      'r-babish',
      'r-plain',
      'r-weissman',
      'r-imported',
    ]);
  });

  it('formats chef attribution badges cleanly without double prefixing', () => {
    expect(formatChefAttribution('Joshua Weissman')).toBe('Inspired by Joshua Weissman');
    expect(formatChefAttribution('Inspired by Bon Appétit')).toBe('Inspired by Bon Appétit');
    expect(formatChefAttribution('  ')).toBeNull();
    expect(formatChefAttribution(undefined)).toBeNull();
  });

  it('scales desktop Engineers Table container width classes by stage count', () => {
    expect(getCfeDesktopMaxWidthClass(0)).toBe('lg:max-w-3xl');
    expect(getCfeDesktopMaxWidthClass(1)).toBe('lg:max-w-3xl');
    expect(getCfeDesktopMaxWidthClass(2)).toBe('lg:max-w-3xl');
    expect(getCfeDesktopMaxWidthClass(3)).toBe('lg:max-w-5xl');
    expect(getCfeDesktopMaxWidthClass(4)).toBe('lg:max-w-6xl');
    expect(getCfeDesktopMaxWidthClass(5)).toBe('lg:max-w-7xl');
    expect(getCfeDesktopMaxWidthClass(8)).toBe('lg:max-w-7xl');
  });

  it('formats estimated kcal labels and surfaces estimated placeholder nutrition warnings on RecipeDetail', () => {
    expect(formatKcalDisplay(450, false)).toBe('450 kcal');
    expect(formatKcalDisplay(450, true)).toBe('~450 kcal (est.)');

    const fallbackItem: IngredientCatalogItem = {
      id: 'custom-miso-tare-11aa',
      name: 'Smoked miso tare',
      aisle: 'Other',
      baseUnit: 'ml',
      gramsPerPiece: 100,
      nutritionPer100: { ...FALLBACK_PLACEHOLDER_NUTRITION },
      allergens: ['soy'],
      nutritionEstimated: true,
    };
    const baseRecipe = buildSeedRecipes('2026-12-06T00:00:00.000Z')[0]!;
    const importedRecipe: Recipe = {
      ...baseRecipe,
      id: 'imported-miso-bowl',
      ingredients: [
        ...baseRecipe.ingredients,
        {
          id: 'ing-est',
          ingredientId: fallbackItem.id,
          name: fallbackItem.name,
          quantity: 30,
          unit: 'ml',
          orderIndex: baseRecipe.ingredients.length,
        },
      ],
    };

    expect(getEstimatedNutritionNames(importedRecipe, [fallbackItem.id])).toEqual([
      'Smoked miso tare',
    ]);
    expect(getEstimatedNutritionNames(importedRecipe, [])).toEqual([]);

    const seedPrices = buildSeedStorePrices('2026-12-06T00:00:00.000Z');
    const htmlWithEstimated = renderToStaticMarkup(
      createElement(RecipeDetail, {
        recipe: importedRecipe,
        defaultServings: 4,
        storeId: 'tesco-ie',
        storeName: 'Tesco Ireland',
        ingredientsCatalog: [...SEED_INGREDIENTS, fallbackItem],
        prices: seedPrices,
        onBack: () => undefined,
        onToggleFavorite: async () => undefined,
        onUpdateSteps: async () => undefined,
      })
    );
    expect(htmlWithEstimated).toContain('data-estimated-nutrition-warning="true"');
    expect(htmlWithEstimated).toContain('estimated placeholder nutrition (Smoked miso tare)');
    expect(htmlWithEstimated).toContain('kcal (est.)');
    expect(htmlWithEstimated).toContain('Est. nutrition');

    const htmlWithVerifiedStoreNutrition = renderToStaticMarkup(
      createElement(RecipeDetail, {
        recipe: importedRecipe,
        defaultServings: 4,
        storeId: 'tesco-ie',
        storeName: 'Tesco Ireland',
        ingredientsCatalog: [...SEED_INGREDIENTS, fallbackItem],
        prices: [
          ...seedPrices,
          {
            storeId: 'tesco-ie',
            ingredientId: fallbackItem.id,
            packSize: 250,
            packUnit: 'ml',
            priceEur: 3.4,
            productName: 'Smoked Miso Tare 250ml',
            nutritionPer100: { kcal: 160, proteinG: 8, carbsG: 18, fatG: 4, fiberG: 2 },
            source: 'live',
            updatedAt: '2026-12-06T00:00:00.000Z',
          },
        ],
        onBack: () => undefined,
        onToggleFavorite: async () => undefined,
        onUpdateSteps: async () => undefined,
      })
    );
    expect(htmlWithVerifiedStoreNutrition).not.toContain('data-estimated-nutrition-warning="true"');
    expect(htmlWithVerifiedStoreNutrition).not.toContain('kcal (est.)');
    expect(htmlWithVerifiedStoreNutrition).not.toContain('Est. nutrition');
  });

  it('flags estimated calories and protein in WeeklyQuizFlow review cards and stage-3 lineup summary', () => {
    const verifiedMetrics: RecipeMetrics = {
      servings: 4,
      totalCostEur: 8,
      costPerServingEur: 2,
      nutritionTotal: { kcal: 2000, proteinG: 120, carbsG: 200, fatG: 60, fiberG: 20 },
      nutritionPerServing: { kcal: 500, proteinG: 30, carbsG: 50, fatG: 15, fiberG: 5 },
      allergens: [],
      missingPriceIngredientIds: [],
      unknownIngredientIds: [],
      estimatedNutritionIngredientIds: [],
    };
    const estimatedMetrics: RecipeMetrics = {
      ...verifiedMetrics,
      nutritionPerServing: { kcal: 420, proteinG: 22, carbsG: 48, fatG: 12, fiberG: 4 },
      estimatedNutritionIngredientIds: ['custom-miso-tare-11aa'],
    };

    const verifiedCardHtml = renderToStaticMarkup(
      createElement(QuizCardNutritionStats, { metrics: verifiedMetrics })
    );
    expect(verifiedCardHtml).toContain('Calories');
    expect(verifiedCardHtml).not.toContain('Calories (est.)');
    expect(verifiedCardHtml).toContain('Protein');
    expect(verifiedCardHtml).not.toContain('Protein (est.)');
    expect(verifiedCardHtml).toContain('30g');

    const estimatedCardHtml = renderToStaticMarkup(
      createElement(QuizCardNutritionStats, { metrics: estimatedMetrics })
    );
    expect(estimatedCardHtml).toContain('Calories (est.)');
    expect(estimatedCardHtml).toContain('~420');
    expect(estimatedCardHtml).toContain('Protein (est.)');
    expect(estimatedCardHtml).toContain('~22g');

    const statsVerified = computeArrangedQuizStats(
      [{ dayIndex: 0, recipeId: 'r-verified', servings: 4, locked: false }],
      { 'r-verified': verifiedMetrics },
      80
    );
    expect(statsVerified.hasEstimatedNutrition).toBe(false);

    const statsWithEstimated = computeArrangedQuizStats(
      [
        { dayIndex: 0, recipeId: 'r-verified', servings: 4, locked: false },
        { dayIndex: 1, recipeId: 'r-estimated', servings: 4, locked: false },
      ],
      { 'r-verified': verifiedMetrics, 'r-estimated': estimatedMetrics },
      80
    );
    expect(statsWithEstimated.hasEstimatedNutrition).toBe(true);
    expect(statsWithEstimated.avgKcal).toBe(460);
    expect(statsWithEstimated.avgProteinG).toBe(26);

    const summaryVerifiedHtml = renderToStaticMarkup(
      createElement(ArrangedNutritionSummary, {
        avgKcal: statsVerified.avgKcal,
        avgProteinG: statsVerified.avgProteinG,
        hasEstimatedNutrition: statsVerified.hasEstimatedNutrition,
      })
    );
    expect(summaryVerifiedHtml).toContain('Avg kcal');
    expect(summaryVerifiedHtml).not.toContain('Avg kcal (est.)');
    expect(summaryVerifiedHtml).toContain('Avg protein');
    expect(summaryVerifiedHtml).not.toContain('Avg protein (est.)');

    const summaryEstimatedHtml = renderToStaticMarkup(
      createElement(ArrangedNutritionSummary, {
        avgKcal: statsWithEstimated.avgKcal,
        avgProteinG: statsWithEstimated.avgProteinG,
        hasEstimatedNutrition: statsWithEstimated.hasEstimatedNutrition,
      })
    );
    expect(summaryEstimatedHtml).toContain('Avg kcal (est.)');
    expect(summaryEstimatedHtml).toContain('~460');
    expect(summaryEstimatedHtml).toContain('Avg protein (est.)');
    expect(summaryEstimatedHtml).toContain('~26g');
    expect(summaryEstimatedHtml).toContain('per serving · est.');
  });
});
