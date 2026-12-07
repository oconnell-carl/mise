import type { Aisle, Recipe } from '../shared/types.js';

export type RecipeFilterTab = 'all' | 'favorites' | 'imported';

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

/**
 * Filters recipes by segmented library tab ('all' | 'favorites' | 'imported') and search query.
 */
export function filterRecipes(
  recipes: Recipe[],
  filterTab: RecipeFilterTab,
  searchQuery: string
): Recipe[] {
  const q = searchQuery.trim().toLowerCase();
  return recipes.filter((r) => {
    if (filterTab === 'favorites' && !r.isFavorite) return false;
    if (filterTab === 'imported' && !r.sourceUrl) return false;
    if (q) {
      const inTitle = r.title.toLowerCase().includes(q);
      const inDesc = r.description.toLowerCase().includes(q);
      const inTags = r.dietaryTags.some((t) => t.toLowerCase().includes(q));
      return inTitle || inDesc || inTags;
    }
    return true;
  });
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
