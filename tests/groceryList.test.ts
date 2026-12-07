import { describe, it, expect } from 'vitest';
import {
  formatPackCount,
  formatShoppingListText,
  formatWeekRangeLabel,
  getDisplayItemPrice,
  getDisplayItemQty,
  getPricingModeLabel,
} from '../src/shared/groceryList.js';
import { aggregateShoppingList, priceKey } from '../src/shared/calculations.js';
import { buildSeedRecipes, buildSeedStorePrices, SEED_INGREDIENTS } from '../src/server/seedData.js';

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

    // Same number of checklist lines in both modes
    const packLines = packText.split('\n').filter((l) => l.startsWith('['));
    const mealLines = mealText.split('\n').filter((l) => l.startsWith('['));
    expect(packLines).toHaveLength(summary.totalCount);
    expect(mealLines).toHaveLength(summary.totalCount);
  });
});
