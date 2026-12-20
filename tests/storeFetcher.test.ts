import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { delayMock } = vi.hoisted(() => ({
  delayMock: vi.fn(async (_ms?: number) => undefined),
}));

vi.mock('node:timers/promises', () => ({
  setTimeout: (...args: [number?]) => delayMock(...args),
}));

import {
  DEFAULT_STORE_FETCH_POLITE_DELAY_MS,
  extractWynshopNutrition,
  fetchStoreProductDetail,
  parseAndNormalizePackSize,
  refreshStorePricesLive,
  searchStoreProducts,
} from '../src/server/storeFetcher.js';
import type {
  IngredientCatalogItem,
  NutritionProfile,
  StoreId,
  StorePrice,
} from '../src/shared/types.js';

const ONION_ING: IngredientCatalogItem = {
  id: 'onion',
  name: 'Brown onions',
  aisle: 'Produce',
  baseUnit: 'pcs',
  gramsPerPiece: 150,
  nutritionPer100: { kcal: 40, proteinG: 1.1, carbsG: 9.3, fatG: 0.1, fiberG: 1.7 },
  allergens: [],
};

const GARLIC_ING: IngredientCatalogItem = {
  id: 'garlic',
  name: 'Garlic bulbs',
  aisle: 'Produce',
  baseUnit: 'pcs',
  gramsPerPiece: 5,
  nutritionPer100: { kcal: 149, proteinG: 6.4, carbsG: 33, fatG: 0.5, fiberG: 2.1 },
  allergens: [],
};

const STOCK_ING: IngredientCatalogItem = {
  id: 'chicken-stock',
  name: 'Chicken stock pots/cubes',
  aisle: 'Pantry & Tins',
  baseUnit: 'ml',
  gramsPerPiece: 500,
  nutritionPer100: { kcal: 8, proteinG: 0.5, carbsG: 1, fatG: 0.2, fiberG: 0 },
  allergens: [],
};

const CHICKEN_ING: IngredientCatalogItem = {
  id: 'chicken-breast',
  name: 'Chicken breast',
  aisle: 'Meat & Fish',
  baseUnit: 'g',
  gramsPerPiece: 170,
  nutritionPer100: { kcal: 110, proteinG: 23, carbsG: 0, fatG: 1.4, fiberG: 0 },
  allergens: [],
};

const PASTA_ING: IngredientCatalogItem = {
  id: 'penne-pasta',
  name: 'Penne pasta',
  aisle: 'Pantry & Tins',
  baseUnit: 'g',
  gramsPerPiece: 100,
  nutritionPer100: { kcal: 350, proteinG: 12, carbsG: 72, fatG: 1.5, fiberG: 3 },
  allergens: ['gluten'],
};

const CARROT_ING: IngredientCatalogItem = {
  id: 'carrot',
  name: 'Carrots',
  aisle: 'Produce',
  baseUnit: 'g',
  gramsPerPiece: 80,
  nutritionPer100: { kcal: 41, proteinG: 0.9, carbsG: 9.6, fatG: 0.2, fiberG: 2.8 },
  allergens: [],
};

const BROCCOLI_ING: IngredientCatalogItem = {
  id: 'broccoli',
  name: 'Broccoli',
  aisle: 'Produce',
  baseUnit: 'g',
  gramsPerPiece: 300,
  nutritionPer100: { kcal: 34, proteinG: 2.8, carbsG: 6.6, fatG: 0.4, fiberG: 2.6 },
  allergens: [],
};

const CUSTOM_ING: IngredientCatalogItem = {
  id: 'custom-pesto',
  name: 'Homemade basil pesto',
  aisle: 'Spices & Oils',
  baseUnit: 'g',
  gramsPerPiece: 100,
  nutritionPer100: { kcal: 420, proteinG: 5, carbsG: 6, fatG: 42, fiberG: 2 },
  allergens: ['nuts', 'dairy'],
};

