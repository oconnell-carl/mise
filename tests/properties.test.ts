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
import {
  filterEligibleRecipes,
  findSwapCandidates,
  generateWeeklyPlan,
  type PlanGenerationResult,
} from '../src/shared/planner.js';
import {
  ALL_DIETARY_TAGS,
  type Allergen,
  type Appliance,
  type DietaryTag,
  type HouseholdSettings,
  type IngredientCatalogItem,
  type MealPlanDay,
  type PriceSource,
  type Recipe,
  type RecipeIngredient,
  type RecipeStep,
  type ShoppingListItem,
  type StorePrice,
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
  appliances: Appliance[] = ['hob'],
  dietaryTags: DietaryTag[] = []
): Recipe {
  return {
    id,
    title: `Recipe ${id}`,
    description: 'Generated property test recipe',
    servings,
    prepMin: 10,
    cookMin: 20,
    isFavorite: false,
    dietaryTags,
    appliances,
    ingredients,
    steps,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function makeShoppingListItem(index: number, priceSource: PriceSource): ShoppingListItem {
  return {
    key: `item-${index}::g`,
    ingredientId: `item-${index}`,
    name: `Item ${index}`,
    productName: `Store Item ${index}`,
    aisle: 'Pantry & Tins',
    totalBaseQty: 250,
    baseUnit: 'g',
    displayQty: '250 g',
    packsNeeded: 1,
    packSize: 500,
    packUnit: 'g',
    packPriceEur: 2.0,
    estimatedCostEur: 2.0,
    proportionalCostEur: 1.0,
    priceSource,
    priceMissing: false,
    checked: false,
    sourceRecipes: ['Test Recipe'],
  };
}

function assertNonEmptyPlanFailureInvariants(
  result: Extract<PlanGenerationResult, { ok: false }>,
  weeklyBudgetEur: number,
  expectedEligibleCount: number,
  expectedMinPossibleCostEur: number
): void {
  expect(result.reason.length).toBeGreaterThan(0);
  expect(result.eligibleCount).toBe(expectedEligibleCount);
  expect(result.minimumPossibleCostEur).toBeDefined();
  expect(Number.isFinite(result.minimumPossibleCostEur)).toBe(true);
  expect(result.minimumPossibleCostEur).toBeGreaterThanOrEqual(0);
  expect(result.minimumPossibleCostEur).toBe(expectedMinPossibleCostEur);

  if (result.reason.includes('below the minimum possible cost')) {
    expect(result.minimumPossibleCostEur).toBeGreaterThan(weeklyBudgetEur);
  } else {
    expect(result.reason).toContain('Could not fit 7 meals');
    expect(result.minimumPossibleCostEur).toBeLessThanOrEqual(weeklyBudgetEur + 0.001);
  }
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
          const expectedMissingIds = Array.from(
            new Set(summary.items.filter((item) => item.priceMissing).map((item) => item.ingredientId))
          ).sort();
          expect(summary.missingPriceIngredientIds).toEqual(expectedMissingIds);
          for (const item of summary.items) {
            if (item.priceMissing) {
              expect(item.packPriceEur).toBe(0);
              expect(item.estimatedCostEur).toBe(0);
              expect(item.proportionalCostEur).toBe(0);
            } else {
              expect(item.packPriceEur).toBeGreaterThanOrEqual(0.01);
            }
          }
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
          expect(pricingLabel).toBe('Everyday prices');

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

  it('generateWeeklyPlan and findSwapCandidates strictly enforce dietaryPreferences on seed recipes', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 15, max: 140 }),
        fc.integer({ min: 1, max: 4 }),
        fc.subarray(ALL_DIETARY_TAGS, { minLength: 1, maxLength: 3 }),
        fc.subarray(ALLERGENS, { maxLength: 2 }),
        fc.subarray(APPLIANCES, { minLength: 1, maxLength: APPLIANCES.length }),
        fc.integer({ min: 1, max: 10000 }),
        fc.integer({ min: 0, max: 6 }),
        (
          weeklyBudgetEur,
          servings,
          dietaryPreferences,
          blockedAllergens,
          availableAppliances,
          seed,
          swapDayIndex
        ) => {
          const settings: HouseholdSettings = {
            servings,
            weeklyBudgetEur,
            selectedStoreId: 'dunnes',
            blockedAllergens,
            dietaryPreferences,
            availableAppliances,
            foodPriorities: [],
            kidFriendly: false,
            nutritionTargets: {},
            onboardingCompleted: true,
          };

          const blockedSet = new Set(blockedAllergens);
          const applianceSet = new Set(availableAppliances);
          const eligible = filterEligibleRecipes(
            SEED_RECIPES,
            settings,
            seedCatalogMap,
            seedPriceMap
          );
          const eligibleIds = new Set(eligible.map((item) => item.recipe.id));

          for (const recipe of SEED_RECIPES) {
            const metrics = calculateRecipeMetrics(
              recipe,
              servings,
              settings.selectedStoreId,
              seedCatalogMap,
              seedPriceMap
            );
            const matchesDiet = dietaryPreferences.every((tag) => recipe.dietaryTags.includes(tag));
            const matchesAllergens = metrics.allergens.every((a) => !blockedSet.has(a));
            const matchesAppliances = recipe.appliances.every((app) => applianceSet.has(app));
            const shouldBeEligible =
              metrics.unknownIngredientIds.length === 0 &&
              matchesDiet &&
              matchesAllergens &&
              matchesAppliances;
            expect(eligibleIds.has(recipe.id)).toBe(shouldBeEligible);
          }

          const result = generateWeeklyPlan(
            SEED_RECIPES,
            settings,
            seedCatalogMap,
            seedPriceMap,
            [],
            seed
          );

          if (!result.ok) {
            if (eligible.length > 0) {
              const cheapestCost = Math.min(...eligible.map((item) => item.metrics.totalCostEur));
              const expectedMinPossibleCostEur = round2(7 * cheapestCost);
              assertNonEmptyPlanFailureInvariants(
                result,
                weeklyBudgetEur,
                eligible.length,
                expectedMinPossibleCostEur
              );
            } else {
              expect(result.reason.length).toBeGreaterThan(0);
              expect(result.eligibleCount).toBe(0);
              expect(result.minimumPossibleCostEur).toBeUndefined();
            }
            return;
          }

          expect(result.days).toHaveLength(7);
          expect(result.totalCostEur).toBeLessThanOrEqual(weeklyBudgetEur + 0.001);

          const recipesById = new Map(SEED_RECIPES.map((r) => [r.id, r]));
          for (const day of result.days) {
            const recipe = recipesById.get(day.recipeId);
            expect(recipe).toBeDefined();
            expect(eligibleIds.has(recipe!.id)).toBe(true);
            for (const requiredTag of dietaryPreferences) {
              expect(recipe!.dietaryTags).toContain(requiredTag);
            }
          }

          const swaps = findSwapCandidates(
            result.days,
            swapDayIndex,
            SEED_RECIPES,
            settings,
            seedCatalogMap,
            seedPriceMap
          );
          for (const candidate of swaps) {
            expect(eligibleIds.has(candidate.recipe.id)).toBe(true);
            for (const requiredTag of dietaryPreferences) {
              expect(candidate.recipe.dietaryTags).toContain(requiredTag);
            }
          }
        }
      ),
      { numRuns: 100 }
    );
  });

  it('assertNonEmptyPlanFailureInvariants distinguishes budget-floor failures from Could not fit 7 meals failures', () => {
    assertNonEmptyPlanFailureInvariants(
      {
        ok: false,
        reason: 'Weekly budget cap (€15.00) is below the minimum possible cost (€28.00) for 2 servings.',
        eligibleCount: 3,
        minimumPossibleCostEur: 28,
      },
      15,
      3,
      28
    );

    assertNonEmptyPlanFailureInvariants(
      {
        ok: false,
        reason: 'Could not fit 7 meals within €30.00. Minimum possible is €28.00.',
        eligibleCount: 3,
        minimumPossibleCostEur: 28,
      },
      30,
      3,
      28
    );

    expect(() =>
      assertNonEmptyPlanFailureInvariants(
        {
          ok: false,
          reason: 'Weekly budget cap (€30.00) is below the minimum possible cost (€28.00) for 2 servings.',
          eligibleCount: 3,
          minimumPossibleCostEur: 28,
        },
        30,
        3,
        28
      )
    ).toThrow();

    expect(() =>
      assertNonEmptyPlanFailureInvariants(
        {
          ok: false,
          reason: 'Could not fit 7 meals within €30.00. Minimum possible is €NaN.',
          eligibleCount: 3,
          minimumPossibleCostEur: Number.NaN,
        },
        30,
        3,
        28
      )
    ).toThrow();

    expect(() =>
      assertNonEmptyPlanFailureInvariants(
        {
          ok: false,
          reason: 'Could not fit 7 meals within €20.00. Minimum possible is €28.00.',
          eligibleCount: 3,
          minimumPossibleCostEur: 28,
        },
        20,
        3,
        28
      )
    ).toThrow();

    expect(() =>
      assertNonEmptyPlanFailureInvariants(
        {
          ok: false,
          reason: 'Unexpected failure reason',
          eligibleCount: 3,
          minimumPossibleCostEur: 28,
        },
        30,
        3,
        28
      )
    ).toThrow();
  });

  it('dietaryPreferences filtering rejects disallowed recipes and disallowed locked days across synthetic tagged recipe pools', () => {
    fc.assert(
      fc.property(
        syntheticCatalogArb,
        fc.array(fc.subarray(ALL_DIETARY_TAGS), { minLength: 2, maxLength: 10 }),
        fc.subarray(ALL_DIETARY_TAGS, { minLength: 1, maxLength: 4 }),
        fc.integer({ min: 1, max: 10000 }),
        fc.integer({ min: 0, max: 6 }),
        (catalog, recipeTagSets, dietaryPreferences, seed, lockedDayIndex) => {
          const baseItem = catalog[0]!;
          const catalogMap = new Map<string, IngredientCatalogItem>([[baseItem.id, baseItem]]);
          const priceMap = buildPriceMapForCatalog([baseItem], [2], [500]);

          const recipes = recipeTagSets.map((tags, idx) =>
            makeRecipe(
              `syn-diet-${idx}`,
              4,
              [
                {
                  id: `ri-${idx}`,
                  ingredientId: baseItem.id,
                  name: baseItem.name,
                  quantity: 100,
                  unit: baseItem.baseUnit,
                  orderIndex: 0,
                },
              ],
              [],
              ['hob'],
              tags
            )
          );

          const settings: HouseholdSettings = {
            servings: 4,
            weeklyBudgetEur: 200,
            selectedStoreId: 'dunnes',
            blockedAllergens: [],
            dietaryPreferences,
            availableAppliances: ['hob'],
            foodPriorities: [],
            kidFriendly: false,
            nutritionTargets: {},
            onboardingCompleted: true,
          };

          const expectedAllowedIds = new Set(
            recipes
              .filter((r) => dietaryPreferences.every((tag) => r.dietaryTags.includes(tag)))
              .map((r) => r.id)
          );

          const eligible = filterEligibleRecipes(recipes, settings, catalogMap, priceMap);
          expect(new Set(eligible.map((e) => e.recipe.id))).toEqual(expectedAllowedIds);

          const result = generateWeeklyPlan(recipes, settings, catalogMap, priceMap, [], seed);
          if (expectedAllowedIds.size === 0) {
            expect(result.ok).toBe(false);
            if (!result.ok) {
              expect(result.eligibleCount).toBe(0);
            }
          } else {
            expect(result.ok).toBe(true);
            if (result.ok) {
              const recipesById = new Map(recipes.map((r) => [r.id, r]));
              for (const day of result.days) {
                expect(expectedAllowedIds.has(day.recipeId)).toBe(true);
                const chosen = recipesById.get(day.recipeId)!;
                for (const requiredTag of dietaryPreferences) {
                  expect(chosen.dietaryTags).toContain(requiredTag);
                }
              }

              const swaps = findSwapCandidates(
                result.days,
                lockedDayIndex,
                recipes,
                settings,
                catalogMap,
                priceMap
              );
              for (const candidate of swaps) {
                expect(expectedAllowedIds.has(candidate.recipe.id)).toBe(true);
              }
            }
          }

          const disallowedRecipe = recipes.find((r) => !expectedAllowedIds.has(r.id));
          if (disallowedRecipe) {
            const lockedResult = generateWeeklyPlan(
              recipes,
              settings,
              catalogMap,
              priceMap,
              [{ dayIndex: lockedDayIndex, recipeId: disallowedRecipe.id, servings: 4, locked: true }],
              seed
            );
            expect(lockedResult.ok).toBe(false);
          }
        }
      ),
      { numRuns: 100 }
    );
  });

  it('getPricingModeLabel returns exact labels for empty, all-local, all-live, and mixed price-source item lists', () => {
    expect(getPricingModeLabel([])).toBe('Everyday prices');

    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 15 }),
        fc.array(fc.constantFrom<PriceSource>('local', 'cached'), { minLength: 1, maxLength: 15 }),
        fc.integer({ min: 1, max: 10 }),
        fc.integer({ min: 1, max: 10 }),
        fc.constantFrom<'local' | 'cached'>('local', 'cached'),
        fc.integer({ min: 0, max: 20 }),
        fc.array(fc.constantFrom<PriceSource>('local', 'cached', 'live'), {
          minLength: 1,
          maxLength: 20,
        }),
        (
          itemCount,
          nonLiveSources,
          liveCount,
          nonLiveCount,
          nonLiveVariant,
          rotation,
          arbitrarySources
        ) => {
          const allLocal = Array.from({ length: itemCount }, (_, idx) =>
            makeShoppingListItem(idx, 'local')
          );
          expect(getPricingModeLabel(allLocal)).toBe('Everyday prices');

          const allNonLive = nonLiveSources.map((source, idx) =>
            makeShoppingListItem(idx, source)
          );
          expect(getPricingModeLabel(allNonLive)).toBe('Everyday prices');

          const allLive = Array.from({ length: itemCount }, (_, idx) =>
            makeShoppingListItem(idx, 'live')
          );
          expect(getPricingModeLabel(allLive)).toBe('Live prices');

          const rawMixedSources: PriceSource[] = [
            ...Array.from({ length: liveCount }, (): PriceSource => 'live'),
            ...Array.from({ length: nonLiveCount }, (): PriceSource => nonLiveVariant),
          ];
          const offset = rotation % rawMixedSources.length;
          const rotatedMixedSources = [
            ...rawMixedSources.slice(offset),
            ...rawMixedSources.slice(0, offset),
          ];
          const mixedItems = rotatedMixedSources.map((source, idx) =>
            makeShoppingListItem(idx, source)
          );
          expect(getPricingModeLabel(mixedItems)).toBe('Live & everyday prices');

          const arbitraryItems = arbitrarySources.map((source, idx) =>
            makeShoppingListItem(idx, source)
          );
          const expectedArbitraryLabel = arbitrarySources.every((s) => s === 'live')
            ? 'Live prices'
            : arbitrarySources.some((s) => s === 'live')
              ? 'Live & everyday prices'
              : 'Everyday prices';
          expect(getPricingModeLabel(arbitraryItems)).toBe(expectedArbitraryLabel);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('aggregateShoppingList feeds exact all-local, all-live, and mixed price sources into getPricingModeLabel', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: SEED_RECIPES.length - 1 }), {
          minLength: 1,
          maxLength: 5,
        }),
        fc.integer({ min: 1, max: 4 }),
        fc.array(fc.constantFrom<PriceSource>('local', 'cached', 'live'), {
          minLength: 1,
          maxLength: 30,
        }),
        (recipeIndices, servings, sourcePattern) => {
          const days: MealPlanDay[] = recipeIndices.map((recipeIdx, dayIndex) => ({
            dayIndex,
            recipeId: SEED_RECIPES[recipeIdx]!.id,
            servings,
            locked: false,
          }));
          const recipesMap = new Map(SEED_RECIPES.map((r) => [r.id, r]));

          const localSummary = aggregateShoppingList(
            '2026-12-07',
            days,
            recipesMap,
            'dunnes',
            seedCatalogMap,
            seedPriceMap
          );
          expect(getPricingModeLabel(localSummary.items)).toBe('Everyday prices');

          const allLivePriceMap = new Map<string, StorePrice>();
          for (const [key, price] of seedPriceMap.entries()) {
            allLivePriceMap.set(key, { ...price, source: 'live' });
          }
          const liveSummary = aggregateShoppingList(
            '2026-12-07',
            days,
            recipesMap,
            'dunnes',
            seedCatalogMap,
            allLivePriceMap
          );
          expect(liveSummary.items.length).toBeGreaterThan(0);
          expect(getPricingModeLabel(liveSummary.items)).toBe('Live prices');

          const variedPriceMap = new Map<string, StorePrice>();
          let idx = 0;
          for (const [key, price] of seedPriceMap.entries()) {
            const source = sourcePattern[idx % sourcePattern.length]!;
            variedPriceMap.set(key, { ...price, source });
            idx += 1;
          }
          const variedSummary = aggregateShoppingList(
            '2026-12-07',
            days,
            recipesMap,
            'dunnes',
            seedCatalogMap,
            variedPriceMap
          );
          const expectedVaried =
            variedSummary.items.length === 0
              ? 'Everyday prices'
              : variedSummary.items.every((item) => item.priceSource === 'live')
                ? 'Live prices'
                : variedSummary.items.some((item) => item.priceSource === 'live')
                  ? 'Live & everyday prices'
                  : 'Everyday prices';
          expect(getPricingModeLabel(variedSummary.items)).toBe(expectedVaried);

          if (localSummary.items.length >= 2) {
            const mixedPriceMap = new Map<string, StorePrice>(seedPriceMap);
            const firstId = localSummary.items[0]!.ingredientId;
            const firstKey = priceKey('dunnes', firstId);
            const existing = mixedPriceMap.get(firstKey);
            if (existing) {
              mixedPriceMap.set(firstKey, { ...existing, source: 'live' });
              const mixedSummary = aggregateShoppingList(
                '2026-12-07',
                days,
                recipesMap,
                'dunnes',
                seedCatalogMap,
                mixedPriceMap
              );
              expect(getPricingModeLabel(mixedSummary.items)).toBe('Live & everyday prices');
            }
          }
        }
      ),
      { numRuns: 80 }
    );
  });
});
