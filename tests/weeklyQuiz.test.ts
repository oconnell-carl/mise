import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  WeeklyQuizFlow,
  getQuizBudgetSliderPct,
  stepQuizBudget,
} from '../src/client/components/WeeklyQuizFlow.js';
import {
  autoAssignDays,
  autoFillRemainingDays,
  buildQuizDeck,
  canPickFromDeckWithinBudget,
  canPickWithinBudget,
} from '../src/shared/weeklyQuiz.js';
import { calculateRecipeMetrics, priceKey } from '../src/shared/calculations.js';
import { round2 } from '../src/shared/units.js';
import {
  buildSeedRecipes,
  buildSeedStorePrices,
  SEED_INGREDIENTS,
} from '../src/server/seedData.js';
import {
  ALL_APPLIANCES,
  MAX_WEEKLY_BUDGET_EUR,
  MIN_WEEKLY_BUDGET_EUR,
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
    const ok = canPickWithinBudget(20, 12, 3, 6, 50);
    expect(ok.allowed).toBe(true);
    expect(ok.maxAllowedCandidateCost).toBe(12);
    expect(ok.projectedMinTotal).toBe(50);

    const blocked = canPickWithinBudget(20, 12.5, 3, 6, 50);
    expect(blocked.allowed).toBe(false);
    expect(blocked.maxAllowedCandidateCost).toBe(12);
    expect(blocked.projectedMinTotal).toBe(50.5);

    const lastSlot = canPickWithinBudget(42, 8, 0, 6, 50);
    expect(lastSlot.allowed).toBe(true);
    expect(lastSlot.maxAllowedCandidateCost).toBe(8);
  });

  it('reserves distinct available recipes instead of reusing a picked cheapest dish', () => {
    const settings: HouseholdSettings = { ...DEFAULT_SETTINGS, weeklyBudgetEur: 60 };
    const metricsMap = computeMetricsMap(settings);
    const deck = buildQuizDeck(SEED_RECIPES, settings, [], metricsMap);
    const byId = (id: string) => deck.find((item) => item.recipe.id === id)!;

    const picked = [
      byId('weissman-garlic-butter-steak-bites'),
      byId('weissman-birria-beef-tacos'),
      byId('ba-crispy-salmon-coconut-rice'),
      byId('babish-cacio-e-pepe'),
    ];
    const candidate = byId('babish-aglio-e-olio');
    const runningCost = round2(
      picked.reduce((sum, item) => sum + item.metrics.totalCostEur, 0)
    );
    const availableAfterPick = deck.filter(
      (item) => ![...picked, candidate].some((used) => used.recipe.id === item.recipe.id)
    );

    const repeatedCheapest = Math.min(...deck.map((item) => item.metrics.totalCostEur));
    expect(
      canPickWithinBudget(
        runningCost,
        candidate.metrics.totalCostEur,
        2,
        repeatedCheapest,
        60
      ).allowed
    ).toBe(true);

    const distinctCheck = canPickFromDeckWithinBudget(
      runningCost,
      candidate.metrics.totalCostEur,
      availableAfterPick,
      2,
      60
    );
    expect(distinctCheck.allowed).toBe(false);
    expect(distinctCheck.projectedMinTotal).toBeGreaterThan(60);

    const impossible = autoFillRemainingDays(
      [...picked, candidate].map((item) => item.recipe),
      deck,
      2,
      round2(runningCost + candidate.metrics.totalCostEur),
      60
    );
    expect(impossible.ok).toBe(false);
    if (impossible.ok) {
      expect(new Set(impossible.filledRecipes.map((r) => r.id)).size).toBe(7);
    }
  });

  it('assigns quicker dishes to Mon–Thu and longer/project dishes to Fri–Sun while preserving locked days', () => {
    const selected = [
      SEED_RECIPES.find((r) => r.id === 'black-bean-sweet-potato-chilli')!,
      SEED_RECIPES.find((r) => r.id === 'beef-bolognese')!,
      SEED_RECIPES.find((r) => r.id === 'lemon-herb-cod-potatoes')!,
      SEED_RECIPES.find((r) => r.id === 'mushroom-egg-fried-rice')!,
      SEED_RECIPES.find((r) => r.id === 'chickpea-spinach-curry')!,
      SEED_RECIPES.find((r) => r.id === 'honey-soy-salmon-bowls')!,
    ];

    const lockedDays: MealPlanDay[] = [
      { dayIndex: 2, recipeId: 'tuscan-chicken-pasta', servings: 4, locked: true },
    ];

    const days = autoAssignDays(selected, lockedDays, 4);
    expect(days).toHaveLength(7);
    expect(days.map((d) => d.dayIndex)).toEqual([0, 1, 2, 3, 4, 5, 6]);

    expect(days[2]).toEqual(lockedDays[0]);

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
      expect(new Set(result.filledRecipes.map((r) => r.id)).size).toBe(7);
      expect(result.totalCostEur).toBeLessThanOrEqual(settings.weeklyBudgetEur + 0.001);
    }

    const impossible = autoFillRemainingDays(
      [firstPick.recipe],
      deck,
      6,
      firstPick.metrics.totalCostEur,
      10
    );
    expect(impossible.ok).toBe(false);
  });

  it('excludes recipes with unresolved unknown ingredients from the quiz deck', () => {
    const unknownRecipe = {
      ...SEED_RECIPES[0]!,
      id: 'quiz-unknown-recipe',
      title: 'Mystery Noodle Bowl',
      ingredients: [
        {
          id: 'ing-u1',
          ingredientId: 'unregistered-sauce',
          name: 'Unregistered sauce',
          quantity: 60,
          unit: 'ml' as const,
          orderIndex: 0,
        },
      ],
    };
    const settings: HouseholdSettings = {
      ...DEFAULT_SETTINGS,
      weeklyBudgetEur: 120,
      blockedAllergens: ['peanuts'],
    };
    const allRecipes = [unknownRecipe, ...SEED_RECIPES];
    const metricsMap = Object.fromEntries(
      allRecipes.map((r) => [
        r.id,
        calculateRecipeMetrics(r, settings.servings, settings.selectedStoreId, catalogMap, priceMap),
      ])
    );

    const deck = buildQuizDeck(allRecipes, settings, ['quick-weeknights'], metricsMap);
    expect(deck.some((item) => item.recipe.id === unknownRecipe.id)).toBe(false);
  });
});

