import { describe, it, expect } from 'vitest';
import {
  autoAssignDays,
  autoFillRemainingDays,
  buildQuizDeck,
  canPickWithinBudget,
} from '../src/shared/weeklyQuiz.js';
import { calculateRecipeMetrics, priceKey } from '../src/shared/calculations.js';
import {
  buildSeedRecipes,
  buildSeedStorePrices,
  SEED_INGREDIENTS,
} from '../src/server/seedData.js';
import {
  ALL_APPLIANCES,
  type HouseholdSettings,
  type MealPlanDay,
  type RecipeMetrics,
} from '../src/shared/types.js';

const now = '2026-12-07T00:00:00.000Z';
const catalogMap = new Map(SEED_INGREDIENTS.map((i) => [i.id, i]));
const priceMap = new Map(
  buildSeedStorePrices(now).map((p) => [priceKey(p.storeId, p.ingredientId), p])
);
const SEED_RECIPES = buildSeedRecipes(now);

const DEFAULT_SETTINGS: HouseholdSettings = {
  servings: 4,
  weeklyBudgetEur: 80,
  selectedStoreId: 'tesco-ie',
  dietaryPreferences: [],
  blockedAllergens: [],
  availableAppliances: [...ALL_APPLIANCES],
  onboardingCompleted: true,
};

function computeMetricsMap(settings: HouseholdSettings): Record<string, RecipeMetrics> {
  return Object.fromEntries(
    SEED_RECIPES.map((r) => [
      r.id,
      calculateRecipeMetrics(r, settings.servings, settings.selectedStoreId, catalogMap, priceMap),
    ])
  );
}

