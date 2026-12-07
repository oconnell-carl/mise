import type { Aisle, Recipe, RecipeMetrics } from '../shared/types.js';

export type RecipeFilterTab = 'all' | 'favorites' | 'imported';

export type RecipeCollection =
  | 'all'
  | 'babish'
  | 'weissman'
  | 'bon-appetit'
  | 'favorites'
  | 'imported';

export type RecipeQuickFilter = 'quick-30' | 'high-protein' | 'veg' | 'budget';

export type RecipeSortOption =
  | 'featured'
  | 'cheapest'
  | 'fastest'
  | 'highest-protein'
  | 'lowest-kcal';

export interface RecipeQueryOptions {
  collection?: RecipeCollection;
  quickFilters?: ReadonlyArray<RecipeQuickFilter>;
  cuisine?: string | null;
  searchQuery?: string;
  sortBy?: RecipeSortOption;
}

export const CHEF_COLLECTION_TABS: ReadonlyArray<readonly [RecipeCollection, string]> = [
  ['all', 'All'],
  ['babish', 'Binging with Babish'],
  ['weissman', 'Joshua Weissman'],
  ['bon-appetit', 'Bon Appétit'],
  ['favorites', 'Favourites'],
  ['imported', 'Imported'],
];

export const QUICK_FILTER_OPTIONS: ReadonlyArray<readonly [RecipeQuickFilter, string]> = [
  ['quick-30', '≤ 30 min'],
  ['high-protein', 'High Protein'],
  ['veg', 'Veggie / Vegan'],
  ['budget', 'Budget'],
];

export const SORT_OPTIONS: ReadonlyArray<readonly [RecipeSortOption, string]> = [
  ['featured', 'Featured'],
  ['cheapest', 'Cheapest pp'],
  ['fastest', 'Fastest'],
  ['highest-protein', 'Highest Protein'],
  ['lowest-kcal', 'Lowest kcal'],
];

const HIGH_PROTEIN_MIN_G = 30;
const BUDGET_MAX_COST_PP_EUR = 2.5;

/**
 * Validates that a recipe image or external source URL is either a safe local
 * bundled recipe image path (`/api/recipe-images/...`) or an http(s) URL
 * before rendering it in an <a> href or <img> src.
 */
