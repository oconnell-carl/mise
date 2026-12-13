import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  aggregateShoppingList,
  calculateRecipeMetrics,
  priceKey,
} from '../src/shared/calculations.js';
import { buildCfeTable, buildCookalongLayout } from '../src/shared/cfe.js';
import {
  formatPackCount,
  formatShoppingListText,
  formatWeekRangeLabel,
  getDisplayItemName,
  getDisplayItemPrice,
  getDisplayItemQty,
  getPricingModeLabel,
} from '../src/shared/groceryList.js';
import {
  durationMinutesToSeconds,
  formatCountdown,
  pauseTimer,
  resetTimer,
  restartTimer,
  startOrResumeTimer,
  tickTimers,
} from '../src/shared/kitchenTimers.js';
import { generateWeeklyPlan } from '../src/shared/planner.js';
import type {
  Allergen,
  Appliance,
  HouseholdSettings,
  IngredientCatalogItem,
  MealPlanDay,
  Recipe,
  RecipeIngredient,
  RecipeStep,
  StorePrice,
} from '../src/shared/types.js';
import { round2 } from '../src/shared/units.js';
import {
  buildSeedRecipes,
  buildSeedStorePrices,
  SEED_INGREDIENTS,
} from '../src/server/seedData.js';

const ALLERGENS: Allergen[] = [
  'gluten',
  'dairy',
  'eggs',
  'nuts',
  'peanuts',
  'soy',
  'fish',
  'shellfish',
  'sesame',
];

const APPLIANCES: Appliance[] = [
  'hob',
  'oven',
  'air-fryer',
  'slow-cooker',
  'blender',
  'microwave',
];

const SEED_NOW = '2026-01-01T00:00:00.000Z';
const SEED_PRICES = buildSeedStorePrices(SEED_NOW);
const SEED_RECIPES = buildSeedRecipes(SEED_NOW);
const seedCatalogMap = new Map(SEED_INGREDIENTS.map((item) => [item.id, item]));
const seedPriceMap = new Map(
  SEED_PRICES.map((price) => [priceKey(price.storeId, price.ingredientId), price])
);

const syntheticCatalogArb = fc.uniqueArray(
  fc.record<IngredientCatalogItem>({
    id: fc.stringMatching(/^ing-[a-z]{2,8}$/),
    name: fc.stringMatching(/^Item [A-Za-z]{2,8}$/),
    aisle: fc.constantFrom(
      'Produce',
      'Bakery',
      'Meat & Fish',
      'Dairy & Eggs',
      'Pantry & Tins',
      'Spices & Oils',
      'Frozen',
      'Other'
    ),
    baseUnit: fc.constantFrom('g', 'ml', 'pcs'),
    gramsPerPiece: fc.integer({ min: 20, max: 250 }),
    allergens: fc.subarray(ALLERGENS, { maxLength: 3 }),
    nutritionPer100: fc.record({
      kcal: fc.integer({ min: 10, max: 600 }),
      proteinG: fc.integer({ min: 0, max: 40 }),
      carbsG: fc.integer({ min: 0, max: 80 }),
      fatG: fc.integer({ min: 0, max: 50 }),
      fiberG: fc.integer({ min: 0, max: 20 }),
    }),
  }),
  { minLength: 3, maxLength: 10, selector: (item) => item.id }
);

