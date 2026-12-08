import type {
  HouseholdSettings,
  MealPlanDay,
  Recipe,
  RecipeMetrics,
} from './types.js';
import { scoreRecipeForSettings } from './planner.js';
import { round2 } from './units.js';

export type QuizCravingId =
  | 'quick-weeknights'
  | 'comfort-pasta'
  | 'spicy-bold'
  | 'high-protein'
  | 'veggie-plant'
  | 'chef-specials'
  | 'budget-stretcher';

export interface QuizCravingOption {
  id: QuizCravingId;
  label: string;
  shortLabel: string;
  emoji: string;
  hint: string;
}

export const QUIZ_CRAVINGS: QuizCravingOption[] = [
  {
    id: 'quick-weeknights',
    label: 'Quick Weeknights ≤30m',
    shortLabel: 'Quick ≤30m',
    emoji: '⚡',
    hint: 'On the table in 30 mins or less',
  },
  {
    id: 'comfort-pasta',
    label: 'Comfort & Pasta',
    shortLabel: 'Comfort',
    emoji: '🍝',
    hint: 'Hearty bowls, pasta & cosy classics',
  },
  {
    id: 'spicy-bold',
    label: 'Spicy & Bold',
    shortLabel: 'Spicy & Bold',
    emoji: '🌶️',
    hint: 'Curries, chillies, fajitas & big flavour',
  },
  {
    id: 'high-protein',
    label: 'High Protein',
    shortLabel: 'High Protein',
    emoji: '💪',
    hint: '30g+ protein per serving',
  },
  {
    id: 'veggie-plant',
    label: 'Veggie / Plant-Forward',
    shortLabel: 'Veggie',
    emoji: '🌿',
    hint: 'Vegetarian & vegan favourites',
  },
  {
    id: 'chef-specials',
    label: 'Chef Specials',
    shortLabel: 'Chef Special',
    emoji: '👨‍🍳',
    hint: 'Babish, Weissman, Bon Appétit & weekend projects',
  },
  {
    id: 'budget-stretcher',
    label: 'Budget Stretcher',
    shortLabel: 'Budget',
    emoji: '💶',
    hint: 'Great value per serving',
  },
];

export interface QuizDeckItem {
  recipe: Recipe;
  metrics: RecipeMetrics;
  score: number;
  matchedCravings: QuizCravingId[];
}

export interface BudgetFeasibilityResult {
  allowed: boolean;
  maxAllowedCandidateCost: number;
  projectedMinTotal: number;
}

export type AutoFillResult =
  | {
      ok: true;
      filledRecipes: Recipe[];
      totalCostEur: number;
    }
  | {
      ok: false;
      reason: string;
    };

const COMFORT_PASTA_RE = /\b(pasta|spaghetti|penne|rag[uù]|bolognese|creamy|noodle|lasagne|risotto|pie|mash|stew|chilli|chili|roast)\b/i;
const SPICY_BOLD_RE = /\b(spic[ey]|curry|chilli|chili|fajita|burrito|dahl|dal|shakshuka|chorizo|paprika|cumin|garam|ginger|peanut|jalape[nñ]o|harissa|gochujang|sriracha|szechuan|sichuan|tikka|masala)\b/i;
const CHEF_SPECIAL_RE = /\b(babish|weissman|bon app[eé]tit|kenji|serious eats|ottolenghi|rag[uù]|slow-cooker|brais|confit|glaze|caramelis|carameliz|tuscan|shakshuka|traybake)\b/i;

function recipeText(recipe: Recipe): string {
  const ingNames = recipe.ingredients.map((i) => i.name).join(' ');
  return `${recipe.title} ${recipe.description} ${recipe.sourceUrl ?? ''} ${ingNames}`;
}

/**
 * Compute how strongly a recipe matches a single weekly craving.
 * Returns a positive boost if it matches, 0 otherwise.
 */