function makeLocalPrice(
  storeId: StoreId,
  ingredientId: string,
  overrides: Partial<StorePrice> = {}
): StorePrice {
  return {
    storeId,
    ingredientId,
    packSize: 500,
    packUnit: 'g',
    priceEur: 3.99,
    productName: `Local ${ingredientId}`,
    source: 'local',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeExistingPrices(
  storeId: StoreId,
  ingredients: IngredientCatalogItem[]
): Map<string, StorePrice> {
  const map = new Map<string, StorePrice>();
  for (const ing of ingredients) {
    map.set(`${storeId}:${ing.id}`, makeLocalPrice(storeId, ing.id));
  }
  return map;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function htmlResponse(body: string, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(body, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', ...headers },
  });
}

describe('storeFetcher Wynshop helpers', () => {
  it('extracts per-100g nutrition from Dunnes/SuperValu nutritionProfiles', () => {
    const nutr = extractWynshopNutrition({
      'per 100g': {
        Energy: { size: 459, unit: 'kilojoule', abbreviation: 'kJ' },
        Calories: { size: 108, unit: 'kilocalorie', abbreviation: 'kcal' },
        'Total Fat': { size: 1.4, unit: 'gram', abbreviation: 'g' },
        Carbohydrate: { size: 0.5, unit: 'gram', abbreviation: 'g' },
        Fibre: { size: 0.5, unit: 'gram', abbreviation: 'g' },
        Protein: { size: 23, unit: 'gram', abbreviation: 'g' },
      },
    });
    expect(nutr).toEqual({
      kcal: 108,
      proteinG: 23,
      carbsG: 0.5,
      fatG: 1.4,
      fiberG: 0.5,
    });
  });

  it('falls back to per 100g cooked when per 100g is empty', () => {
    const nutr = extractWynshopNutrition({
      'per 100g': {},
      'per 100g cooked': {
        Calories: { size: 142, unit: 'kilocalorie', abbreviation: 'kcal' },
        Protein: { size: 31, unit: 'gram', abbreviation: 'g' },
        Carbohydrate: { size: 0, unit: 'gram', abbreviation: 'g' },
        'Total Fat': { size: 2, unit: 'gram', abbreviation: 'g' },
      },
    });
    expect(nutr).toEqual({
      kcal: 142,
      proteinG: 31,
      carbsG: 0,
      fatG: 2,
      fiberG: 0,
    });
  });

  it('converts 1kg bag of onions into pcs using gramsPerPiece', () => {
    const res = parseAndNormalizePackSize(
      'Dunnes Stores Brown Onions 1kg',
      { abbreviation: 'kg', size: 1 },
      ONION_ING
    );
    expect(res.packUnit).toBe('pcs');
    expect(res.packSize).toBe(7);
  });

  it('converts garlic 3-pack bulbs into cloves', () => {
    const res = parseAndNormalizePackSize(
      'Dunnes Stores Garlic 3 Pack',
      { abbreviation: 'ea', size: 3 },
      GARLIC_ING
    );
    expect(res.packUnit).toBe('pcs');
    expect(res.packSize).toBe(24);
  });

  it('converts 8-pack stock cubes into ml', () => {
    const res = parseAndNormalizePackSize(
      'Knorr Chicken Stock Cubes 8 Pack',
      { abbreviation: 'g', size: 80 },
      STOCK_ING
    );
    expect(res.packUnit).toBe('ml');
    expect(res.packSize).toBe(4000);
  });
});

describe('storeFetcher mocked HTTP search, detail, and refresh loops', () => {
  beforeEach(() => {
    delayMock.mockClear();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        throw new Error(`Unexpected live fetch in unit test: ${String(input)}`);
      })
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('searchStoreProducts', () => {
    it('ranks Dunnes staple candidates above non-staple penalties and filters invalid items', async () => {
      const mockFetch = vi.fn(async () =>
        jsonResponse({
          items: [
            {
              sku: 'dn-goujons',
              name: 'Dunnes Stores Breaded Chicken Breast Goujons 400g',
              brand: 'Dunnes Stores',
              priceNumeric: 3.5,
              available: true,
              unitOfSize: { abbreviation: 'g', size: 400 },
              categories: [{ category: 'Ready Meals', categoryBreadcrumb: 'Chilled > Ready Meals' }],
            },
            {
              sku: 'dn-soup',
              name: 'Cream of Chicken Breast Soup 400g',
              brand: 'Cully & Sully',
              priceNumeric: 2.2,
              available: true,
              unitOfSize: { abbreviation: 'g', size: 400 },
            },
            {
              sku: 'dn-unavailable',
              name: 'Dunnes Stores Irish Chicken Breast Fillets 500g',
              priceNumeric: 5.0,
              available: false,
              unitOfSize: { abbreviation: 'g', size: 500 },
              categories: [{ category: 'Poultry', categoryBreadcrumb: 'Meat & Poultry > Chicken' }],
            },
            {
              sku: '',
              name: 'Missing SKU Chicken Breast 500g',
              priceNumeric: 4.0,
            },
            {
              sku: 'dn-zero-price',
              name: 'Zero Price Chicken Breast 500g',
              priceNumeric: 0,
            },
            {
              sku: 'dn-staple',
              name: 'Dunnes Stores Irish Chicken Breast Fillets 500g',
              brand: '',
              priceNumeric: 5.49,
              pricePerUnit: '€10.98/kg',
              available: true,
              unitOfSize: { abbreviation: 'g', size: 500 },
              image: { cell: 'https://cdn.example.com/dn-staple.jpg' },
              categories: [{ category: 'Poultry', categoryBreadcrumb: 'Meat & Poultry > Chicken' }],
            },
          ],
        })
      );
      vi.stubGlobal('fetch', mockFetch);

      const candidates = await searchStoreProducts(
        'dunnes',
        'irish chicken breast fillets',
        CHICKEN_ING,
        10
      );

      expect(mockFetch).toHaveBeenCalledTimes(1);
      const [requestedUrl, init] = mockFetch.mock.calls[0] as unknown as [string, RequestInit];
      expect(requestedUrl).toBe(
        'https://storefrontgateway.dunnesstoresgrocery.com/api/stores/258/search?q=irish%20chicken%20breast%20fillets&take=10'
      );
      expect(init.method).toBe('GET');
      expect(init.signal).toBeInstanceOf(AbortSignal);

      expect(candidates.map((c) => c.sku)).toEqual([
        'dn-staple',
        'dn-soup',
        'dn-goujons',
        'dn-unavailable',
      ]);
      expect(candidates[0]).toEqual({
        storeId: 'dunnes',
        sku: 'dn-staple',
        name: 'Dunnes Stores Irish Chicken Breast Fillets 500g',
        brand: 'Dunnes Stores',
        priceEur: 5.49,
        pricePerUnit: '€10.98/kg',
        packSize: 500,
        packUnit: 'g',
        rawSizeLabel: '500g',
        imageUrl: 'https://cdn.example.com/dn-staple.jpg',
        productUrl: 'https://www.dunnesstoresgrocery.com/sm/delivery/rsid/258/product/-id-dn-staple',
      });
    });

    it('parses SuperValu search responses, clamps take, and ranks staple pasta first', async () => {
      const mockFetch = vi.fn(async () =>
        jsonResponse({
          items: [
            {
              sku: 'sv-bake',
              name: 'SuperValu Penne Pasta Bake Ready Meal 400g',
              priceNumeric: 4.0,
              available: true,
              unitOfSize: { abbreviation: 'g', size: 400 },
              categories: [{ categoryBreadcrumb: 'Chilled > Ready Meals' }],
            },
            {
              sku: 'sv-staple',
              name: 'SuperValu Penne Pasta 500g',
              priceNumeric: 1.246,
              pricePerUnit: '€2.50/kg',
              available: true,
              unitOfSize: { abbreviation: 'g', size: 500 },
              image: { default: 'https://cdn.example.com/sv-pasta.jpg' },
              categories: [{ category: 'Pasta', categoryBreadcrumb: 'Food Cupboard > Pasta & Rice' }],
            },
          ],
        })
      );
      vi.stubGlobal('fetch', mockFetch);

      const candidates = await searchStoreProducts('supervalu', 'penne pasta 500g', PASTA_ING, 50);

      expect(mockFetch).toHaveBeenCalledTimes(1);
      const [requestedUrl] = mockFetch.mock.calls[0] as unknown as [string];
      expect(requestedUrl).toBe(
        'https://storefrontgateway.supervalu.ie/api/stores/5550/search?q=penne%20pasta%20500g&take=20'
      );

      expect(candidates.map((c) => c.sku)).toEqual(['sv-staple', 'sv-bake']);
      expect(candidates[0]).toEqual({
        storeId: 'supervalu',
        sku: 'sv-staple',
        name: 'SuperValu Penne Pasta 500g',
        brand: 'SuperValu',
        priceEur: 1.25,
        pricePerUnit: '€2.50/kg',
        packSize: 500,
        packUnit: 'g',
        rawSizeLabel: '500g',
        imageUrl: 'https://cdn.example.com/sv-pasta.jpg',
        productUrl: 'https://shop.supervalu.ie/sm/delivery/rsid/5550/product/-id-sv-staple',
      });
    });

    it('returns empty array with zero fetch calls for non-Wynshop stores', async () => {
      const mockFetch = vi.fn();
      vi.stubGlobal('fetch', mockFetch);

      expect(await searchStoreProducts('tesco-ie', 'chicken')).toEqual([]);
      expect(await searchStoreProducts('aldi-ie', 'chicken')).toEqual([]);
      expect(await searchStoreProducts('lidl-ie', 'chicken')).toEqual([]);
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('returns empty array on HTTP 403, HTTP 429, timeout, and malformed JSON', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => new Response('Forbidden', { status: 403 })));
      expect(await searchStoreProducts('dunnes', 'chicken')).toEqual([]);

      vi.stubGlobal('fetch', vi.fn(async () => new Response('Too Many Requests', { status: 429 })));
      expect(await searchStoreProducts('supervalu', 'chicken')).toEqual([]);

      vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
          throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
        })
      );
      expect(await searchStoreProducts('dunnes', 'chicken')).toEqual([]);

      vi.stubGlobal('fetch', vi.fn(async () => htmlResponse('<html>Access Denied</html>', 200)));
      expect(await searchStoreProducts('supervalu', 'chicken')).toEqual([]);
    });
  });

  describe('fetchStoreProductDetail', () => {
    it('parses Dunnes product detail including nutrition profile', async () => {
      const mockFetch = vi.fn(async () =>
        jsonResponse({
          sku: 'dn-100',
          name: 'Dunnes Stores Irish Chicken Breast Fillets 500g',
          brand: 'Dunnes Stores',
          price: '€5.49',
          unitPrice: '€10.98/kg',
          unitsOfSize: { abbreviation: 'g', size: 500 },
          primaryImage: { cell: 'https://cdn.example.com/dn-100-detail.jpg' },
          nutritionProfiles: {
            'per 100g': {
              Calories: { size: 112, unit: 'kilocalorie', abbreviation: 'kcal' },
              Protein: { size: 23.4, unit: 'gram', abbreviation: 'g' },
              Carbohydrate: { size: 0.2, unit: 'gram', abbreviation: 'g' },
              'Total Fat': { size: 1.5, unit: 'gram', abbreviation: 'g' },
              Fibre: { size: 0, unit: 'gram', abbreviation: 'g' },
            },
          },
        })
      );
      vi.stubGlobal('fetch', mockFetch);

      const detail = await fetchStoreProductDetail('dunnes', 'dn-100', CHICKEN_ING);

      expect(mockFetch).toHaveBeenCalledTimes(1);
      const [requestedUrl] = mockFetch.mock.calls[0] as unknown as [string];
      expect(requestedUrl).toBe(
        'https://storefrontgateway.dunnesstoresgrocery.com/api/stores/258/products/dn-100'
      );
      expect(detail).toEqual({
        storeId: 'dunnes',
        sku: 'dn-100',
        name: 'Dunnes Stores Irish Chicken Breast Fillets 500g',
        brand: 'Dunnes Stores',
        priceEur: 5.49,
        pricePerUnit: '€10.98/kg',
        packSize: 500,
        packUnit: 'g',
        rawSizeLabel: '500g',
        imageUrl: 'https://cdn.example.com/dn-100-detail.jpg',
        productUrl: 'https://www.dunnesstoresgrocery.com/sm/delivery/rsid/258/product/-id-dn-100',
        nutritionPer100: {
          kcal: 112,
          proteinG: 23.4,
          carbsG: 0.2,
          fatG: 1.5,
          fiberG: 0,
        },
      });
    });

    it('parses SuperValu product detail with encoded SKU, fallback brand, and kJ nutrition conversion', async () => {
      const mockFetch = vi.fn(async () =>
        jsonResponse({
          name: 'SuperValu Brown Onions 1kg',
          brand: '',
          price: '€1.49',
          unitPrice: '€1.49/kg',
          unitsOfSize: { abbreviation: 'kg', size: 1 },
          primaryImage: { default: 'https://cdn.example.com/sv-onion.jpg' },
          nutritionProfiles: {
            'per 100g': {
              Energy: { size: 167.36, unit: 'kilojoule', abbreviation: 'kJ' },
              Protein: { size: 1.2, unit: 'gram', abbreviation: 'g' },
              Carbohydrate: { size: 9.1, unit: 'gram', abbreviation: 'g' },
              Fat: { size: 0.1, unit: 'gram', abbreviation: 'g' },
            },
          },
        })
      );
      vi.stubGlobal('fetch', mockFetch);

      const detail = await fetchStoreProductDetail('supervalu', 'sv/onion 1', ONION_ING);

      expect(mockFetch).toHaveBeenCalledTimes(1);
      const [requestedUrl] = mockFetch.mock.calls[0] as unknown as [string];
      expect(requestedUrl).toBe(
        'https://storefrontgateway.supervalu.ie/api/stores/5550/products/sv%2Fonion%201'
      );
      expect(detail).toEqual({
        storeId: 'supervalu',
        sku: 'sv/onion 1',
        name: 'SuperValu Brown Onions 1kg',
        brand: 'SuperValu',
        priceEur: 1.49,
        pricePerUnit: '€1.49/kg',
        packSize: 7,
        packUnit: 'pcs',
        rawSizeLabel: '1kg',
        imageUrl: 'https://cdn.example.com/sv-onion.jpg',
        productUrl: 'https://shop.supervalu.ie/sm/delivery/rsid/5550/product/-id-sv%2Fonion%201',
        nutritionPer100: {
          kcal: 40,
          proteinG: 1.2,
          carbsG: 9.1,
          fatG: 0.1,
          fiberG: 0,
        },
      });
    });

    it('returns null with zero fetch calls for unsupported stores or empty SKU', async () => {
      const mockFetch = vi.fn();
      vi.stubGlobal('fetch', mockFetch);

      expect(await fetchStoreProductDetail('aldi-ie', 'sku-1')).toBeNull();
      expect(await fetchStoreProductDetail('tesco-ie', 'sku-1')).toBeNull();
      expect(await fetchStoreProductDetail('dunnes', '')).toBeNull();
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('returns null cleanly on non-OK HTTP, invalid JSON, timeout, or missing price/name', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => new Response('Not Found', { status: 404 })));
      expect(await fetchStoreProductDetail('dunnes', 'dn-missing')).toBeNull();

      vi.stubGlobal('fetch', vi.fn(async () => htmlResponse('<html>Blocked</html>', 200)));
      expect(await fetchStoreProductDetail('supervalu', 'sv-bad-json')).toBeNull();

      vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
          throw new DOMException('Timed out', 'TimeoutError');
        })
      );
      expect(await fetchStoreProductDetail('dunnes', 'dn-timeout')).toBeNull();

      vi.stubGlobal(
        'fetch',
        vi.fn(async () => jsonResponse({ sku: 'dn-noprice', name: 'Chicken', price: 'N/A' }))
      );
      expect(await fetchStoreProductDetail('dunnes', 'dn-noprice')).toBeNull();
    });
  });

  describe('refreshStorePricesLive', () => {
    it.each(['aldi-ie', 'lidl-ie'] as const)(
      'returns local_only_store immediately with zero outbound requests for %s',
      async (storeId) => {
        const mockFetch = vi.fn();
        vi.stubGlobal('fetch', mockFetch);

        const ingredients = [CHICKEN_ING, ONION_ING, PASTA_ING];
        const existingPrices = makeExistingPrices(storeId, ingredients);
        const initialSnapshot = Array.from(existingPrices.entries()).map(([k, v]) => [k, { ...v }]);
        const onUpdate = vi.fn();
        const onNutrition = vi.fn();

        const result = await refreshStorePricesLive(
          storeId,
          ingredients,
          existingPrices,
          onUpdate,
          100,
          onNutrition
        );

        expect(mockFetch).not.toHaveBeenCalled();
        expect(onUpdate).not.toHaveBeenCalled();
        expect(onNutrition).not.toHaveBeenCalled();
        expect(result.status).toBe('local_only_store');
        expect(result.storeId).toBe(storeId);
        expect(result.attempted).toBe(0);
        expect(result.updatedLive).toBe(0);
        expect(result.nutritionUpdated).toBe(0);
        expect(result.fallbackLocal).toBe(ingredients.length);
        expect(Array.from(existingPrices.entries())).toEqual(initialSnapshot);
      }
    );

    it('updates live prices and nutrition for Dunnes while skipping custom-* ingredients', async () => {
      const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/search?q=irish%20chicken%20breast%20fillets')) {
          return jsonResponse({
            items: [
              {
                sku: 'dn-goujons',
                name: 'Breaded Chicken Breast Goujons 400g',
                priceNumeric: 3.5,
                available: true,
                unitOfSize: { abbreviation: 'g', size: 400 },
              },
              {
                sku: 'dn-chicken',
                name: 'Dunnes Stores Irish Chicken Breast Fillets 500g',
                brand: 'Dunnes Stores',
                priceNumeric: 5.49,
                pricePerUnit: '€10.98/kg',
                available: true,
                unitOfSize: { abbreviation: 'g', size: 500 },
                image: { cell: 'https://cdn.example.com/dn-chicken.jpg' },
                categories: [{ category: 'Poultry', categoryBreadcrumb: 'Meat & Poultry > Chicken' }],
              },
            ],
          });
        }
        if (url.endsWith('/products/dn-chicken')) {
          return jsonResponse({
            sku: 'dn-chicken',
            name: 'Dunnes Stores Irish Chicken Breast Fillets 500g',
            brand: 'Dunnes Stores',
            price: '€5.25',
            unitPrice: '€10.50/kg',
            unitsOfSize: { abbreviation: 'g', size: 500 },
            primaryImage: { cell: 'https://cdn.example.com/dn-chicken-detail.jpg' },
            nutritionProfiles: {
              'per 100g': {
                Calories: { size: 115, unit: 'kilocalorie', abbreviation: 'kcal' },
                Protein: { size: 24, unit: 'gram', abbreviation: 'g' },
                Carbohydrate: { size: 0, unit: 'gram', abbreviation: 'g' },
                'Total Fat': { size: 1.3, unit: 'gram', abbreviation: 'g' },
              },
            },
          });
        }
        if (url.includes('/search?q=brown%20onions%201kg')) {
          return jsonResponse({
            items: [
              {
                sku: 'dn-onion',
                name: 'Dunnes Stores Brown Onions 1kg',
                brand: 'Dunnes Stores',
                priceNumeric: 1.29,
                available: true,
                unitOfSize: { abbreviation: 'kg', size: 1 },
              },
            ],
          });
        }
        if (url.endsWith('/products/dn-onion')) {
          return new Response('Internal Server Error', { status: 500 });
        }
        throw new Error(`Unexpected URL: ${url}`);
      });
      vi.stubGlobal('fetch', mockFetch);

      const updates: StorePrice[] = [];
      const nutritionUpdates: Array<{ id: string; nutrition: NutritionProfile }> = [];
      const ingredients = [CHICKEN_ING, ONION_ING, CUSTOM_ING];
      const existingPrices = makeExistingPrices('dunnes', ingredients);

      const result = await refreshStorePricesLive(
        'dunnes',
        ingredients,
        existingPrices,
        (price) => updates.push(price),
        100,
        (ing, nutrition) => nutritionUpdates.push({ id: ing.id, nutrition })
      );

      expect(result.status).toBe('live_updated');
      expect(result.attempted).toBe(2);
      expect(result.updatedLive).toBe(2);
      expect(result.nutritionUpdated).toBe(1);
      expect(result.fallbackLocal).toBe(0);

      expect(mockFetch).toHaveBeenCalledTimes(4);
      const chickenUpdate = updates.find((u) => u.ingredientId === 'chicken-breast');
      expect(chickenUpdate).toMatchObject({
        storeId: 'dunnes',
        ingredientId: 'chicken-breast',
        sku: 'dn-chicken',
        priceEur: 5.25,
        packSize: 500,
        packUnit: 'g',
        source: 'live',
        nutritionPer100: { kcal: 115, proteinG: 24, carbsG: 0, fatG: 1.3, fiberG: 0 },
      });

      const onionUpdate = updates.find((u) => u.ingredientId === 'onion');
      expect(onionUpdate).toMatchObject({
        storeId: 'dunnes',
        ingredientId: 'onion',
        sku: 'dn-onion',
        priceEur: 1.29,
        packSize: 7,
        packUnit: 'pcs',
        source: 'live',
      });
      expect(updates.some((u) => u.ingredientId === 'custom-pesto')).toBe(false);
      expect(nutritionUpdates).toEqual([
        {
          id: 'chicken-breast',
          nutrition: { kcal: 115, proteinG: 24, carbsG: 0, fatG: 1.3, fiberG: 0 },
        },
      ]);
    });

    it('processes SuperValu refreshes across concurrency batches of 4', async () => {
      const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/search?')) {
          const parsed = new URL(url);
          const q = parsed.searchParams.get('q') ?? 'item';
          const sku = `sv-${q.replace(/\s+/g, '-')}`;
          return jsonResponse({
            items: [
              {
                sku,
                name: `SuperValu ${q} 500g`,
                priceNumeric: 2.5,
                available: true,
                unitOfSize: { abbreviation: 'g', size: 500 },
              },
            ],
          });
        }
        return new Response('Not Found', { status: 404 });
      });
      vi.stubGlobal('fetch', mockFetch);

      const fiveIngredients = [CHICKEN_ING, ONION_ING, PASTA_ING, CARROT_ING, BROCCOLI_ING];
      const existingPrices = makeExistingPrices('supervalu', fiveIngredients);
      const updates: StorePrice[] = [];

      const result = await refreshStorePricesLive(
        'supervalu',
        fiveIngredients,
        existingPrices,
        (price) => updates.push(price)
      );

      expect(result.status).toBe('live_updated');
      expect(result.attempted).toBe(5);
      expect(result.updatedLive).toBe(5);
      expect(result.fallbackLocal).toBe(0);
      expect(updates).toHaveLength(5);
      expect(DEFAULT_STORE_FETCH_POLITE_DELAY_MS).toBe(100);
      expect(delayMock).toHaveBeenCalledTimes(1);
      expect(delayMock).toHaveBeenCalledWith(100);
    });

    it('honours politeDelayMs override and preserves the 100ms default when omitted or invalid', async () => {
      const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/search?')) {
          const parsed = new URL(url);
          const q = parsed.searchParams.get('q') ?? 'item';
          const sku = `dn-${q.replace(/\s+/g, '-')}`;
          return jsonResponse({
            items: [
              {
                sku,
                name: `Dunnes ${q} 500g`,
                priceNumeric: 2.5,
                available: true,
                unitOfSize: { abbreviation: 'g', size: 500 },
              },
            ],
          });
        }
        return new Response('Not Found', { status: 404 });
      });
      vi.stubGlobal('fetch', mockFetch);

      const fiveIngredients = [CHICKEN_ING, ONION_ING, PASTA_ING, CARROT_ING, BROCCOLI_ING];
      const existingPrices = makeExistingPrices('dunnes', fiveIngredients);

      delayMock.mockClear();
      await refreshStorePricesLive('dunnes', fiveIngredients, existingPrices, vi.fn());
      expect(delayMock).toHaveBeenCalledTimes(1);
      expect(delayMock).toHaveBeenCalledWith(100);

      delayMock.mockClear();
      await refreshStorePricesLive('dunnes', fiveIngredients, existingPrices, vi.fn(), 100, undefined, {
        offlineMode: false,
      });
      expect(delayMock).toHaveBeenCalledTimes(1);
      expect(delayMock).toHaveBeenCalledWith(100);

      delayMock.mockClear();
      await refreshStorePricesLive('dunnes', fiveIngredients, existingPrices, vi.fn(), 100, undefined, {
        politeDelayMs: 0,
      });
      expect(delayMock).not.toHaveBeenCalled();

      delayMock.mockClear();
      await refreshStorePricesLive('dunnes', fiveIngredients, existingPrices, vi.fn(), 100, undefined, {
        politeDelayMs: 25,
      });
      expect(delayMock).toHaveBeenCalledTimes(1);
      expect(delayMock).toHaveBeenCalledWith(25);

      for (const invalidDelay of [-10, Number.NaN, Number.POSITIVE_INFINITY]) {
        delayMock.mockClear();
        await refreshStorePricesLive(
          'dunnes',
          fiveIngredients,
          existingPrices,
          vi.fn(),
          100,
          undefined,
          { politeDelayMs: invalidDelay }
        );
        expect(delayMock).toHaveBeenCalledTimes(1);
        expect(delayMock).toHaveBeenCalledWith(100);
      }
    });

    it.each([
      {
        label: 'HTTP 403 bot challenge',
        storeId: 'dunnes' as const,
        handler: async () => new Response('Forbidden', { status: 403 }),
      },
      {
        label: 'HTTP 429 rate limit',
        storeId: 'supervalu' as const,
        handler: async () => new Response('Too Many Requests', { status: 429 }),
      },
      {
        label: 'network timeout',
        storeId: 'dunnes' as const,
        handler: async () => {
          throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
        },
      },
      {
        label: 'invalid JSON payload',
        storeId: 'supervalu' as const,
        handler: async () => htmlResponse('<html>Just a moment...</html>', 200),
      },
    ])(
      'falls back cleanly to local prices for Wynshop on $label without clobbering existing prices',
      async ({ storeId, handler }) => {
        const mockFetch = vi.fn(handler);
        vi.stubGlobal('fetch', mockFetch);

        const ingredients = [CHICKEN_ING, ONION_ING];
        const existingPrices = new Map<string, StorePrice>([
          [
            `${storeId}:chicken-breast`,
            makeLocalPrice(storeId, 'chicken-breast', {
              priceEur: 4.85,
              productName: 'User Edited Chicken',
              source: 'local',
            }),
          ],
          [
            `${storeId}:onion`,
            makeLocalPrice(storeId, 'onion', {
              priceEur: 1.15,
              productName: 'Cached Onions',
              source: 'cached',
            }),
          ],
        ]);
        const beforeSnapshot = Array.from(existingPrices.entries()).map(([k, v]) => [k, { ...v }]);
        const onUpdate = vi.fn();
        const onNutrition = vi.fn();

        const result = await refreshStorePricesLive(
          storeId,
          ingredients,
          existingPrices,
          onUpdate,
          100,
          onNutrition
        );

        expect(result.status).toBe('fallback_local');
        expect(result.attempted).toBe(2);
        expect(result.updatedLive).toBe(0);
        expect(result.nutritionUpdated).toBe(0);
        expect(result.fallbackLocal).toBe(ingredients.length);
        expect(onUpdate).not.toHaveBeenCalled();
        expect(onNutrition).not.toHaveBeenCalled();
        expect(Array.from(existingPrices.entries())).toEqual(beforeSnapshot);
      }
    );

    it('extracts Tesco Ireland live prices from JSON-LD and inline EUR HTML fallback', async () => {
      const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('irish%20chicken%20breast%20fillets')) {
          return htmlResponse(
            '<html><head><script type="application/ld+json">{"@type":"Product","offers":{"price":"4.75","priceCurrency":"EUR"}}</script></head><body></body></html>'
          );
        }
        if (url.includes('penne%20pasta%20500g')) {
          return htmlResponse(
            '<html><head><script type="application/ld+json">{broken json</script></head><body><span class="price">€1.35</span></body></html>'
          );
        }
        return htmlResponse('<html><body>No price listed</body></html>');
      });
      vi.stubGlobal('fetch', mockFetch);

      const ingredients = [CHICKEN_ING, PASTA_ING, ONION_ING, CUSTOM_ING];
      const existingPrices = new Map<string, StorePrice>([
        [
          'tesco-ie:chicken-breast',
          makeLocalPrice('tesco-ie', 'chicken-breast', {
            packSize: 500,
            packUnit: 'g',
            priceEur: 5.5,
            productName: 'Tesco Irish Chicken Fillets',
          }),
        ],
        [
          'tesco-ie:penne-pasta',
          makeLocalPrice('tesco-ie', 'penne-pasta', {
            packSize: 500,
            packUnit: 'g',
            priceEur: 1.5,
            productName: 'Tesco Penne Pasta',
          }),
        ],
        [
          'tesco-ie:onion',
          makeLocalPrice('tesco-ie', 'onion', {
            packSize: 7,
            packUnit: 'pcs',
            priceEur: 1.2,
            productName: 'Tesco Brown Onions',
          }),
        ],
      ]);
      const updates: StorePrice[] = [];

      const result = await refreshStorePricesLive(
        'tesco-ie',
        ingredients,
        existingPrices,
        (price) => updates.push(price)
      );

      expect(mockFetch).toHaveBeenCalledTimes(3);
      const [, firstInit] = mockFetch.mock.calls[0] as unknown as [string, RequestInit];
      expect(firstInit.redirect).toBe('manual');
      expect(firstInit.signal).toBeInstanceOf(AbortSignal);

      expect(result.status).toBe('live_updated');
      expect(result.attempted).toBe(3);
      expect(result.updatedLive).toBe(2);
      expect(result.nutritionUpdated).toBe(0);
      expect(result.fallbackLocal).toBe(1);

      expect(updates).toHaveLength(2);
      expect(updates[0]).toMatchObject({
        storeId: 'tesco-ie',
        ingredientId: 'chicken-breast',
        packSize: 500,
        packUnit: 'g',
        priceEur: 4.75,
        productName: 'Tesco Irish Chicken Fillets',
        productUrl:
          'https://www.tesco.ie/groceries/en-IE/search?query=irish%20chicken%20breast%20fillets',
        source: 'live',
      });
      expect(updates[1]).toMatchObject({
        storeId: 'tesco-ie',
        ingredientId: 'penne-pasta',
        packSize: 500,
        packUnit: 'g',
        priceEur: 1.35,
        productName: 'Tesco Penne Pasta',
        productUrl: 'https://www.tesco.ie/groceries/en-IE/search?query=penne%20pasta%20500g',
        source: 'live',
      });
    });

    it('skips Tesco HTML update when no existing local price entry exists for an ingredient', async () => {
      const mockFetch = vi.fn(async () =>
        htmlResponse('<html><body><span class="price">€3.25</span></body></html>')
      );
      vi.stubGlobal('fetch', mockFetch);

      const onUpdate = vi.fn();
      const result = await refreshStorePricesLive(
        'tesco-ie',
        [CHICKEN_ING],
        new Map<string, StorePrice>(),
        onUpdate
      );

      expect(onUpdate).not.toHaveBeenCalled();
      expect(result.status).toBe('fallback_local');
      expect(result.updatedLive).toBe(0);
    });

    it.each([
      {
        label: 'HTTP 403 bot challenge',
        expectedMessage: 'HTTP 403',
        handler: async () => new Response('Forbidden', { status: 403 }),
      },
      {
        label: 'HTTP 429 rate limit',
        expectedMessage: 'HTTP 429',
        handler: async () => new Response('Too Many Requests', { status: 429 }),
      },
      {
        label: 'anti-bot CAPTCHA HTML page',
        expectedMessage: 'anti-bot challenge detected',
        handler: async () =>
          htmlResponse('<html><body><div class="cf-turnstile">Verify you are human</div></body></html>'),
      },
      {
        label: 'network timeout',
        expectedMessage: 'network timeout or unreachable',
        handler: async () => {
          throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
        },
      },
    ])(
      'short-circuits Tesco HTML refresh on $label and preserves existing local prices',
      async ({ expectedMessage, handler }) => {
        const mockFetch = vi.fn(handler);
        vi.stubGlobal('fetch', mockFetch);

        const ingredients = [CHICKEN_ING, PASTA_ING, ONION_ING];
        const existingPrices = makeExistingPrices('tesco-ie', ingredients);
        const beforeSnapshot = Array.from(existingPrices.entries()).map(([k, v]) => [k, { ...v }]);
        const onUpdate = vi.fn();

        const result = await refreshStorePricesLive(
          'tesco-ie',
          ingredients,
          existingPrices,
          onUpdate
        );

        expect(mockFetch).toHaveBeenCalledTimes(1);
        expect(onUpdate).not.toHaveBeenCalled();
        expect(result.status).toBe('fallback_local');
        expect(result.attempted).toBe(3);
        expect(result.updatedLive).toBe(0);
        expect(result.fallbackLocal).toBe(3);
        expect(result.message).toContain(expectedMessage);
        expect(Array.from(existingPrices.entries())).toEqual(beforeSnapshot);
      }
    );

    it('skips oversized Tesco HTML responses and falls back cleanly when no price is found', async () => {
      const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('irish%20chicken%20breast%20fillets')) {
          return htmlResponse('<span>€4.99</span>', 200, { 'content-length': '3000000' });
        }
        return htmlResponse('<html><body>No price available</body></html>', 200);
      });
      vi.stubGlobal('fetch', mockFetch);

      const ingredients = [CHICKEN_ING, PASTA_ING];
      const existingPrices = makeExistingPrices('tesco-ie', ingredients);
      const onUpdate = vi.fn();

      const result = await refreshStorePricesLive(
        'tesco-ie',
        ingredients,
        existingPrices,
        onUpdate
      );

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(onUpdate).not.toHaveBeenCalled();
      expect(result.status).toBe('fallback_local');
      expect(result.message).toContain('no structured price found');
    });

    it('caps Tesco HTML refresh sample at 6 ingredients and stops on mid-loop 429 without clobbering remaining prices', async () => {
      const eightIngredients: IngredientCatalogItem[] = [
        CHICKEN_ING,
        PASTA_ING,
        ONION_ING,
        GARLIC_ING,
        STOCK_ING,
        CARROT_ING,
        BROCCOLI_ING,
        {
          ...CARROT_ING,
          id: 'potatoes',
          name: 'Potatoes',
        },
      ];

      const capMock = vi.fn(async () => htmlResponse('<html><body>No price</body></html>', 200));
      vi.stubGlobal('fetch', capMock);
      const capResult = await refreshStorePricesLive(
        'tesco-ie',
        eightIngredients,
        makeExistingPrices('tesco-ie', eightIngredients),
        vi.fn()
      );
      expect(capMock).toHaveBeenCalledTimes(6);
      expect(capResult.attempted).toBe(6);
      expect(capResult.status).toBe('fallback_local');

      let callCount = 0;
      const partialMock = vi.fn(async () => {
        callCount++;
        if (callCount === 1) {
          return htmlResponse('<html><body><span class="price">€4.20</span></body></html>', 200);
        }
        return new Response('Too Many Requests', { status: 429 });
      });
      vi.stubGlobal('fetch', partialMock);

      const threeIngredients = [CHICKEN_ING, PASTA_ING, ONION_ING];
      const existingPrices = makeExistingPrices('tesco-ie', threeIngredients);
      const updates: StorePrice[] = [];

      const partialResult = await refreshStorePricesLive(
        'tesco-ie',
        threeIngredients,
        existingPrices,
        (price) => updates.push(price)
      );

      expect(partialMock).toHaveBeenCalledTimes(2);
      expect(partialResult.status).toBe('live_updated');
      expect(partialResult.attempted).toBe(3);
      expect(partialResult.updatedLive).toBe(1);
      expect(partialResult.fallbackLocal).toBe(2);
      expect(updates).toHaveLength(1);
      expect(updates[0]?.ingredientId).toBe('chicken-breast');
      expect(updates[0]?.priceEur).toBe(4.2);
    });
  });
});
