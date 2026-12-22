import type { Aisle, Recipe, RecipeMetrics } from '../shared/types.js';
import { sanitizePublicHttpUrl } from '../shared/urlSafety.js';

export type RecipeFilterTab = 'all' | 'favorites' | 'imported';

export type RecipeCollection =
  | 'all'
  | 'chefs'
  | 'sites'
  | 'classics'
  | 'favorites'
  | 'imported';

export type CreatorGroup = 'chefs' | 'sites' | 'classics';

export interface CreatorOption {
  name: string;
  count: number;
  group: CreatorGroup;
}

export type RecipeQuickFilter = 'quick-30' | 'high-protein' | 'veg' | 'budget';

export type RecipeSortOption =
  | 'featured'
  | 'cheapest'
  | 'fastest'
  | 'highest-protein'
  | 'lowest-kcal';

export interface RecipeQueryOptions {
  collection?: RecipeCollection;
  chef?: string | null;
  quickFilters?: ReadonlyArray<RecipeQuickFilter>;
  cuisine?: string | null;
  searchQuery?: string;
  sortBy?: RecipeSortOption;
}

export const CHEF_COLLECTION_TABS: ReadonlyArray<readonly [RecipeCollection, string]> = [
  ['all', 'All'],
  ['chefs', 'Chefs'],
  ['sites', 'Sites'],
  ['classics', 'Classics'],
  ['favorites', 'Favourites'],
  ['imported', 'Imported'],
];

const SITE_CREATOR_KEYS = new Set([
  'bon appetit',
  'serious eats',
  'nyt cooking',
  'recipetin eats',
  'bbc good food',
  'budget bytes',
]);

const CLASSIC_CREATOR_KEYS = new Set(['mise classics']);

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

export function safeExternalUrl(raw?: string): string | null {
  return sanitizePublicHttpUrl(raw, { allowLocalAsset: true });
}

export interface MacroSegments {
  proteinPct: number;
  carbsPct: number;
  fatPct: number;
  hasMacros: boolean;
}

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

export function formatChefAttribution(inspiredBy?: string): string | null {
  const trimmed = inspiredBy?.trim();
  if (!trimmed) return null;
  if (/^inspired\s+by\s+/i.test(trimmed)) {
    return `Inspired by ${trimmed.replace(/^inspired\s+by\s+/i, '').trim()}`;
  }
  return `Inspired by ${trimmed}`;
}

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

export function classifyCreatorGroup(inspiredBy?: string): CreatorGroup | null {
  const key = normalizeText(inspiredBy).replace(/^inspired\s+by\s+/, '');
  if (!key) return null;
  if (CLASSIC_CREATOR_KEYS.has(key)) return 'classics';
  if (SITE_CREATOR_KEYS.has(key)) return 'sites';
  return 'chefs';
}

export function extractChefs(recipes: Recipe[]): CreatorOption[] {
  const seen = new Map<string, CreatorOption>();
  for (const r of recipes) {
    const trimmed = r.inspiredBy?.trim();
    if (!trimmed) continue;
    const key = normalizeText(trimmed).replace(/^inspired\s+by\s+/, '');
    const group = classifyCreatorGroup(trimmed);
    if (!key || !group) continue;
    const existing = seen.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      seen.set(key, {
        name: trimmed.replace(/^inspired\s+by\s+/i, '').trim(),
        count: 1,
        group,
      });
    }
  }
  const groupOrder: Record<CreatorGroup, number> = { chefs: 0, sites: 1, classics: 2 };
  return Array.from(seen.values()).sort(
    (a, b) => groupOrder[a.group] - groupOrder[b.group] || a.name.localeCompare(b.name)
  );
}

export function matchesCollection(recipe: Recipe, collection: RecipeCollection): boolean {
  switch (collection) {
    case 'all':
      return true;
    case 'favorites':
      return recipe.isFavorite;
    case 'imported':
      return Boolean(recipe.sourceUrl);
    case 'chefs':
      return classifyCreatorGroup(recipe.inspiredBy) === 'chefs';
    case 'sites':
      return classifyCreatorGroup(recipe.inspiredBy) === 'sites';
    case 'classics':
      return classifyCreatorGroup(recipe.inspiredBy) === 'classics';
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

export function queryRecipes(
  recipes: Recipe[],
  options: RecipeQueryOptions,
  metricsByRecipeId?: Record<string, RecipeMetrics>
): Recipe[] {
  const collection = options.collection ?? 'all';
  const chefNorm = normalizeText(options.chef ?? undefined).replace(/^inspired\s+by\s+/, '');
  const quickFilters = options.quickFilters ?? [];
  const cuisineNorm = normalizeText(options.cuisine ?? undefined);
  const q = normalizeText(options.searchQuery);
  const sortBy = options.sortBy ?? 'featured';

  const filtered = recipes.filter((r) => {
    if (!matchesCollection(r, collection)) return false;

    if (chefNorm) {
      const recipeChefNorm = normalizeText(r.inspiredBy).replace(/^inspired\s+by\s+/, '');
      if (recipeChefNorm !== chefNorm) return false;
    }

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

export function getCfeDesktopMaxWidthClass(stageCount: number): string {
  if (stageCount >= 5) return 'lg:max-w-7xl';
  if (stageCount >= 4) return 'lg:max-w-6xl';
  if (stageCount >= 3) return 'lg:max-w-5xl';
  return 'lg:max-w-3xl';
}

export function formatKcalDisplay(kcal: number, isEstimated: boolean): string {
  return isEstimated ? `~${kcal} kcal (est.)` : `${kcal} kcal`;
}

export function getEstimatedNutritionNames(
  recipe: Recipe,
  estimatedIngredientIds: ReadonlyArray<string>
): string[] {
  if (estimatedIngredientIds.length === 0) return [];
  const idSet = new Set(estimatedIngredientIds);
  const seen = new Set<string>();
  const names: string[] = [];
  for (const ing of recipe.ingredients) {
    if (!idSet.has(ing.ingredientId) || seen.has(ing.ingredientId)) continue;
    seen.add(ing.ingredientId);
    names.push(ing.name);
  }
  return names;
}
