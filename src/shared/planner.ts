import type {
  HouseholdSettings,
  IngredientCatalogItem,
  MealPlanDay,
  Recipe,
  RecipeMetrics,
  StorePrice,
} from './types.js';
import { calculateRecipeMetrics } from './calculations.js';
import { round2 } from './units.js';

export interface EligibleRecipe {
  recipe: Recipe;
  metrics: RecipeMetrics;
}

export type PlanGenerationResult =
  | {
      ok: true;
      days: MealPlanDay[];
      totalCostEur: number;
      remainingBudgetEur: number;
    }
  | {
      ok: false;
      reason: string;
      eligibleCount: number;
      minimumPossibleCostEur?: number;
    };

/**
 * Filter recipes strictly by blocked allergens (from actual ingredients),
 * dietary preferences, and available kitchen appliances.
 */
export function filterEligibleRecipes(
  recipes: Recipe[],
  settings: HouseholdSettings,
  catalogMap: Map<string, IngredientCatalogItem>,
  priceMap: Map<string, StorePrice>
): EligibleRecipe[] {
  const blocked = new Set(settings.blockedAllergens);
  const availableAppliances = new Set(settings.availableAppliances);
  const requiredDiets = settings.dietaryPreferences;

  const eligible: EligibleRecipe[] = [];

  for (const recipe of recipes) {
    const metrics = calculateRecipeMetrics(
      recipe,
      settings.servings,
      settings.selectedStoreId,
      catalogMap,
      priceMap
    );

    // Must never include a blocked allergen
    if (metrics.allergens.some((a) => blocked.has(a))) continue;

    // Must satisfy all selected dietary preferences
    if (requiredDiets.length > 0) {
      const tags = new Set(recipe.dietaryTags);
      if (!requiredDiets.every((d) => tags.has(d))) continue;
    }

    // Must only require appliances the household owns
    if (availableAppliances.size > 0 && recipe.appliances.length > 0) {
      if (!recipe.appliances.every((app) => availableAppliances.has(app))) continue;
    }

    eligible.push({ recipe, metrics });
  }

  return eligible;
}

/**
 * Generate a 7-day weekly meal plan that strictly stays <= settings.weeklyBudgetEur
 * and never violates blocked allergens, dietary rules, or available appliances.
 */