export function scoreCravingMatch(
  recipe: Recipe,
  metrics: RecipeMetrics,
  craving: QuizCravingId
): number {
  const totalMin = recipe.prepMin + recipe.cookMin;
  const tags = new Set(recipe.dietaryTags);
  const text = recipeText(recipe);
  const nut = metrics.nutritionPerServing;

  switch (craving) {
    case 'quick-weeknights':
      if (totalMin <= 20) return 2.2;
      if (totalMin <= 30) return 1.6;
      return 0;

    case 'comfort-pasta':
      if (COMFORT_PASTA_RE.test(text)) return 2.0;
      if (nut.kcal >= 520 && nut.carbsG >= 45) return 1.0;
      return 0;

    case 'spicy-bold':
      if (SPICY_BOLD_RE.test(text)) return 2.0;
      return 0;

    case 'high-protein':
      if (nut.proteinG >= 35) return 2.2;
      if (nut.proteinG >= 28 || tags.has('high-protein')) return 1.5;
      return 0;

    case 'veggie-plant':
      if (tags.has('vegan')) return 2.2;
      if (tags.has('vegetarian')) return 1.8;
      return 0;

    case 'chef-specials':
      if (CHEF_SPECIAL_RE.test(text)) return 2.0;
      if (totalMin >= 38 || recipe.appliances.includes('slow-cooker')) return 1.3;
      return 0;

    case 'budget-stretcher':
      if (tags.has('budget') && metrics.costPerServingEur <= 2.5) return 2.2;
      if (tags.has('budget') || metrics.costPerServingEur <= 2.5) return 1.6;
      if (metrics.costPerServingEur <= 3.2) return 0.9;
      return 0;

    default:
      return 0;
  }
}

/**
 * Filter eligible recipes (strictly excluding blocked allergens, unavailable
 * appliances, dietary violations, and any excluded IDs) and rank them by
 * this week's cravings + household settings preferences.
 */
export function buildQuizDeck(
  recipes: Recipe[],
  settings: HouseholdSettings,
  cravings: QuizCravingId[],
  metricsByRecipeId: Record<string, RecipeMetrics>,
  excludeIds: Iterable<string> = []
): QuizDeckItem[] {
  const blocked = new Set(settings.blockedAllergens);
  const availableAppliances = new Set(settings.availableAppliances);
  const requiredDiets = settings.dietaryPreferences;
  const excluded = new Set(excludeIds);
  const uniqueCravings = Array.from(new Set(cravings));

  const deck: QuizDeckItem[] = [];

  for (const recipe of recipes) {
    if (excluded.has(recipe.id)) continue;

    const metrics = metricsByRecipeId[recipe.id];
    if (!metrics) continue;

    // Hard invariant: never include recipes with unresolved unknown ingredients
    if (metrics.unknownIngredientIds.length > 0) continue;

    // Hard invariant: never include a blocked allergen
    if (metrics.allergens.some((a) => blocked.has(a))) continue;

    // Hard invariant: must satisfy all selected dietary preferences
    if (requiredDiets.length > 0) {
      const tags = new Set(recipe.dietaryTags);
      if (!requiredDiets.every((d) => tags.has(d))) continue;
    }

    // Hard invariant: must only require appliances the household owns
    if (availableAppliances.size > 0 && recipe.appliances.length > 0) {
      if (!recipe.appliances.every((app) => availableAppliances.has(app))) continue;
    }

    const baseScore = scoreRecipeForSettings({ recipe, metrics }, settings);
    let cravingScore = 0;
    const matchedCravings: QuizCravingId[] = [];

    for (const craving of uniqueCravings) {
      const match = scoreCravingMatch(recipe, metrics, craving);
      if (match > 0) {
        cravingScore += match;
        matchedCravings.push(craving);
      }
    }

    deck.push({
      recipe,
      metrics,
      score: round2(baseScore + cravingScore),
      matchedCravings,
    });
  }

  deck.sort((a, b) => {
    const scoreDiff = b.score - a.score;
    if (Math.abs(scoreDiff) > 0.001) return scoreDiff;
    const costDiff = a.metrics.totalCostEur - b.metrics.totalCostEur;
    if (Math.abs(costDiff) > 0.001) return costDiff;
    return a.recipe.title.localeCompare(b.recipe.title);
  });

  return deck;
}

/**
 * Hard budget-feasibility guard: guarantees that picking `candidateCost`
 * still leaves enough budget to complete `remainingSlotsAfterPick` dinners
 * using at least the cheapest eligible recipe while staying <= `budgetCap`.
 */
