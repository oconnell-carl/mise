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

    // Must never include recipes with unresolved unknown ingredients (cost & allergens are unknown)
    if (metrics.unknownIngredientIds.length > 0) continue;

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
 * Soft preference score for an already-eligible recipe based on favourites,
 * food priorities, kid-friendly toggle, and nutritional/macro targets.
 * Higher score = better match. Never overrides hard allergen/diet/appliance/budget invariants.
 */
export function scoreRecipeForSettings(
  eligible: EligibleRecipe,
  settings: HouseholdSettings
): number {
  const { recipe, metrics } = eligible;
  const nut = metrics.nutritionPerServing;
  const totalMin = recipe.prepMin + recipe.cookMin;
  const tags = new Set(recipe.dietaryTags);
  const priorities = settings.foodPriorities ?? [];
  const prioritySet = new Set(priorities);

  let score = 0;

  if (recipe.isFavorite) {
    score += 0.35;
  }

  if (settings.kidFriendly) {
    if (totalMin <= 40) score += 0.25;
    if (recipe.servings >= 4) score += 0.15;
    if (nut.kcal >= 350 && nut.kcal <= 700) score += 0.15;
  }

  for (const priority of prioritySet) {
    switch (priority) {
      case 'high-protein':
        if (nut.proteinG >= 35) score += 1.0;
        else if (nut.proteinG >= 25) score += 0.65;
        else if (tags.has('high-protein')) score += 0.5;
        break;
      case 'healthy':
        if (nut.kcal >= 350 && nut.kcal <= 650) score += 0.4;
        if (nut.fiberG >= 5) score += 0.35;
        if (nut.proteinG >= 22) score += 0.25;
        break;
      case 'low-carb':
        if (nut.carbsG <= 30) score += 1.0;
        else if (nut.carbsG <= 45) score += 0.55;
        break;
      case 'low-fat':
        if (nut.fatG <= 15) score += 1.0;
        else if (nut.fatG <= 22) score += 0.55;
        break;
      case 'low-calorie':
        if (nut.kcal <= 480) score += 1.0;
        else if (nut.kcal <= 580) score += 0.55;
        break;
      case 'lower-sugar':
        if (nut.carbsG <= 40 && nut.fiberG >= 4) score += 0.85;
        else if (nut.carbsG <= 50) score += 0.4;
        break;
      case 'high-fiber':
        if (nut.fiberG >= 8) score += 1.0;
        else if (nut.fiberG >= 5) score += 0.55;
        break;
      case 'anti-inflammatory':
        if (nut.fiberG >= 6) score += 0.45;
        if (tags.has('pescatarian') || tags.has('vegetarian') || tags.has('vegan')) score += 0.45;
        break;
      case 'plant-forward':
        if (tags.has('vegan')) score += 1.0;
        else if (tags.has('vegetarian')) score += 0.85;
        else if (nut.fiberG >= 7) score += 0.35;
        break;
      case 'meat-lover':
        if (!tags.has('vegetarian') && !tags.has('vegan') && nut.proteinG >= 25) score += 0.9;
        break;
      case 'quick-prep':
        if (totalMin <= 25) score += 1.0;
        else if (totalMin <= 35) score += 0.55;
        break;
      case 'family-favorites':
        if (recipe.servings >= 4 && totalMin <= 45) score += 0.75;
        break;
      case 'comfort-food':
        if (nut.kcal >= 520 || nut.carbsG >= 45) score += 0.75;
        break;
      case 'batch-cook':
        if (
          recipe.servings >= 4 &&
          (recipe.appliances.includes('slow-cooker') || recipe.appliances.includes('oven'))
        ) {
          score += 0.9;
        } else if (recipe.servings >= 4) {
          score += 0.4;
        }
        break;
      case 'budget':
        if (tags.has('budget')) score += 0.5;
        if (metrics.costPerServingEur <= 2.5) score += 0.7;
        else if (metrics.costPerServingEur <= 3.5) score += 0.35;
        break;
      default:
        break;
    }
  }

  const targets = settings.nutritionTargets;
  if (targets) {
    const macroBoost = prioritySet.has('macro-targets') ? 1.35 : 1.0;
    const closeness = (actual: number, target: number) =>
      Math.max(0, 1 - Math.abs(actual - target) / Math.max(1, target));

    const targetMealKcal =
      targets.perMealKcal ?? (targets.dailyKcal ? Math.round(targets.dailyKcal * 0.35) : undefined);

    if (targetMealKcal !== undefined) {
      score += closeness(nut.kcal, targetMealKcal) * 1.2 * macroBoost;
    }
    if (targets.proteinG !== undefined) {
      score += closeness(nut.proteinG, targets.proteinG) * 1.2 * macroBoost;
    }
    if (targets.carbsG !== undefined) {
      score += closeness(nut.carbsG, targets.carbsG) * 0.8 * macroBoost;
    }
    if (targets.fatG !== undefined) {
      score += closeness(nut.fatG, targets.fatG) * 0.8 * macroBoost;
    }
  }

  return score;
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
  seed = Date.now(),
  previousRecipeIds: string[] = []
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
        reason: `Locked meal on day ${d.dayIndex + 1} has unresolved ingredients or violates current allergen, dietary, or appliance filters.`,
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

  // Precompute soft preference scores (favourites, food priorities, nutrition targets, kid-friendly)
  const scoreById = new Map(eligible.map((e) => [e.recipe.id, scoreRecipeForSettings(e, settings)]));

  // When regenerating an existing week, deprioritise previously chosen unlocked recipes
  // whenever there are enough fresh alternatives, and use enough jitter so every refresh
  // feels genuinely new while still favouring household preferences.
  const prevSet = new Set(previousRecipeIds);
  const lockedRecipeIds = new Set(Array.from(lockedByDay.values()).map((d) => d.recipeId));
  const freshAlternativeCount = eligible.filter(
    (e) => !prevSet.has(e.recipe.id) && !lockedRecipeIds.has(e.recipe.id)
  ).length;
  const repeatPenalty = freshAlternativeCount >= openDayIndices.length ? 2.5 : freshAlternativeCount > 0 ? 1.25 : 0;

  // Start with a preference-ranked selection (with deterministic variety), then greedily swap down if over budget
  const rankedWithJitter = eligible.map((item) => {
    const baseScore = scoreById.get(item.recipe.id) ?? 0;
    const penalty = prevSet.has(item.recipe.id) ? repeatPenalty : 0;
    return {
      item,
      rank: baseScore - penalty + nextRand() * 1.5,
    };
  });
  rankedWithJitter.sort((a, b) => b.rank - a.rank);
  const shuffled = rankedWithJitter.map((r) => r.item);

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

  // Also keep a preference-sorted list for budget-reduction swaps before falling back to cheapest-first
  const sortedByScoreThenCost = [...eligible].sort((a, b) => {
    const diff = (scoreById.get(b.recipe.id) ?? 0) - (scoreById.get(a.recipe.id) ?? 0);
    if (Math.abs(diff) > 0.001) return diff;
    return a.metrics.totalCostEur - b.metrics.totalCostEur;
  });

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

    // First 30 iterations prefer higher-scoring cheaper options; after that converge directly via cheapest-first
    const pool = guard <= 30 ? sortedByScoreThenCost : sortedByCost;
    const cheaperUnused = pool.find(
      (e) => e.metrics.totalCostEur < maxCost - 0.001 && !chosenIdsNow.has(e.recipe.id)
    );
    const cheaperAny = pool.find((e) => e.metrics.totalCostEur < maxCost - 0.001);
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
    .sort((a, b) => {
      const scoreDiff = scoreRecipeForSettings(b, settings) - scoreRecipeForSettings(a, settings);
      if (Math.abs(scoreDiff) > 0.001) return scoreDiff;
      return a.metrics.totalCostEur - b.metrics.totalCostEur;
    });
}