export function generateWeeklyPlan(
  recipes: Recipe[],
  settings: HouseholdSettings,
  catalogMap: Map<string, IngredientCatalogItem>,
  priceMap: Map<string, StorePrice>,
  lockedDays: MealPlanDay[] = [],
  seed = Date.now()
): PlanGenerationResult {
  const eligible = filterEligibleRecipes(recipes, settings, catalogMap, priceMap);

  if (eligible.length === 0) {
    return {
      ok: false,
      reason:
        'No recipes match your current allergen exclusions, dietary filters, and available appliances.',
      eligibleCount: 0,
    };
  }

  const eligibleById = new Map(eligible.map((e) => [e.recipe.id, e]));
  const lockedByDay = new Map<number, MealPlanDay>();
  let lockedCost = 0;

  for (const d of lockedDays) {
    if (!d.locked || d.dayIndex < 0 || d.dayIndex > 6) continue;
    const match = eligibleById.get(d.recipeId);
    if (!match) {
      return {
        ok: false,
        reason: `Locked meal on day ${d.dayIndex + 1} violates current allergen, dietary, or appliance filters.`,
        eligibleCount: eligible.length,
      };
    }
    lockedByDay.set(d.dayIndex, d);
    lockedCost += calculateRecipeMetrics(
      match.recipe,
      d.servings,
      settings.selectedStoreId,
      catalogMap,
      priceMap
    ).totalCostEur;
  }

  const openDayIndices = [0, 1, 2, 3, 4, 5, 6].filter((i) => !lockedByDay.has(i));
  const sortedByCost = [...eligible].sort((a, b) => a.metrics.totalCostEur - b.metrics.totalCostEur);

  // Check absolute minimum possible cost (even with repeats)
  const cheapestCost = sortedByCost[0]!.metrics.totalCostEur;
  const minPossible = round2(lockedCost + openDayIndices.length * cheapestCost);
  if (minPossible > settings.weeklyBudgetEur + 0.001) {
    return {
      ok: false,
      reason: `Weekly budget cap (€${settings.weeklyBudgetEur.toFixed(2)}) is below the minimum possible cost (€${minPossible.toFixed(2)}) for ${settings.servings} servings.`,
      eligibleCount: eligible.length,
      minimumPossibleCostEur: minPossible,
    };
  }

  // Deterministic PRNG for variety across regenerations
  let state = seed >>> 0 || 1;
  const nextRand = () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0xffffffff;
  };

  // Start with a varied shuffled selection, then greedily swap down to cheaper options if over budget
  const shuffled = [...eligible].sort((a, b) => {
    // Give favourites a gentle boost while keeping variety
    const favA = a.recipe.isFavorite ? -0.15 : 0;
    const favB = b.recipe.isFavorite ? -0.15 : 0;
    return nextRand() + favA - (nextRand() + favB);
  });

  const usedIds = new Set(Array.from(lockedByDay.values()).map((d) => d.recipeId));
  const chosen = new Map<number, EligibleRecipe>();

  for (const dayIdx of openDayIndices) {
    const unused = shuffled.find((e) => !usedIds.has(e.recipe.id));
    const pick = unused ?? shuffled[dayIdx % shuffled.length]!;
    chosen.set(dayIdx, pick);
    usedIds.add(pick.recipe.id);
  }

  const currentTotal = () =>
    round2(
      lockedCost +
        Array.from(chosen.values()).reduce((sum, item) => sum + item.metrics.totalCostEur, 0)
    );

  // If over budget, iteratively replace the most expensive open day with a cheaper eligible recipe
  let guard = 0;
  while (currentTotal() > settings.weeklyBudgetEur + 0.001 && guard < 100) {
    guard++;
    // Find most expensive open day
    let maxDay = openDayIndices[0]!;
    let maxCost = -1;
    for (const dayIdx of openDayIndices) {
      const c = chosen.get(dayIdx)!.metrics.totalCostEur;
      if (c > maxCost) {
        maxCost = c;
        maxDay = dayIdx;
      }
    }

    const chosenIdsNow = new Set(Array.from(chosen.values()).map((e) => e.recipe.id));
    for (const d of lockedByDay.values()) chosenIdsNow.add(d.recipeId);

    // Prefer an unused cheaper recipe first; if none, allow cheapest recipe overall
    const cheaperUnused = sortedByCost.find(
      (e) => e.metrics.totalCostEur < maxCost - 0.001 && !chosenIdsNow.has(e.recipe.id)
    );
    const cheaperAny = sortedByCost.find((e) => e.metrics.totalCostEur < maxCost - 0.001);
    const replacement = cheaperUnused ?? cheaperAny;

    if (!replacement) break;
    chosen.set(maxDay, replacement);
  }

  const finalTotal = currentTotal();
  if (finalTotal > settings.weeklyBudgetEur + 0.001) {
    return {
      ok: false,
      reason: `Could not fit 7 meals within €${settings.weeklyBudgetEur.toFixed(2)}. Minimum possible is €${minPossible.toFixed(2)}.`,
      eligibleCount: eligible.length,
      minimumPossibleCostEur: minPossible,
    };
  }

  const days: MealPlanDay[] = [0, 1, 2, 3, 4, 5, 6].map((dayIndex) => {
    const locked = lockedByDay.get(dayIndex);
    if (locked) return locked;
    const pick = chosen.get(dayIndex)!;
    return {
      dayIndex,
      recipeId: pick.recipe.id,
      servings: settings.servings,
      locked: false,
    };
  });

  return {
    ok: true,
    days,
    totalCostEur: finalTotal,
    remainingBudgetEur: round2(settings.weeklyBudgetEur - finalTotal),
  };
}

/**
 * Find eligible swap candidates for a given day that keep the weekly plan under budget.
 */
export function findSwapCandidates(
  days: MealPlanDay[],
  dayIndex: number,
  recipes: Recipe[],
  settings: HouseholdSettings,
  catalogMap: Map<string, IngredientCatalogItem>,
  priceMap: Map<string, StorePrice>
): EligibleRecipe[] {
  const eligible = filterEligibleRecipes(recipes, settings, catalogMap, priceMap);
  const recipesById = new Map(recipes.map((r) => [r.id, r]));

  let otherDaysCost = 0;
  let currentRecipeId = '';
  for (const d of days) {
    if (d.dayIndex === dayIndex) {
      currentRecipeId = d.recipeId;
      continue;
    }
    const r = recipesById.get(d.recipeId);
    if (!r) continue;
    otherDaysCost += calculateRecipeMetrics(
      r,
      d.servings,
      settings.selectedStoreId,
      catalogMap,
      priceMap
    ).totalCostEur;
  }

  const maxAllowedForDay = round2(settings.weeklyBudgetEur - otherDaysCost);

  return eligible
    .filter((e) => e.recipe.id !== currentRecipeId && e.metrics.totalCostEur <= maxAllowedForDay + 0.001)
    .sort((a, b) => a.metrics.totalCostEur - b.metrics.totalCostEur);
}
