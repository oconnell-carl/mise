import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect } from 'vitest';
import {
  countUnpricedItems,
  formatDisplayItemPrice,
  formatPackCount,
  formatShoppingListText,
  formatWeekRangeLabel,
  getDisplayItemPrice,
  getDisplayItemQty,
  getPricingModeLabel,
} from '../src/shared/groceryList.js';
import { aggregateShoppingList, priceKey } from '../src/shared/calculations.js';
import { buildSeedRecipes, buildSeedStorePrices, SEED_INGREDIENTS } from '../src/server/seedData.js';
import { IRISH_STORES } from '../src/shared/types.js';
import { GroceryListView } from '../src/client/components/GroceryListView.js';

const now = '2026-12-06T00:00:00.000Z';
const catalogMap = new Map(SEED_INGREDIENTS.map((i) => [i.id, i]));
const priceMap = new Map(
  buildSeedStorePrices(now).map((p) => [priceKey(p.storeId, p.ingredientId), p])
);
const recipes = buildSeedRecipes(now);

describe('groceryList helpers', () => {
  it('formats same-month and cross-month week ranges accurately in UTC', () => {
    expect(formatWeekRangeLabel('2026-12-07', '2026-12-07')).toBe('This week · Dec 7 – 13');
    expect(formatWeekRangeLabel('2026-11-30', '2026-12-07')).toBe('Nov 30 – Dec 6');
    expect(formatWeekRangeLabel('2026-12-28', '2026-12-28')).toBe('This week · Dec 28 – Jan 3');
    expect(formatWeekRangeLabel('invalid', '2026-12-07')).toBe('invalid');
  });

  it('derives pricing mode label from item price sources', () => {
    const tuscan = recipes.find((r) => r.id === 'tuscan-chicken-pasta')!;
    const summary = aggregateShoppingList(
      '2026-12-07',
      [{ dayIndex: 0, recipeId: tuscan.id, servings: 4, locked: false }],
      new Map([[tuscan.id, tuscan]]),
      'tesco-ie',
      catalogMap,
      priceMap
    );

    expect(getPricingModeLabel([])).toBe('Everyday prices');
    expect(getPricingModeLabel(summary.items)).toBe('Everyday prices');

    const mixed = summary.items.map((item, idx) =>
      idx === 0 ? { ...item, priceSource: 'live' as const } : item
    );
    expect(getPricingModeLabel(mixed)).toBe('Live & everyday prices');

    const allLive = summary.items.map((item) => ({ ...item, priceSource: 'live' as const }));
    expect(getPricingModeLabel(allLive)).toBe('Live prices');

    const withUnpriced = summary.items.map((item, idx) =>
      idx === 0 ? { ...item, priceMissing: true } : { ...item, priceSource: 'live' as const }
    );
    expect(getPricingModeLabel(withUnpriced)).toBe('Live prices · 1 unpriced');

    const allUnpriced = summary.items.map((item) => ({ ...item, priceMissing: true }));
    expect(getPricingModeLabel(allUnpriced)).toBe('Prices missing');
  });

  it('switches cleanly between Store packs ON and OFF without dropping or duplicating items', () => {
    const tuscan = recipes.find((r) => r.id === 'tuscan-chicken-pasta')!;
    const dahl = recipes.find((r) => r.id === 'red-lentil-dahl')!;
    const summary = aggregateShoppingList(
      '2026-12-07',
      [
        { dayIndex: 0, recipeId: tuscan.id, servings: 4, locked: false },
        { dayIndex: 1, recipeId: dahl.id, servings: 4, locked: false },
      ],
      new Map([
        [tuscan.id, tuscan],
        [dahl.id, dahl],
      ]),
      'tesco-ie',
      catalogMap,
      priceMap,
      new Set(['baby-spinach::g'])
    );

    const spinach = summary.items.find((i) => i.ingredientId === 'baby-spinach')!;
    expect(formatPackCount(1)).toBe('1 pack');
    expect(formatPackCount(2)).toBe('2 packs');
    expect(getDisplayItemQty(spinach, true)).toBe('2 packs');
    expect(getDisplayItemQty(spinach, false)).toBe('220 g');
    expect(getDisplayItemPrice(spinach, true)).toBe(spinach.estimatedCostEur);
    expect(getDisplayItemPrice(spinach, false)).toBe(spinach.proportionalCostEur);
    expect(spinach.estimatedCostEur).toBeGreaterThanOrEqual(spinach.proportionalCostEur);

    const packText = formatShoppingListText(summary, 'Tesco Ireland', true);
    const mealText = formatShoppingListText(summary, 'Tesco Ireland', false);

    expect(packText).toContain('Store packs');
    expect(packText).toContain(`€${summary.totalBasketCostEur.toFixed(2)}`);
    expect(packText).toContain('[x] Baby spinach leaves — 2 packs');

    expect(mealText).toContain('Meal portions');
    expect(mealText).toContain(`€${summary.mealProportionalCostEur.toFixed(2)}`);
    expect(mealText).toContain('[x] Baby spinach leaves — 220 g');

    const packLines = packText.split('\n').filter((l) => l.startsWith('['));
    const mealLines = mealText.split('\n').filter((l) => l.startsWith('['));
    expect(packLines).toHaveLength(summary.totalCount);
    expect(mealLines).toHaveLength(summary.totalCount);
  });

  it('surfaces unpriced and legacy €0 items explicitly in text output and GroceryListView without displaying €0.00', () => {
    const tuscan = recipes.find((r) => r.id === 'tuscan-chicken-pasta')!;
    const partialPriceMap = new Map(priceMap);
    const chickenKey = priceKey('tesco-ie', 'chicken-breast');
    const spinachKey = priceKey('tesco-ie', 'baby-spinach');
    partialPriceMap.set(chickenKey, { ...partialPriceMap.get(chickenKey)!, priceEur: 0 });
    partialPriceMap.delete(spinachKey);

    const summary = aggregateShoppingList(
      '2026-12-07',
      [{ dayIndex: 0, recipeId: tuscan.id, servings: 4, locked: false }],
      new Map([[tuscan.id, tuscan]]),
      'tesco-ie',
      catalogMap,
      partialPriceMap
    );

    expect(summary.missingPriceIngredientIds).toEqual(['baby-spinach', 'chicken-breast']);
    expect(countUnpricedItems(summary)).toBe(2);

    const chicken = summary.items.find((i) => i.ingredientId === 'chicken-breast')!;
    const spinach = summary.items.find((i) => i.ingredientId === 'baby-spinach')!;
    expect(formatDisplayItemPrice(chicken, true)).toBe('Unpriced');
    expect(formatDisplayItemPrice(chicken, false)).toBe('Unpriced');
    expect(getDisplayItemQty(chicken, true)).toBe(chicken.displayQty);
    expect(formatDisplayItemPrice(spinach, true)).toBe('Unpriced');

    const text = formatShoppingListText(summary, 'Tesco Ireland', true);
    expect(text).toContain('excludes 2 unpriced');
    expect(text).toContain('2 items have no Tesco Ireland price yet and are excluded from the total.');
    expect(text).toContain('(Unpriced)');
    expect(text).not.toContain('(€0.00)');

    const tescoStore = IRISH_STORES.find((s) => s.id === 'tesco-ie')!;
    const htmlWithUnpriced = renderToStaticMarkup(
      createElement(GroceryListView, {
        shopList: summary,
        stores: IRISH_STORES,
        selectedStore: tescoStore,
        selectedWeek: '2026-12-07',
        currentWeek: '2026-12-07',
        plans: [],
        onBackToPlan: () => {},
        onOpenStores: () => {},
        onSelectStore: () => {},
        onSelectWeek: () => {},
        onToggleCheck: () => {},
      })
    );

    expect(htmlWithUnpriced).toContain('Excludes 2 unpriced');
    expect(htmlWithUnpriced).toContain('2 items have no Tesco Ireland price yet.');
    expect(htmlWithUnpriced).toContain('Add store prices');
    expect(htmlWithUnpriced).toContain('Unpriced');
    expect(htmlWithUnpriced).toContain('Everyday prices · 2 unpriced');
    expect(htmlWithUnpriced).not.toContain('€0.00');

    const fullyPricedSummary = aggregateShoppingList(
      '2026-12-07',
      [{ dayIndex: 0, recipeId: tuscan.id, servings: 4, locked: false }],
      new Map([[tuscan.id, tuscan]]),
      'tesco-ie',
      catalogMap,
      priceMap
    );
    const htmlPriced = renderToStaticMarkup(
      createElement(GroceryListView, {
        shopList: fullyPricedSummary,
        stores: IRISH_STORES,
        selectedStore: tescoStore,
        selectedWeek: '2026-12-07',
        currentWeek: '2026-12-07',
        plans: [],
        onBackToPlan: () => {},
        onOpenStores: () => {},
        onSelectStore: () => {},
        onSelectWeek: () => {},
        onToggleCheck: () => {},
      })
    );

    expect(htmlPriced).not.toContain('Excludes');
    expect(htmlPriced).not.toContain('Unpriced');
    expect(htmlPriced).not.toContain('Add store prices');
  });
});