describe('WeeklyQuizFlow budget bounds', () => {
  it.each([10, 12.5, 25, 250, 1000])(
    'renders €10–€1000 slider bounds and preserves saved weeklyBudgetEur of €%s without clamping',
    (savedBudget) => {
      const settings: HouseholdSettings = {
        ...DEFAULT_SETTINGS,
        weeklyBudgetEur: savedBudget,
      };
      const metricsMap = computeMetricsMap(settings);

      const html = renderToStaticMarkup(
        createElement(WeeklyQuizFlow, {
          weekStart: '2026-12-07',
          weekRangeLabel: '7–13 Dec',
          settings,
          recipes: SEED_RECIPES,
          metricsByRecipeId: metricsMap,
          existingPlan: null,
          onUpdateSettings: async () => {},
          onSavePlan: async () => {},
          onClose: () => {},
        })
      );

      expect(html).toContain(`min="${MIN_WEEKLY_BUDGET_EUR}"`);
      expect(html).toContain(`max="${MAX_WEEKLY_BUDGET_EUR}"`);
      expect(html).toContain(`value="${savedBudget}"`);
      expect(html).toContain(`€${savedBudget.toFixed(2)}`);
    }
  );

  it('renders an off-grid saved €87 budget on the slider with step="1" and value="87"', () => {
    const settings: HouseholdSettings = {
      ...DEFAULT_SETTINGS,
      weeklyBudgetEur: 87,
    };
    const metricsMap = computeMetricsMap(settings);

    const html = renderToStaticMarkup(
      createElement(WeeklyQuizFlow, {
        weekStart: '2026-12-07',
        weekRangeLabel: '7–13 Dec',
        settings,
        recipes: SEED_RECIPES,
        metricsByRecipeId: metricsMap,
        existingPlan: null,
        onUpdateSettings: async () => {},
        onSavePlan: async () => {},
        onClose: () => {},
      })
    );
    const sliderMatch = html.match(
      /<input[^>]*aria-label="Weekly budget in euros"[^>]*>/
    );

    expect(sliderMatch).not.toBeNull();
    const sliderTag = sliderMatch![0];
    expect(sliderTag).toContain('type="range"');
    expect(sliderTag).toContain(`min="${MIN_WEEKLY_BUDGET_EUR}"`);
    expect(sliderTag).toContain(`max="${MAX_WEEKLY_BUDGET_EUR}"`);
    expect(sliderTag).toContain('step="1"');
    expect(sliderTag).toContain('value="87"');
    expect(html).toContain('€87.00');
  });

  it('steps budget within shared €10–€1000 bounds without jumping into the old €30–€200 range', () => {
    expect(MIN_WEEKLY_BUDGET_EUR).toBe(10);
    expect(MAX_WEEKLY_BUDGET_EUR).toBe(1000);

    expect(stepQuizBudget(10, -5)).toBe(10);
    expect(stepQuizBudget(12.5, -5)).toBe(10);
    expect(stepQuizBudget(25, -5)).toBe(20);
    expect(stepQuizBudget(25, 5)).toBe(30);
    expect(stepQuizBudget(87, -5)).toBe(82);
    expect(stepQuizBudget(87, 5)).toBe(92);
    expect(stepQuizBudget(250, -5)).toBe(245);
    expect(stepQuizBudget(250, 5)).toBe(255);
    expect(stepQuizBudget(998, 5)).toBe(1000);
    expect(stepQuizBudget(1000, 5)).toBe(1000);
  });

  it('computes slider fill percentage across €10–€1000', () => {
    expect(getQuizBudgetSliderPct(10)).toBe(0);
    expect(getQuizBudgetSliderPct(1000)).toBe(100);
    expect(getQuizBudgetSliderPct(25)).toBeGreaterThan(0);
    expect(getQuizBudgetSliderPct(25)).toBeLessThan(5);
    expect(getQuizBudgetSliderPct(250)).toBeGreaterThan(20);
    expect(getQuizBudgetSliderPct(250)).toBeLessThan(30);
  });
});
