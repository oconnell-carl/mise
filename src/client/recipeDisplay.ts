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

const LOCAL_RECIPE_IMAGE_RE = /^\/api\/recipe-images\/[a-z0-9-]+\.(jpg|jpeg|png|webp)$/;
const IPV4_DOTTED_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const IPV6_HEX_WORD_RE = /^[0-9a-f]{1,4}$/;

function parseIpv4Octets(host: string): [number, number, number, number] | null {
  const match = IPV4_DOTTED_RE.exec(host);
  if (!match) return null;
  const a = Number(match[1]);
  const b = Number(match[2]);
  const c = Number(match[3]);
  const d = Number(match[4]);
  if (a > 255 || b > 255 || c > 255 || d > 255) return null;
  return [a, b, c, d];
}

function isBlockedIpv4Octets(a: number, b: number): boolean {
  if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

function parseIpv6Segment(segment: string, allowIpv4Tail: boolean): number[] | null {
  if (!segment) return [];
  const tokens = segment.split(':');
  const words: number[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (allowIpv4Tail && i === tokens.length - 1 && token.includes('.')) {
      const octets = parseIpv4Octets(token);
      if (!octets) return null;
      words.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]);
      continue;
    }
    if (!IPV6_HEX_WORD_RE.test(token)) return null;
    words.push(Number.parseInt(token, 16));
  }
  return words;
}

function parseIpv6Words(host: string): number[] | null {
  const zoneIndex = host.indexOf('%');
  const address = zoneIndex >= 0 ? host.slice(0, zoneIndex) : host;
  const parts = address.split('::');
  if (parts.length > 2) return null;
  if (parts.length === 1) {
    const words = parseIpv6Segment(parts[0]!, true);
    return words && words.length === 8 ? words : null;
  }
  const left = parseIpv6Segment(parts[0]!, false);
  const right = parseIpv6Segment(parts[1]!, true);
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...Array<number>(missing).fill(0), ...right];
}

function isBlockedIpv6Words(words: number[]): boolean {
  const w0 = words[0]!;
  const w1 = words[1]!;
  const w2 = words[2]!;
  const w3 = words[3]!;
  const w4 = words[4]!;
  const w5 = words[5]!;
  const w6 = words[6]!;
  const w7 = words[7]!;

  const firstFiveZero = w0 === 0 && w1 === 0 && w2 === 0 && w3 === 0 && w4 === 0;
  const firstSixZero = firstFiveZero && w5 === 0;
  if (firstSixZero && w6 === 0 && (w7 === 0 || w7 === 1)) {
    return true;
  }

  const isIpv4Mapped = firstFiveZero && w5 === 0xffff;
  const isIpv4Translated =
    w0 === 0 && w1 === 0 && w2 === 0 && w3 === 0 && w4 === 0xffff && w5 === 0;
  const isNat64WellKnown =
    w0 === 0x0064 && w1 === 0xff9b && w2 === 0 && w3 === 0 && w4 === 0 && w5 === 0;
  if (isIpv4Mapped || isIpv4Translated || firstSixZero || isNat64WellKnown) {
    return isBlockedIpv4Octets(w6 >> 8, w6 & 0xff);
  }

  if (w0 === 0x0064 && w1 === 0xff9b && w2 === 0x0001) return true;
  if (w0 === 0x2002 && isBlockedIpv4Octets(w1 >> 8, w1 & 0xff)) return true;

  if ((w0 & 0xfe00) === 0xfc00) return true;
  if ((w0 & 0xffc0) === 0xfe80) return true;
  if ((w0 & 0xffc0) === 0xfec0) return true;
  if ((w0 & 0xff00) === 0xff00) return true;
  return false;
}

function isBlockedExternalHost(rawHostname: string): boolean {
  const unwrapped = rawHostname.toLowerCase().replace(/^\[|\]$/g, '');
  const host = unwrapped.replace(/\.+$/, '');
  if (!host) return true;

  if (unwrapped.includes(':')) {
    const words = parseIpv6Words(unwrapped);
    return words === null || isBlockedIpv6Words(words);
  }

  if (
    !host.includes('.') ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.localdomain') ||
    host.endsWith('.lan') ||
    host.endsWith('.home.arpa') ||
    host.endsWith('.internal') ||
    host.endsWith('.ts.net')
  ) {
    return true;
  }

  const ipv4Octets = parseIpv4Octets(host);
  if (ipv4Octets) {
    return isBlockedIpv4Octets(ipv4Octets[0], ipv4Octets[1]);
  }

  return false;
}

export function safeExternalUrl(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (LOCAL_RECIPE_IMAGE_RE.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (isBlockedExternalHost(parsed.hostname)) {
      return null;
    }
    return parsed.toString();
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