export function canPickWithinBudget(
  currentSelectedCost: number,
  candidateCost: number,
  remainingSlotsAfterPick: number,
  cheapestEligibleCost: number,
  budgetCap: number
): BudgetFeasibilityResult {
  const safeRemainingSlots = Math.max(0, Math.floor(remainingSlotsAfterPick));
  const minReservedForRest = safeRemainingSlots * Math.max(0, cheapestEligibleCost);
  const projectedMinTotal = round2(currentSelectedCost + candidateCost + minReservedForRest);
  const maxAllowedCandidateCost = round2(
    Math.max(0, budgetCap - currentSelectedCost - minReservedForRest)
  );
  const allowed = projectedMinTotal <= budgetCap + 0.001;

  return {
    allowed,
    maxAllowedCandidateCost,
    projectedMinTotal,
  };
}

/** Minimum cost of filling every slot with a different recipe from the supplied deck. */
export function minimumCostForSlots(
  eligibleDeck: QuizDeckItem[],
  slots: number
): number | null {
  const count = Math.max(0, Math.floor(slots));
  if (count === 0) return 0;
  if (eligibleDeck.length < count) return null;
  const cheapest = eligibleDeck
    .map((item) => item.metrics.totalCostEur)
    .sort((a, b) => a - b)
    .slice(0, count);
  return round2(cheapest.reduce((sum, cost) => sum + cost, 0));
}

/** Check a pick against the distinct recipes that remain selectable after that pick. */
export function canPickFromDeckWithinBudget(
  currentSelectedCost: number,
  candidateCost: number,
  availableAfterPick: QuizDeckItem[],
  remainingSlotsAfterPick: number,
  budgetCap: number
): BudgetFeasibilityResult {
  const slots = Math.max(0, Math.floor(remainingSlotsAfterPick));
  const reserve = minimumCostForSlots(availableAfterPick, slots);
  if (reserve === null) {
    return {
      allowed: false,
      maxAllowedCandidateCost: 0,
      projectedMinTotal: round2(currentSelectedCost + candidateCost),
    };
  }
  return canPickWithinBudget(
    currentSelectedCost,
    candidateCost,
    slots,
    slots > 0 ? reserve / slots : 0,
    budgetCap
  );
}

/**
 * Compute how suitable a recipe is for a weekend (Fri–Sun) slot vs a quick weeknight (Mon–Thu).
 * Higher score = more of a weekend/project dish.
 */
function weekendWeight(recipe: Recipe): number {
  const totalMin = recipe.prepMin + recipe.cookMin;
  let weight = totalMin;
  if (recipe.appliances.includes('slow-cooker')) weight += 30;
  if (recipe.appliances.includes('oven') && totalMin >= 35) weight += 10;
  if (CHEF_SPECIAL_RE.test(recipeText(recipe))) weight += 15;
  return weight;
}

/**
 * Assign selected recipes into the 7-day week (0 = Mon .. 6 = Sun),
 * keeping pre-locked days pinned and placing quicker dishes on Mon–Thu
 * and longer/project dishes on Fri–Sun.
 */
export function autoAssignDays(
  selectedRecipes: Recipe[],
  lockedDays: MealPlanDay[] = [],
  defaultServings = 4
): MealPlanDay[] {
  const lockedByDay = new Map<number, MealPlanDay>();
  for (const d of lockedDays) {
    if (d.locked && d.dayIndex >= 0 && d.dayIndex <= 6) {
      lockedByDay.set(d.dayIndex, d);
    }
  }

  const openWeekdays = [0, 1, 2, 3].filter((i) => !lockedByDay.has(i));
  const openWeekends = [4, 5, 6].filter((i) => !lockedByDay.has(i));
  const openSlotCount = openWeekdays.length + openWeekends.length;

  // Sort selected recipes from quickest weeknight -> most weekend/project-like
  const sorted = [...selectedRecipes].slice(0, openSlotCount).sort((a, b) => {
    const diff = weekendWeight(a) - weekendWeight(b);
    if (diff !== 0) return diff;
    return a.prepMin + a.cookMin - (b.prepMin + b.cookMin);
  });

  const assigned = new Map<number, MealPlanDay>(lockedByDay);

  // Assign quickest dishes to Mon–Thu
  const weekdayPicks = sorted.slice(0, openWeekdays.length);
  openWeekdays.forEach((dayIndex, idx) => {
    const recipe = weekdayPicks[idx];
    if (!recipe) return;
    assigned.set(dayIndex, {
      dayIndex,
      recipeId: recipe.id,
      servings: defaultServings,
      locked: false,
    });
  });

  // Assign remaining (longer / project) dishes to Fri–Sun
  const weekendPicks = sorted.slice(openWeekdays.length);
  openWeekends.forEach((dayIndex, idx) => {
    const recipe = weekendPicks[idx];
    if (!recipe) return;
    assigned.set(dayIndex, {
      dayIndex,
      recipeId: recipe.id,
      servings: defaultServings,
      locked: false,
    });
  });

  return [0, 1, 2, 3, 4, 5, 6]
    .map((dayIndex) => assigned.get(dayIndex))
    .filter((d): d is MealPlanDay => d !== undefined);
}