export function safeExternalUrl(raw?: string): string | null {
  if (!raw) return null;
  if (raw.startsWith('/api/recipe-images/') && !raw.includes('..') && !raw.includes('\\')) {
    return raw;
  }
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export interface MacroSegments {
  proteinPct: number;
  carbsPct: number;
  fatPct: number;
  hasMacros: boolean;
}

/**
 * Computes proportional percentages for the 3-segment macro bar (Protein / Carbs / Fat)
 * based on gram weights, matching Whipp's visual proportions.
 */
export function computeMacroSegments(
  proteinG: number,
  carbsG: number,
  fatG: number
): MacroSegments {
  const p = Number.isFinite(proteinG) && proteinG > 0 ? proteinG : 0;
  const c = Number.isFinite(carbsG) && carbsG > 0 ? carbsG : 0;
  const f = Number.isFinite(fatG) && fatG > 0 ? fatG : 0;
  const total = p + c + f;

  if (total <= 0) {
    return { proteinPct: 0, carbsPct: 0, fatPct: 0, hasMacros: false };
  }

  const proteinPct = Math.round((p / total) * 1000) / 10;
  const carbsPct = Math.round((c / total) * 1000) / 10;
  const fatPct = Math.max(0, Math.round((100 - proteinPct - carbsPct) * 10) / 10);

  return { proteinPct, carbsPct, fatPct, hasMacros: true };
}

function normalizeText(raw?: string): string {
  if (!raw) return '';
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

/**
 * Formats an optional chef attribution string into a clean badge label
 * (e.g. "Joshua Weissman" -> "Inspired by Joshua Weissman"), avoiding double prefixes.
 */
export function formatChefAttribution(inspiredBy?: string): string | null {
  const trimmed = inspiredBy?.trim();
  if (!trimmed) return null;
  if (/^inspired\s+by\s+/i.test(trimmed)) {
    return `Inspired by ${trimmed.replace(/^inspired\s+by\s+/i, '').trim()}`;
  }
  return `Inspired by ${trimmed}`;
}

/**
 * Extracts unique, trimmed, alphabetically sorted cuisine names present in a recipe list.
 */
export function extractCuisines(recipes: Recipe[]): string[] {
  const seen = new Map<string, string>();
  for (const r of recipes) {
    const trimmed = r.cuisine?.trim();
    if (!trimmed) continue;
    const key = normalizeText(trimmed);
    if (!seen.has(key)) {
      seen.set(key, trimmed);
    }
  }
  return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
}

export function matchesCollection(recipe: Recipe, collection: RecipeCollection): boolean {
  switch (collection) {
    case 'all':
      return true;
    case 'favorites':
      return recipe.isFavorite;
    case 'imported':
      return Boolean(recipe.sourceUrl);
    case 'babish':
      return normalizeText(recipe.inspiredBy).includes('babish');
    case 'weissman':
      return normalizeText(recipe.inspiredBy).includes('weissman');
    case 'bon-appetit':
      return normalizeText(recipe.inspiredBy).includes('bon appetit');
  }
}

export function matchesQuickFilter(
  recipe: Recipe,
  filter: RecipeQuickFilter,
  metrics?: RecipeMetrics
): boolean {
  switch (filter) {
    case 'quick-30': {
      const totalMin = recipe.prepMin + recipe.cookMin;
      return totalMin > 0 && totalMin <= 30;
    }
    case 'high-protein':
      return (
        recipe.dietaryTags.includes('high-protein') ||
        (metrics !== undefined && metrics.nutritionPerServing.proteinG >= HIGH_PROTEIN_MIN_G)
      );
    case 'veg':
      return (
        recipe.dietaryTags.includes('vegetarian') || recipe.dietaryTags.includes('vegan')
      );
    case 'budget':
      return (
        recipe.dietaryTags.includes('budget') ||
        (metrics !== undefined &&
          metrics.costPerServingEur > 0 &&
          metrics.costPerServingEur <= BUDGET_MAX_COST_PP_EUR)
      );
  }
}

/**
 * Filters and sorts recipes by Chef Collection, quick filters, cuisine, search query, and sort order.
 */
export function queryRecipes(
  recipes: Recipe[],
  options: RecipeQueryOptions,
  metricsByRecipeId?: Record<string, RecipeMetrics>
): Recipe[] {
  const collection = options.collection ?? 'all';
  const quickFilters = options.quickFilters ?? [];
  const cuisineNorm = normalizeText(options.cuisine ?? undefined);
  const q = normalizeText(options.searchQuery);
  const sortBy = options.sortBy ?? 'featured';

  const filtered = recipes.filter((r) => {
    if (!matchesCollection(r, collection)) return false;

    const metrics = metricsByRecipeId?.[r.id];
    for (const qf of quickFilters) {
      if (!matchesQuickFilter(r, qf, metrics)) return false;
    }

    if (cuisineNorm && normalizeText(r.cuisine) !== cuisineNorm) {
      return false;
    }

    if (q) {
      const inTitle = normalizeText(r.title).includes(q);
      const inDesc = normalizeText(r.description).includes(q);
      const inTags = r.dietaryTags.some((t) => normalizeText(t).includes(q));
      const inCuisine = normalizeText(r.cuisine).includes(q);
      const inChef = normalizeText(r.inspiredBy).includes(q);
      return inTitle || inDesc || inTags || inCuisine || inChef;
    }

    return true;
  });

  if (sortBy === 'featured') {
    return filtered;
  }

  return [...filtered].sort((a, b) => {
    const ma = metricsByRecipeId?.[a.id];
    const mb = metricsByRecipeId?.[b.id];

    switch (sortBy) {
      case 'cheapest': {
        const ca = ma?.costPerServingEur ?? Number.POSITIVE_INFINITY;
        const cb = mb?.costPerServingEur ?? Number.POSITIVE_INFINITY;
        return ca - cb;
      }
      case 'fastest': {
        const ta = a.prepMin + a.cookMin;
        const tb = b.prepMin + b.cookMin;
        const safeA = ta > 0 ? ta : Number.POSITIVE_INFINITY;
        const safeB = tb > 0 ? tb : Number.POSITIVE_INFINITY;
        return safeA - safeB;
      }
      case 'highest-protein': {
        const pa = ma?.nutritionPerServing.proteinG ?? Number.NEGATIVE_INFINITY;
        const pb = mb?.nutritionPerServing.proteinG ?? Number.NEGATIVE_INFINITY;
        return pb - pa;
      }
      case 'lowest-kcal': {
        const ka = ma?.nutritionPerServing.kcal ?? Number.POSITIVE_INFINITY;
        const kb = mb?.nutritionPerServing.kcal ?? Number.POSITIVE_INFINITY;
        return ka - kb;
      }
    }
  });
}

/**
 * Filters recipes by segmented library tab ('all' | 'favorites' | 'imported') and search query.
 */
export function filterRecipes(
  recipes: Recipe[],
  filterTab: RecipeFilterTab,
  searchQuery: string
): Recipe[] {
  return queryRecipes(recipes, { collection: filterTab, searchQuery });
}

const KEYWORD_EMOJI: Array<[RegExp, string]> = [
  [/chicken|turkey|poultry/i, '🍗'],
  [/beef|steak|mince|pork|chorizo|bacon|sausage/i, '🥩'],
  [/salmon|cod|fish|tuna|prawn|shrimp/i, '🐟'],
  [/egg/i, '🥚'],
  [/broccoli/i, '🥦'],
  [/carrot/i, '🥕'],
  [/potato|sweet potato/i, '🥔'],
  [/tomato/i, '🍅'],
  [/onion|scallion|shallot|leek/i, '🧅'],
  [/garlic/i, '🧄'],
  [/pepper|chilli|chili/i, '🫑'],
  [/mushroom/i, '🍄'],
  [/spinach|kale|lettuce|coriander|parsley|basil|herb|greens/i, '🥬'],
  [/cucumber|courgette|zucchini/i, '🥒'],
  [/avocado/i, '🥑'],
  [/lemon/i, '🍋'],
  [/lime/i, '🍋‍🟩'],
  [/ginger/i, '🫚'],
  [/cheese|cheddar|parmesan|halloumi|feta|mozzarella/i, '🧀'],
  [/butter/i, '🧈'],
  [/cream|yogurt|milk/i, '🥛'],
  [/rice|couscous|quinoa/i, '🍚'],
  [/pasta|spaghetti|penne|noodle/i, '🍝'],
  [/bread|naan|pitta|tortilla|wrap/i, '🫓'],
  [/bean|lentil|chickpea|tofu/i, '🫘'],
  [/peanut|nut|almond|cashew/i, '🥜'],
  [/oil/i, '🫒'],
  [/honey/i, '🍯'],
  [/soy|sauce|stock|vinegar/i, '🫗'],
  [/paprika|curry|cumin|spice|fajita|salt|seasoning/i, '🌶️'],
  [/pea/i, '🫛'],
  [/corn|sweetcorn/i, '🌽'],
];

const AISLE_FALLBACK_EMOJI: Record<Aisle, string> = {
  Produce: '🥗',
  'Meat & Fish': '🍖',
  'Dairy & Eggs': '🧀',
  Bakery: '🥖',
  'Pantry & Tins': '🥫',
  Frozen: '🧊',
  'Spices & Oils': '🧂',
  Other: '🍽️',
};

export function getIngredientEmoji(name: string, aisle?: Aisle): string {
  for (const [pattern, emoji] of KEYWORD_EMOJI) {
    if (pattern.test(name)) return emoji;
  }
  return aisle ? AISLE_FALLBACK_EMOJI[aisle] : '🥄';
}

export function getRecipeFallbackEmoji(recipe: Recipe): string {
  const text = `${recipe.title} ${recipe.description}`;
  for (const [pattern, emoji] of KEYWORD_EMOJI) {
    if (pattern.test(text)) return emoji;
  }
  return '🍽️';
}