function buildPriceMapForCatalog(
  catalog: IngredientCatalogItem[],
  pricesEur: number[],
  packSizes: number[]
): Map<string, StorePrice> {
  const map = new Map<string, StorePrice>();
  catalog.forEach((item, idx) => {
    const priceEur = pricesEur[idx % pricesEur.length] ?? 2.5;
    const packSize = packSizes[idx % packSizes.length] ?? 500;
    map.set(priceKey('dunnes', item.id), {
      storeId: 'dunnes',
      ingredientId: item.id,
      productName: item.name,
      priceEur,
      packSize,
      packUnit: item.baseUnit,
      source: 'local',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
  });
  return map;
}

function makeRecipe(
  id: string,
  servings: number,
  ingredients: RecipeIngredient[],
  steps: RecipeStep[],
  appliances: Appliance[] = ['hob']
): Recipe {
  return {
    id,
    title: `Recipe ${id}`,
    description: 'Generated property test recipe',
    servings,
    prepMin: 10,
    cookMin: 20,
    isFavorite: false,
    dietaryTags: [],
    appliances,
    ingredients,
    steps,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('Domain property-based invariants', () => {
  it('calculateRecipeMetrics scales monotonically with servings and preserves allergens & unknown IDs', () => {
    fc.assert(
      fc.property(
        syntheticCatalogArb,
        fc.array(fc.double({ min: 0.5, max: 12, noNaN: true, noDefaultInfinity: true }), {
          minLength: 3,
          maxLength: 10,
        }),
        fc.array(fc.integer({ min: 1, max: 1000 }), { minLength: 3, maxLength: 10 }),
        fc.integer({ min: 1, max: 6 }),
        fc.integer({ min: 1, max: 6 }),
        fc.integer({ min: 1, max: 6 }),
        fc.boolean(),
        (catalog, rawPrices, packSizes, baseServings, s1, s2, includeUnknown) => {
          const catalogMap = new Map(catalog.map((c) => [c.id, c]));
          const priceMap = buildPriceMapForCatalog(
            catalog,
            rawPrices.map((p) => round2(p)),
            packSizes
          );
          const ingredients: RecipeIngredient[] = catalog.slice(0, 4).map((item, idx) => ({
            id: `ri-${idx}`,
            ingredientId: item.id,
            name: item.name,
            quantity: (idx + 1) * 25,
            unit: item.baseUnit,
            orderIndex: idx,
          }));
          if (includeUnknown) {
            ingredients.push({
              id: 'ri-unknown',
              ingredientId: 'unknown-ingredient-id',
              name: 'Mystery spice',
              quantity: 10,
              unit: 'g',
              orderIndex: ingredients.length,
            });
          }
          const recipe = makeRecipe('r-prop', baseServings, ingredients, []);
          const low = Math.min(s1, s2);
          const high = Math.max(s1, s2);
          const mLow = calculateRecipeMetrics(recipe, low, 'dunnes', catalogMap, priceMap);
          const mHigh = calculateRecipeMetrics(recipe, high, 'dunnes', catalogMap, priceMap);

          expect(Number.isFinite(mLow.totalCostEur)).toBe(true);
          expect(Number.isFinite(mHigh.totalCostEur)).toBe(true);
          expect(mLow.totalCostEur).toBeGreaterThanOrEqual(0);
          expect(mHigh.totalCostEur).toBeGreaterThanOrEqual(mLow.totalCostEur);
          expect(mHigh.nutritionTotal.kcal).toBeGreaterThanOrEqual(mLow.nutritionTotal.kcal);
          expect(mHigh.nutritionTotal.proteinG).toBeGreaterThanOrEqual(mLow.nutritionTotal.proteinG);

          const expectedAllergens = Array.from(
            new Set(catalog.slice(0, 4).flatMap((item) => item.allergens))
          ).sort();
          expect(mLow.allergens).toEqual(expectedAllergens);
          expect(mLow.unknownIngredientIds).toEqual(
            includeUnknown ? ['unknown-ingredient-id'] : []
          );
        }
      ),
      { numRuns: 100 }
    );
  });

  it('aggregateShoppingList never drops or duplicates ingredients and keeps checked counts bounded', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: SEED_RECIPES.length - 1 }), {
          minLength: 1,
          maxLength: 7,
        }),
        fc.integer({ min: 1, max: 6 }),
        fc.array(fc.stringMatching(/^key-[a-z]{1,6}$/), { maxLength: 5 }),
        (recipeIndices, servings, staleKeys) => {
          const days: MealPlanDay[] = recipeIndices.map((recipeIdx, dayIndex) => ({
            dayIndex,
            recipeId: SEED_RECIPES[recipeIdx]!.id,
            servings,
            locked: false,
          }));
          const recipesMap = new Map(SEED_RECIPES.map((r) => [r.id, r]));
          const checkedSet = new Set(staleKeys);

          const summary = aggregateShoppingList(
            '2026-12-07',
            days,
            recipesMap,
            'dunnes',
            seedCatalogMap,
            seedPriceMap,
            checkedSet
          );

          const expectedIngredientIds = new Set<string>();
          for (const day of days) {
            const recipe = recipesMap.get(day.recipeId);
            if (!recipe) continue;
            for (const ing of recipe.ingredients) {
              if (seedCatalogMap.has(ing.ingredientId)) {
                expectedIngredientIds.add(ing.ingredientId);
              }
            }
          }

          const actualIds = summary.items.map((item) => item.ingredientId);
          expect(new Set(actualIds)).toEqual(expectedIngredientIds);
          expect(actualIds.length).toBe(new Set(actualIds).size);

          const aisleItemCount = Object.values(summary.byAisle).reduce(
            (sum, list) => sum + list.length,
            0
          );
          expect(aisleItemCount).toBe(summary.items.length);
          expect(summary.totalCount).toBe(summary.items.length);
          expect(summary.checkedCount).toBeLessThanOrEqual(summary.totalCount);
          expect(summary.totalBasketCostEur).toBeGreaterThanOrEqual(0);
          expect(summary.totalBasketCostEur + 0.02).toBeGreaterThanOrEqual(
            summary.mealProportionalCostEur
          );
        }
      ),
      { numRuns: 80 }
    );
  });

  it('generateWeeklyPlan never violates weekly budget cap, blocked allergens, or appliance filters', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 15, max: 140 }),
        fc.integer({ min: 1, max: 4 }),
        fc.subarray(ALLERGENS, { maxLength: 3 }),
        fc.subarray(APPLIANCES, { minLength: 1, maxLength: APPLIANCES.length }),
        fc.integer({ min: 1, max: 10000 }),
        (weeklyBudgetEur, servings, blockedAllergens, availableAppliances, seed) => {
          const settings: HouseholdSettings = {
            servings,
            weeklyBudgetEur,
            selectedStoreId: 'dunnes',
            blockedAllergens,
            dietaryPreferences: [],
            availableAppliances,
            foodPriorities: [],
            kidFriendly: false,
            nutritionTargets: {},
            onboardingCompleted: true,
          };

          const result = generateWeeklyPlan(
            SEED_RECIPES,
            settings,
            seedCatalogMap,
            seedPriceMap,
            [],
            seed
          );

          if (!result.ok) {
            expect(result.reason.length).toBeGreaterThan(0);
            return;
          }

          expect(result.days).toHaveLength(7);
          expect(result.totalCostEur).toBeLessThanOrEqual(weeklyBudgetEur + 0.001);

          const blockedSet = new Set(blockedAllergens);
          const applianceSet = new Set(availableAppliances);
          const recipesById = new Map(SEED_RECIPES.map((r) => [r.id, r]));

          for (const day of result.days) {
            const recipe = recipesById.get(day.recipeId);
            expect(recipe).toBeDefined();
            const metrics = calculateRecipeMetrics(
              recipe!,
              day.servings,
              settings.selectedStoreId,
              seedCatalogMap,
              seedPriceMap
            );
            expect(metrics.unknownIngredientIds).toEqual([]);
            for (const allergen of metrics.allergens) {
              expect(blockedSet.has(allergen)).toBe(false);
            }
            for (const app of recipe!.appliances) {
              expect(applianceSet.has(app)).toBe(true);
            }
          }
        }
      ),
      { numRuns: 80 }
    );
  });

  it('buildCfeTable preserves every ingredient and step with valid spans across arbitrary recipes', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 8 }),
        fc.integer({ min: 1, max: 6 }),
        fc.integer({ min: 1, max: 6 }),
        fc.array(
          fc.record({
            stageIndex: fc.integer({ min: 0, max: 4 }),
            mask: fc.integer({ min: 0, max: 255 }),
          }),
          { minLength: 1, maxLength: 6 }
        ),
        (ingCount, baseServings, targetServings, stepSpecs) => {
          const ingredients: RecipeIngredient[] = Array.from({ length: ingCount }, (_, idx) => ({
            id: `ing-${idx}`,
            ingredientId: `cat-${idx}`,
            name: `Ingredient ${idx}`,
            quantity: (idx + 1) * 50,
            unit: 'g',
            orderIndex: idx,
          }));
          const steps: RecipeStep[] = stepSpecs.map((spec, idx) => {
            const linkedIds = ingredients
              .filter((_, i) => ((spec.mask >> i) & 1) === 1)
              .map((ing) => ing.id);
            return {
              id: `step-${idx}`,
              stageIndex: spec.stageIndex,
              stageLabel: `Stage ${spec.stageIndex + 1}`,
              instruction: `Do step ${idx}`,
              ingredientIds: linkedIds,
            };
          });
          const recipe = makeRecipe('r-cfe', baseServings, ingredients, steps);
          const table = buildCfeTable(recipe, targetServings);

          const rowIngredientIds = table.rows.map((row) => row.ingredient.id);
          expect(rowIngredientIds.length).toBe(ingredients.length);
          expect(new Set(rowIngredientIds)).toEqual(new Set(ingredients.map((i) => i.id)));

          const placedStepIds = new Set<string>();
          table.rows.forEach((row, rowIdx) => {
            for (const cell of Object.values(row.cells)) {
              expect(cell.rowSpan).toBeGreaterThanOrEqual(1);
              expect(cell.colSpan).toBeGreaterThanOrEqual(1);
              expect(rowIdx + cell.rowSpan).toBeLessThanOrEqual(table.rows.length);
              if (cell.kind === 'step' && cell.stepId) {
                placedStepIds.add(cell.stepId);
              }
            }
          });
          for (const unlinked of table.unlinkedSteps) {
            placedStepIds.add(unlinked.id);
          }
          expect(placedStepIds).toEqual(new Set(steps.map((s) => s.id)));

          const layout = buildCookalongLayout(table);
          const totalCols = 1 + layout.stages.length;
          const coverage: number[][] = Array.from({ length: layout.rows.length }, () =>
            Array<number>(totalCols).fill(0)
          );
          const layoutStepIds = new Set<string>();
          layout.rows.forEach((row, rowIdx) => {
            expect(row.ingredientColSpan).toBe(1 + row.firstStepCol);
            expect(row.ingredientColSpan).toBeLessThanOrEqual(totalCols);
            for (let gc = 0; gc < row.ingredientColSpan; gc++) {
              coverage[rowIdx]![gc]! += 1;
            }
            for (let c = 0; c < layout.stages.length; c++) {
              const cell = row.stageCells[c];
              if (!cell) continue;
              if (cell.kind === 'step' && cell.stepId) {
                layoutStepIds.add(cell.stepId);
              }
              if (cell.kind === 'blank') {
                expect(c).toBeGreaterThanOrEqual(row.firstStepCol);
              }
              for (let dr = 0; dr < cell.rowSpan; dr++) {
                for (let dc = 0; dc < cell.colSpan; dc++) {
                  coverage[rowIdx + dr]![1 + c + dc]! += 1;
                }
              }
            }
          });
          for (const unlinked of [...layout.prepSteps, ...layout.extraSteps]) {
            layoutStepIds.add(unlinked.id);
          }
          expect(layoutStepIds).toEqual(new Set(steps.map((s) => s.id)));
          for (let r = 0; r < layout.rows.length; r++) {
            for (let gc = 0; gc < totalCols; gc++) {
              expect(coverage[r]![gc]).toBe(1);
            }
          }
        }
      ),
      { numRuns: 100 }
    );
  });

  it('groceryList formatters preserve every shopping list item, checked state, and pricing mode invariants', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: SEED_RECIPES.length - 1 }), {
          minLength: 1,
          maxLength: 5,
        }),
        fc.integer({ min: 1, max: 4 }),
        fc.boolean(),
        fc.integer({ min: 1, max: 12 }),
        fc.integer({ min: 1, max: 28 }),
        (recipeIndices, servings, storePacks, month, day) => {
          const isoWeek = `2026-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
          const weekLabel = formatWeekRangeLabel(isoWeek, isoWeek);
          expect(weekLabel.startsWith('This week · ')).toBe(true);
          expect(formatWeekRangeLabel(isoWeek, '2020-01-01').startsWith('This week · ')).toBe(false);

          const days: MealPlanDay[] = recipeIndices.map((recipeIdx, dayIndex) => ({
            dayIndex,
            recipeId: SEED_RECIPES[recipeIdx]!.id,
            servings,
            locked: false,
          }));
          const recipesMap = new Map(SEED_RECIPES.map((r) => [r.id, r]));
          const summary = aggregateShoppingList(
            isoWeek,
            days,
            recipesMap,
            'dunnes',
            seedCatalogMap,
            seedPriceMap
          );

          const pricingLabel = getPricingModeLabel(summary.items);
          expect(['Everyday prices', 'Live prices', 'Live & everyday prices']).toContain(
            pricingLabel
          );

          const text = formatShoppingListText(summary, 'Dunnes Stores', storePacks);
          expect(text).toContain(`Week of ${isoWeek}`);
          expect(text).toContain(`${summary.checkedCount}/${summary.totalCount} in trolley`);

          for (const item of summary.items) {
            const displayName = getDisplayItemName(item);
            const displayPrice = getDisplayItemPrice(item, storePacks);
            const displayQty = getDisplayItemQty(item, storePacks);
            expect(displayName.length).toBeGreaterThan(0);
            expect(displayPrice).toBe(
              storePacks ? item.estimatedCostEur : item.proportionalCostEur
            );
            expect(displayQty).toBe(
              storePacks ? formatPackCount(item.packsNeeded) : item.displayQty
            );
            expect(text).toContain(displayName);
          }
        }
      ),
      { numRuns: 80 }
    );
  });

  it('kitchenTimers maintains bounded monotonic countdowns, valid formatting, and clean reset invariants', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0.1, max: 240, noNaN: true, noDefaultInfinity: true }),
        fc.integer({ min: 0, max: 1_000_000 }),
        fc.integer({ min: 0, max: 30_000_000 }),
        fc.integer({ min: 0, max: 30_000_000 }),
        (durationMin, startMs, delta1Ms, delta2Ms) => {
          const totalSeconds = durationMinutesToSeconds(durationMin);
          expect(totalSeconds).toBeGreaterThanOrEqual(1);

          const descriptor = { id: 'step-prop', label: 'Simmer', durationMin };
          const started = startOrResumeTimer(undefined, descriptor, startMs);
          expect(started).not.toBeNull();
          expect(started!.remainingSeconds).toBe(totalSeconds);

          const t1 = startMs + delta1Ms;
          const t2 = t1 + delta2Ms;
          const tick1 = tickTimers({ 'step-prop': started! }, t1);
          const s1 = tick1.timers['step-prop']!;
          const tick2 = tickTimers(tick1.timers, t2);
          const s2 = tick2.timers['step-prop']!;

          expect(s1.remainingSeconds).toBeGreaterThanOrEqual(0);
          expect(s1.remainingSeconds).toBeLessThanOrEqual(totalSeconds);
          expect(s2.remainingSeconds).toBeGreaterThanOrEqual(0);
          expect(s2.remainingSeconds).toBeLessThanOrEqual(s1.remainingSeconds);

          expect(formatCountdown(s1.remainingSeconds)).toMatch(/^\d+:\d{2}(:\d{2})?$/);
          expect(formatCountdown(s2.remainingSeconds)).toMatch(/^\d+:\d{2}(:\d{2})?$/);

          const paused = pauseTimer(s1, t1);
          expect(paused.remainingSeconds).toBeLessThanOrEqual(s1.remainingSeconds);
          expect(paused.endsAtMs).toBeNull();

          const restarted = restartTimer(paused, t2);
          expect(restarted.status).toBe('running');
          expect(restarted.remainingSeconds).toBe(totalSeconds);
          expect(restarted.endsAtMs).toBe(t2 + totalSeconds * 1000);

          const reset = resetTimer(s2);
          expect(reset.status).toBe('idle');
          expect(reset.remainingSeconds).toBe(totalSeconds);
          expect(reset.endsAtMs).toBeNull();
        }
      ),
      { numRuns: 100 }
    );
  });
});