describe('weeklyQuiz domain logic', () => {
  it('excludes blocked allergens, dietary violations, unavailable appliances, and excluded IDs from the deck', () => {
    const settings: HouseholdSettings = {
      ...DEFAULT_SETTINGS,
      blockedAllergens: ['dairy', 'peanuts'],
      dietaryPreferences: ['vegetarian'],
      availableAppliances: ['hob'],
    };
    const metricsMap = computeMetricsMap(settings);
    const excludeFirst = SEED_RECIPES.find((r) => r.id === 'red-lentil-dahl')!.id;

    const deck = buildQuizDeck(
      SEED_RECIPES,
      settings,
      ['veggie-plant'],
      metricsMap,
      [excludeFirst]
    );

    expect(deck.length).toBeGreaterThan(0);
    for (const item of deck) {
      expect(item.recipe.id).not.toBe(excludeFirst);
      expect(item.metrics.allergens).not.toContain('dairy');
      expect(item.metrics.allergens).not.toContain('peanuts');
      expect(item.recipe.dietaryTags).toContain('vegetarian');
      expect(item.recipe.appliances.every((a) => a === 'hob')).toBe(true);
    }
  });

  it('ranks recipes matching selected weekly cravings ahead of non-matching recipes', () => {
    const settings: HouseholdSettings = { ...DEFAULT_SETTINGS };
    const metricsMap = computeMetricsMap(settings);

    const quickDeck = buildQuizDeck(SEED_RECIPES, settings, ['quick-weeknights'], metricsMap);
    expect(quickDeck.length).toBeGreaterThan(5);
    const topQuick = quickDeck[0]!;
    expect(topQuick.recipe.prepMin + topQuick.recipe.cookMin).toBeLessThanOrEqual(30);
    expect(topQuick.matchedCravings).toContain('quick-weeknights');

    const spicyDeck = buildQuizDeck(SEED_RECIPES, settings, ['spicy-bold'], metricsMap);
    expect(spicyDeck[0]!.matchedCravings).toContain('spicy-bold');

    const veggieDeck = buildQuizDeck(SEED_RECIPES, settings, ['veggie-plant'], metricsMap);
    expect(
      veggieDeck[0]!.recipe.dietaryTags.includes('vegan') ||
        veggieDeck[0]!.recipe.dietaryTags.includes('vegetarian')
    ).toBe(true);
  });

  it('enforces hard budget feasibility in canPickWithinBudget', () => {
    // Budget €50, already spent €20, 3 slots left AFTER this pick, cheapest dish is €6
    // Reserve for remaining 3 slots = €18 -> max allowed for this pick = €12
    const ok = canPickWithinBudget(20, 12, 3, 6, 50);
    expect(ok.allowed).toBe(true);
    expect(ok.maxAllowedCandidateCost).toBe(12);
    expect(ok.projectedMinTotal).toBe(50);

    const blocked = canPickWithinBudget(20, 12.5, 3, 6, 50);
    expect(blocked.allowed).toBe(false);
    expect(blocked.maxAllowedCandidateCost).toBe(12);
    expect(blocked.projectedMinTotal).toBe(50.5);

    // Final slot (0 remaining after pick)
    const lastSlot = canPickWithinBudget(42, 8, 0, 6, 50);
    expect(lastSlot.allowed).toBe(true);
    expect(lastSlot.maxAllowedCandidateCost).toBe(8);
  });

  it('assigns quicker dishes to Mon–Thu and longer/project dishes to Fri–Sun while preserving locked days', () => {
    const selected = [
      SEED_RECIPES.find((r) => r.id === 'black-bean-sweet-potato-chilli')!, // 250m slow cooker
      SEED_RECIPES.find((r) => r.id === 'beef-bolognese')!, // 40m
      SEED_RECIPES.find((r) => r.id === 'lemon-herb-cod-potatoes')!, // 40m oven
      SEED_RECIPES.find((r) => r.id === 'mushroom-egg-fried-rice')!, // 17m
      SEED_RECIPES.find((r) => r.id === 'chickpea-spinach-curry')!, // 23m
      SEED_RECIPES.find((r) => r.id === 'honey-soy-salmon-bowls')!, // 23m
    ];

    const lockedDays: MealPlanDay[] = [
      { dayIndex: 2, recipeId: 'tuscan-chicken-pasta', servings: 4, locked: true },
    ];

    const days = autoAssignDays(selected, lockedDays, 4);
    expect(days).toHaveLength(7);
    expect(days.map((d) => d.dayIndex)).toEqual([0, 1, 2, 3, 4, 5, 6]);

    // Wednesday (dayIndex 2) remains locked
    expect(days[2]).toEqual(lockedDays[0]);

    // Quickest dishes placed on Mon, Tue, Thu (indices 0, 1, 3)
    const weekdayRecipes = [days[0]!, days[1]!, days[3]!].map(
      (d) => SEED_RECIPES.find((r) => r.id === d.recipeId)!
    );
    const weekendRecipes = [days[4]!, days[5]!, days[6]!].map(
      (d) => SEED_RECIPES.find((r) => r.id === d.recipeId)!
    );

    const maxWeekdayMin = Math.max(...weekdayRecipes.map((r) => r.prepMin + r.cookMin));
    const minWeekendMin = Math.min(...weekendRecipes.map((r) => r.prepMin + r.cookMin));
    expect(maxWeekdayMin).toBeLessThanOrEqual(minWeekendMin);
    expect(weekendRecipes.some((r) => r.id === 'black-bean-sweet-potato-chilli')).toBe(true);
  });

  it('auto-fills remaining days strictly within the remaining budget cap', () => {
    const settings: HouseholdSettings = {
      ...DEFAULT_SETTINGS,
      weeklyBudgetEur: 55,
      servings: 4,
    };
    const metricsMap = computeMetricsMap(settings);
    const deck = buildQuizDeck(SEED_RECIPES, settings, ['budget-stretcher'], metricsMap);

    const firstPick = deck[0]!;
    const result = autoFillRemainingDays(
      [firstPick.recipe],
      deck,
      6,
      firstPick.metrics.totalCostEur,
      settings.weeklyBudgetEur
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.filledRecipes).toHaveLength(7);
      expect(result.totalCostEur).toBeLessThanOrEqual(settings.weeklyBudgetEur + 0.001);
    }

    // Impossible budget returns ok: false
    const impossible = autoFillRemainingDays(
      [firstPick.recipe],
      deck,
      6,
      firstPick.metrics.totalCostEur,
      10
    );
    expect(impossible.ok).toBe(false);
  });
});