/**
 * Smart-fill the remaining open dinner slots from the curated eligible deck
 * while strictly staying <= `budgetCap`.
 */
export function autoFillRemainingDays(
  alreadySelected: Recipe[],
  eligibleDeck: QuizDeckItem[],
  remainingSlots: number,
  currentSelectedCost: number,
  budgetCap: number,
  lockedRecipeIds: Iterable<string> = []
): AutoFillResult {
  const slots = Math.max(0, Math.floor(remainingSlots));
  if (slots === 0) {
    if (currentSelectedCost > budgetCap + 0.001) {
      return {
        ok: false,
        reason: `Selected meals (€${currentSelectedCost.toFixed(2)}) already exceed the €${budgetCap.toFixed(2)} budget cap.`,
      };
    }
    return {
      ok: true,
      filledRecipes: [...alreadySelected],
      totalCostEur: round2(currentSelectedCost),
    };
  }

  if (eligibleDeck.length === 0) {
    return {
      ok: false,
      reason: 'No eligible recipes match your allergen, dietary, and appliance filters.',
    };
  }

  const usedIds = new Set<string>([
    ...alreadySelected.map((r) => r.id),
    ...lockedRecipeIds,
  ]);
  const available = eligibleDeck.filter((item) => !usedIds.has(item.recipe.id));
  const cheapestRemaining = minimumCostForSlots(available, slots);
  if (cheapestRemaining === null) {
    return {
      ok: false,
      reason: `Only ${available.length} unused eligible recipe${available.length === 1 ? '' : 's'} remain for ${slots} open dinner${slots === 1 ? '' : 's'}.`,
    };
  }

  const minPossible = round2(currentSelectedCost + cheapestRemaining);
  if (minPossible > budgetCap + 0.001) {
    return {
      ok: false,
      reason: `Remaining budget cannot cover ${slots} more dinner${slots === 1 ? '' : 's'} with distinct recipes (minimum €${minPossible.toFixed(2)} vs €${budgetCap.toFixed(2)} cap).`,
    };
  }

  const chosen: Recipe[] = [...alreadySelected];
  let runningCost = round2(currentSelectedCost);

  // Each greedy pick must leave a real, distinct-recipe completion for every later slot.
  for (let i = 0; i < slots; i++) {
    const slotsLeftAfter = slots - i - 1;
    const pick = eligibleDeck.find((item) => {
      if (usedIds.has(item.recipe.id)) return false;
      const availableAfterPick = eligibleDeck.filter(
        (other) => !usedIds.has(other.recipe.id) && other.recipe.id !== item.recipe.id
      );
      return canPickFromDeckWithinBudget(
        runningCost,
        item.metrics.totalCostEur,
        availableAfterPick,
        slotsLeftAfter,
        budgetCap
      ).allowed;
    });

    if (!pick) {
      return {
        ok: false,
        reason: `Could not fit ${slots} more distinct dinner${slots === 1 ? '' : 's'} within €${budgetCap.toFixed(2)}. Adjust earlier picks or raise the budget.`,
      };
    }

    chosen.push(pick.recipe);
    usedIds.add(pick.recipe.id);
    runningCost = round2(runningCost + pick.metrics.totalCostEur);
  }

  if (runningCost > budgetCap + 0.001) {
    return {
      ok: false,
      reason: `Could not fit remaining dinners within €${budgetCap.toFixed(2)} budget cap.`,
    };
  }

  return {
    ok: true,
    filledRecipes: chosen,
    totalCostEur: runningCost,
  };
}
