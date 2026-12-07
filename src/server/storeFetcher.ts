import type {
  Aisle,
  BaseUnit,
  IngredientCatalogItem,
  NutritionProfile,
  StoreId,
  StorePrice,
  StoreProductCandidate,
} from '../shared/types.js';
import { IRISH_STORES } from '../shared/types.js';

export interface StoreRefreshResult {
  storeId: StoreId;
  storeName: string;
  attempted: number;
  updatedLive: number;
  nutritionUpdated: number;
  fallbackLocal: number;
  status: 'live_updated' | 'fallback_local' | 'local_only_store';
  message: string;
}

interface WynshopStoreConfig {
  gatewayBase: string;
  webProductUrl: (sku: string) => string;
}

const WYNSHOP_STORES: Partial<Record<StoreId, WynshopStoreConfig>> = {
  dunnes: {
    gatewayBase: 'https://storefrontgateway.dunnesstoresgrocery.com/api/stores/258',
    webProductUrl: (sku) =>
      `https://www.dunnesstoresgrocery.com/sm/delivery/rsid/258/product/-id-${encodeURIComponent(sku)}`,
  },
  supervalu: {
    gatewayBase: 'https://storefrontgateway.supervalu.ie/api/stores/5550',
    webProductUrl: (sku) =>
      `https://shop.supervalu.ie/sm/delivery/rsid/5550/product/-id-${encodeURIComponent(sku)}`,
  },
};

const STORE_HTML_SEARCH_URLS: Partial<Record<StoreId, (query: string) => string>> = {
  'tesco-ie': (q) => `https://www.tesco.ie/groceries/en-IE/search?query=${encodeURIComponent(q)}`,
};

/**
 * Curated search queries for built-in catalog ingredients so supermarket search returns
 * raw/staple grocery products instead of ready meals or soups.
 */
const INGREDIENT_SEARCH_QUERIES: Record<string, string> = {
  'chicken-breast': 'irish chicken breast fillets',
  'chicken-thigh': 'boneless chicken thighs',
  'beef-mince': 'irish beef mince 5%',
  'salmon-fillet': 'salmon fillets',
  'cod-fillet': 'cod fillets',
  'turkey-mince': 'turkey breast mince',
  'chorizo': 'chorizo ring',
  'eggs': 'free range eggs 6',
  'single-cream': 'fresh cream 250ml',
  'cheddar': 'mature red cheddar 200g',
  'parmesan': 'parmigiano reggiano',
  'halloumi': 'halloumi cheese',
  'greek-yogurt': 'greek style natural yogurt 500g',
  'butter': 'kerrygold butter 227g',
  'feta': 'greek feta cheese 200g',
  'onion': 'brown onions 1kg',
  'garlic': 'garlic 3 pack',
  'baby-spinach': 'baby spinach',
  'bell-pepper': 'mixed peppers 3 pack',
  'broccoli': 'broccoli',
  'carrot': 'irish carrots 1kg',
  'potatoes': 'rooster potatoes 2kg',
  'sweet-potato': 'sweet potatoes',
  'cherry-tomatoes': 'cherry tomatoes 250g',
  'courgette': 'courgettes',
  'mushrooms': 'chestnut mushrooms 250g',
  'ginger': 'root ginger',
  'lime': 'limes 4 pack',
  'lemon': 'lemons 4 pack',
  'spring-onion': 'spring onions',
  'cucumber': 'cucumber',
  'avocado': 'avocados 2 pack',
  'coriander': 'fresh coriander',
  'tortilla-wraps': 'plain flour tortilla wraps',
  'naan-bread': 'garlic coriander naan bread',
  'pitta-bread': 'wholemeal pitta bread',
  'penne-pasta': 'penne pasta 500g',
  'spaghetti': 'spaghetti pasta 500g',
  'basmati-rice': 'basmati rice 1kg',
  'rice-noodles': 'rice noodles',
  'red-lentils': 'red split lentils 500g',
  'chickpeas': 'chickpeas in water 400g',
  'black-beans': 'black beans 400g',
  'chopped-tomatoes': 'chopped tomatoes 400g',
  'coconut-milk': 'coconut milk 400ml',
  'sun-dried-tomatoes': 'sun dried tomatoes',
  'tomato-puree': 'tomato puree',
  'chicken-stock': 'chicken stock cubes',
  'veg-stock': 'vegetable stock cubes',
  'peanut-butter': 'smooth peanut butter',
  'tofu': 'firm tofu',
  'couscous': 'couscous 500g',
  'olive-oil': 'extra virgin olive oil 500ml',
  'soy-sauce': 'light soy sauce',
  'honey': 'clear honey',
  'smoked-paprika': 'smoked paprika',
  'curry-powder': 'medium curry powder',
  'cumin': 'ground cumin',
  'fajita-spice': 'fajita seasoning mix',
  'sesame-oil': 'toasted sesame oil',
  'frozen-peas': 'frozen garden peas',
  'frozen-sweetcorn': 'frozen sweetcorn',
};

const NON_STAPLE_PENALTY_TERMS = [
  'soup',
  'ready meal',
  'pasta bake',
  'arrabbiata',
  'carbonara',
  'bolognese',
  'lasagne',
  'korma',
  'tikka masala',
  'barista',
  'smoothie',
  'crisp',
  'crisps',
  'biscuit',
  'cake',
  'chocolate',
  'ice cream',
  'dog',
  'cat',
  'puppy',
  'kitten',
  'baby',
  'toddler',
  'tea',
  'coffee',
  'candle',
  'shampoo',
  'body wash',
  'hand wash',
  'soap',
  'juice',
  'cordial',
  'salad bowl',
  'sandwich',
  'wrap meal',
  'pie',
  'sausage roll',
  'nuggets',
  'goujons',
  'kiev',
  'breaded',
  'battered',
  'stuffed',
  'marinated',
  'glazed',
];

const AISLE_CATEGORY_HINTS: Record<Aisle, string[]> = {
  'Meat & Fish': ['meat', 'poultry', 'fish', 'seafood', 'chicken', 'beef', 'pork', 'deli'],
  'Dairy & Eggs': ['dairy', 'eggs', 'milk', 'cheese', 'butter', 'yogurt', 'chilled', 'cream', 'tofu'],
  Produce: ['fruit', 'veg', 'vegetable', 'salad', 'produce', 'herb', 'fresh'],
  Bakery: ['bakery', 'bread', 'wraps', 'naan', 'pitta', 'world foods'],
  'Pantry & Tins': ['food cupboard', 'pasta', 'rice', 'noodles', 'tins', 'cans', 'beans', 'pulses', 'world', 'cooking'],
  'Spices & Oils': ['food cupboard', 'oil', 'herbs', 'spices', 'seasoning', 'sauces', 'condiments', 'honey', 'world'],
  Frozen: ['frozen'],
  Other: [],
};

interface WynshopSearchItem {
  productId?: string;
  sku?: string;
  name?: string;
  brand?: string;
  price?: string;
  priceNumeric?: number;
  pricePerUnit?: string;
  available?: boolean;
  unitOfSize?: {
    abbreviation?: string;
    type?: string;
    label?: string;
    size?: number;
  };
  image?: {
    cell?: string;
    default?: string;
    details?: string;
  };
  categories?: Array<{
    category?: string;
    categoryBreadcrumb?: string;
  }>;
}

interface WynshopNutrientEntry {
  size?: number | string | null;
  unit?: string;
  abbreviation?: string;
}

type WynshopNutritionProfiles = Record<string, Record<string, WynshopNutrientEntry>>;

interface WynshopProductDetail {
  sku?: string;
  name?: string;
  brand?: string;
  price?: string;
  unitPrice?: string;
  unitsOfSize?: {
    abbreviation?: string;
    type?: string;
    label?: string;
    size?: number;
  };
  primaryImage?: {
    cell?: string;
    default?: string;
    details?: string;
  };
  nutritionProfiles?: WynshopNutritionProfiles;
}

const USER_AGENT = 'mise-local-price-checker/0.2 (personal household meal planner)';

/**
 * Parse a Wynshop product's `nutritionProfiles` into our normalized per-100g / per-100ml `NutritionProfile`.
 */
export function extractWynshopNutrition(
  profiles: WynshopNutritionProfiles | undefined | null
): NutritionProfile | undefined {
  if (!profiles || typeof profiles !== 'object') return undefined;

  const entries = Object.entries(profiles).filter(
    ([, table]) => table && typeof table === 'object' && Object.keys(table).length > 0
  );
  if (entries.length === 0) return undefined;

  const priority = [
    /^per\s*100\s*(g|ml)$/i,
    /^per\s*100\s*(g|ml)\s*(as sold|uncooked|raw|drained)/i,
    /^per\s*100\s*(g|ml)/i,
    /100\s*(g|ml)/i,
  ];

  let chosenTable: Record<string, WynshopNutrientEntry> | undefined;
  for (const re of priority) {
    const match = entries.find(([k]) => re.test(k.trim()));
    if (match) {
      chosenTable = match[1];
      break;
    }
  }
  if (!chosenTable) {
    // Avoid picking "per serving" if we don't know serving weight; only use if labeled 100
    return undefined;
  }

  const readNum = (keys: string[]): number | undefined => {
    for (const [k, v] of Object.entries(chosenTable!)) {
      const kl = k.toLowerCase().trim();
      if (keys.some((target) => kl === target || kl.includes(target))) {
        const n = Number(v?.size);
        if (Number.isFinite(n) && n >= 0) return n;
      }
    }
    return undefined;
  };

  let kcal = readNum(['calories', 'energy (kcal)', 'kcal']);
  if (kcal === undefined) {
    // Fall back to kJ / 4.184
    for (const [k, v] of Object.entries(chosenTable)) {
      if (k.toLowerCase().includes('energy')) {
        const n = Number(v?.size);
        const abbr = (v?.abbreviation ?? v?.unit ?? '').toLowerCase();
        if (Number.isFinite(n) && n > 0) {
          kcal = abbr.includes('kj') || abbr.includes('kilojoule') ? n / 4.184 : n;
          break;
        }
      }
    }
  }

  const proteinG = readNum(['protein']) ?? 0;
  const carbsG = readNum(['carbohydrate', 'carbs']) ?? 0;
  const fatG = readNum(['total fat', 'fat']) ?? 0;
  const fiberG = readNum(['fibre', 'fiber']) ?? 0;

  if (kcal === undefined || kcal < 0 || kcal > 950) return undefined;
  if (kcal === 0 && proteinG === 0 && carbsG === 0 && fatG === 0) return undefined;

  return {
    kcal: Math.round(kcal),
    proteinG: Math.round(proteinG * 10) / 10,
    carbsG: Math.round(carbsG * 10) / 10,
    fatG: Math.round(fatG * 10) / 10,
    fiberG: Math.round(fiberG * 10) / 10,
  };
}

/**
 * Parse raw pack size & unit from Wynshop `unitOfSize` and/or product name, then normalize
 * into the catalog ingredient's `baseUnit` so meal cost & shopping list math stays dimensionally exact.
 */
export function parseAndNormalizePackSize(
  name: string,
  unitOfSize: WynshopSearchItem['unitOfSize'] | undefined,
  ingredient?: IngredientCatalogItem
): { packSize: number; packUnit: BaseUnit; rawSizeLabel: string } {
  let rawAmount = 0;
  let rawUnit: BaseUnit | null = null;
  let rawSizeLabel = '';

  const abbr = (unitOfSize?.abbreviation ?? '').toLowerCase().trim();
  const size = Number(unitOfSize?.size ?? 0);

  if (Number.isFinite(size) && size > 0) {
    if (abbr === 'kg') {
      rawAmount = Math.round(size * 1000);
      rawUnit = 'g';
      rawSizeLabel = `${size}kg`;
    } else if (abbr === 'g') {
      rawAmount = Math.round(size);
      rawUnit = 'g';
      rawSizeLabel = `${Math.round(size)}g`;
    } else if (abbr === 'l' || abbr === 'ltr') {
      rawAmount = Math.round(size * 1000);
      rawUnit = 'ml';
      rawSizeLabel = `${size}L`;
    } else if (abbr === 'ml') {
      rawAmount = Math.round(size);
      rawUnit = 'ml';
      rawSizeLabel = `${Math.round(size)}ml`;
    } else if (abbr === 'cl') {
      rawAmount = Math.round(size * 10);
      rawUnit = 'ml';
      rawSizeLabel = `${Math.round(size * 10)}ml`;
    } else if (abbr === 'ea' || abbr === 'pcs' || abbr === 'pc' || abbr === 'pk' || abbr === '' || abbr === 'piece') {
      rawAmount = Math.round(size);
      rawUnit = 'pcs';
      rawSizeLabel = `${Math.round(size)} pcs`;
    }
  }

  // Try parsing multipack or weight/volume from name if missing or generic 1 pcs
  if (!rawUnit || (rawUnit === 'pcs' && rawAmount <= 1)) {
    const multiMatch = name.match(/(\d+)\s*[x×]\s*(\d+(?:\.\d+)?)\s*(kg|g|ml|l)\b/i);
    if (multiMatch) {
      const count = Number(multiMatch[1]);
      const qty = Number(multiMatch[2]);
      const u = (multiMatch[3] ?? 'g').toLowerCase();
      if (u === 'kg') {
        rawAmount = Math.round(count * qty * 1000);
        rawUnit = 'g';
      } else if (u === 'g') {
        rawAmount = Math.round(count * qty);
        rawUnit = 'g';
      } else if (u === 'l') {
        rawAmount = Math.round(count * qty * 1000);
        rawUnit = 'ml';
      } else {
        rawAmount = Math.round(count * qty);
        rawUnit = 'ml';
      }
      rawSizeLabel = `${count}x${qty}${u}`;
    } else {
      const wtMatch = name.match(/(\d+(?:\.\d+)?)\s*(kg|g|ml|l)\b/i);
      if (wtMatch) {
        const qty = Number(wtMatch[1]);
        const u = (wtMatch[2] ?? 'g').toLowerCase();
        if (u === 'kg') {
          rawAmount = Math.round(qty * 1000);
          rawUnit = 'g';
        } else if (u === 'g') {
          rawAmount = Math.round(qty);
          rawUnit = 'g';
        } else if (u === 'l') {
          rawAmount = Math.round(qty * 1000);
          rawUnit = 'ml';
        } else {
          rawAmount = Math.round(qty);
          rawUnit = 'ml';
        }
        rawSizeLabel = `${qty}${u}`;
      } else {
        const pkMatch = name.match(
          /\b(\d+)\s*(?:pack|pk|piece|pieces|eggs|wraps|pittas?|naans?|peppers|fillets|limes|lemons|onions|bulbs|cubes|pots)\b/i
        );
        if (pkMatch) {
          rawAmount = Math.max(1, Number(pkMatch[1]));
          rawUnit = 'pcs';
          rawSizeLabel = `${rawAmount} pcs`;
        }
      }
    }
  }

  if (!rawUnit || rawAmount <= 0) {
    rawAmount = ingredient?.baseUnit === 'pcs' ? 1 : 100;
    rawUnit = ingredient?.baseUnit ?? 'g';
    rawSizeLabel = `${rawAmount} ${rawUnit}`;
  }

  if (!ingredient) {
    return { packSize: rawAmount, packUnit: rawUnit, rawSizeLabel };
  }

  const targetUnit = ingredient.baseUnit;
  const gpp = ingredient.gramsPerPiece > 0 ? ingredient.gramsPerPiece : 100;

  // Special-case garlic: sold as bulbs (e.g. 3-pack) while recipes measure cloves (~8 cloves/bulb)
  if (ingredient.id === 'garlic' && targetUnit === 'pcs') {
    if (rawUnit === 'pcs' && rawAmount <= 6) {
      return { packSize: rawAmount * 8, packUnit: 'pcs', rawSizeLabel };
    }
    if (rawUnit === 'g') {
      return { packSize: Math.max(6, Math.round(rawAmount / gpp)), packUnit: 'pcs', rawSizeLabel };
    }
  }

  // Special-case stock cubes/pots: sold as N cubes/pots, each makes ~500ml stock
  if ((ingredient.id === 'chicken-stock' || ingredient.id === 'veg-stock') && targetUnit === 'ml') {
    const cubeCountMatch = name.match(/\b(\d+)\s*(?:pack|pk|cubes?|pots?|x)\b/i);
    if (rawUnit === 'pcs' && rawAmount >= 1 && rawAmount <= 24) {
      return { packSize: rawAmount * 500, packUnit: 'ml', rawSizeLabel };
    }
    if (cubeCountMatch) {
      const cnt = Number(cubeCountMatch[1]);
      if (cnt >= 1 && cnt <= 24) {
        return { packSize: cnt * 500, packUnit: 'ml', rawSizeLabel };
      }
    }
  }

  if (rawUnit === targetUnit) {
    return { packSize: rawAmount, packUnit: targetUnit, rawSizeLabel };
  }

  if (targetUnit === 'pcs' && rawUnit === 'g') {
    return {
      packSize: Math.max(1, Math.round(rawAmount / gpp)),
      packUnit: 'pcs',
      rawSizeLabel,
    };
  }
  if (targetUnit === 'g' && rawUnit === 'pcs') {
    return {
      packSize: Math.max(10, Math.round(rawAmount * gpp)),
      packUnit: 'g',
      rawSizeLabel,
    };
  }
  if (targetUnit === 'ml' && rawUnit === 'g') {
    return { packSize: rawAmount, packUnit: 'ml', rawSizeLabel };
  }
  if (targetUnit === 'g' && rawUnit === 'ml') {
    return { packSize: rawAmount, packUnit: 'g', rawSizeLabel };
  }
  if (targetUnit === 'ml' && rawUnit === 'pcs') {
    return { packSize: Math.max(50, Math.round(rawAmount * gpp)), packUnit: 'ml', rawSizeLabel };
  }

  return { packSize: rawAmount, packUnit: targetUnit, rawSizeLabel };
}

function scoreWynshopCandidate(
  item: WynshopSearchItem,
  query: string,
  ingredient?: IngredientCatalogItem
): number {
  const name = (item.name ?? '').toLowerCase();
  if (!name || !item.priceNumeric || item.priceNumeric <= 0) return -1000;
  if (item.available === false) return -500;

  let score = 0;
  const queryTokens = query
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !/^\d+(g|kg|ml|l)?$/.test(t));

  for (const tok of queryTokens) {
    if (name.includes(tok)) score += 12;
  }

  const ingNameLower = (ingredient?.name ?? query).toLowerCase();
  for (const bad of NON_STAPLE_PENALTY_TERMS) {
    if (name.includes(bad) && !ingNameLower.includes(bad)) {
      score -= 40;
    }
  }

  // Reward aisle/category match
  if (ingredient) {
    const hints = AISLE_CATEGORY_HINTS[ingredient.aisle] ?? [];
    const breadcrumbs = (item.categories ?? [])
      .map((c) => `${c.category ?? ''} ${c.categoryBreadcrumb ?? ''}`.toLowerCase())
      .join(' ');
    if (hints.some((h) => breadcrumbs.includes(h))) {
      score += 18;
    }
    if (breadcrumbs.includes('ready meals') || breadcrumbs.includes('pet') || breadcrumbs.includes('baby')) {
      score -= 45;
    }
  }

  // Slight preference for typical household pack prices (€0.40 - €12.00)
  if (item.priceNumeric >= 0.4 && item.priceNumeric <= 12) {
    score += 5;
  } else if (item.priceNumeric > 20) {
    score -= 15;
  }

  // Prefer shorter, cleaner staple product titles over multi-ingredient meals
  if (name.length <= 55) score += 4;

  return score;
}

function parsePriceString(priceStr: string | undefined): number | null {
  if (!priceStr) return null;
  const m = priceStr.match(/(\d+(?:\.\d{1,2})?)/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
}

export async function searchStoreProducts(
  storeId: StoreId,
  query: string,
  ingredient?: IngredientCatalogItem,
  take = 10
): Promise<StoreProductCandidate[]> {
  const cfg = WYNSHOP_STORES[storeId];
  if (!cfg) return [];

  const url = `${cfg.gatewayBase}/search?q=${encodeURIComponent(query)}&take=${Math.min(20, Math.max(1, take))}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
      },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { items?: WynshopSearchItem[] };
    const items = Array.isArray(data.items) ? data.items : [];

    const ranked = items
      .filter((it) => it.sku && it.name && typeof it.priceNumeric === 'number' && it.priceNumeric > 0)
      .map((it) => ({
        item: it,
        score: scoreWynshopCandidate(it, query, ingredient),
      }))
      .sort((a, b) => b.score - a.score);

    return ranked.map(({ item }) => {
      const sku = String(item.sku ?? item.productId ?? '');
      const name = String(item.name ?? '').trim();
      const brand = String(item.brand ?? '').trim() || (storeId === 'dunnes' ? 'Dunnes Stores' : 'SuperValu');
      const { packSize, packUnit, rawSizeLabel } = parseAndNormalizePackSize(name, item.unitOfSize, ingredient);
      return {
        storeId,
        sku,
        name,
        brand,
        priceEur: Math.round(Number(item.priceNumeric) * 100) / 100,
        pricePerUnit: item.pricePerUnit || undefined,
        packSize,
        packUnit,
        rawSizeLabel,
        imageUrl: item.image?.cell || item.image?.default || undefined,
        productUrl: cfg.webProductUrl(sku),
      };
    });
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchStoreProductDetail(
  storeId: StoreId,
  sku: string,
  ingredient?: IngredientCatalogItem
): Promise<StoreProductCandidate | null> {
  const cfg = WYNSHOP_STORES[storeId];
  if (!cfg || !sku) return null;

  const url = `${cfg.gatewayBase}/products/${encodeURIComponent(sku)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
      },
    });
    if (!res.ok) return null;
    const detail = (await res.json()) as WynshopProductDetail;
    const name = String(detail.name ?? '').trim();
    const priceEur = parsePriceString(detail.price);
    if (!name || priceEur === null) return null;

    const brand = String(detail.brand ?? '').trim() || (storeId === 'dunnes' ? 'Dunnes Stores' : 'SuperValu');
    const { packSize, packUnit, rawSizeLabel } = parseAndNormalizePackSize(name, detail.unitsOfSize, ingredient);
    const nutritionPer100 = extractWynshopNutrition(detail.nutritionProfiles);

    return {
      storeId,
      sku: String(detail.sku ?? sku),
      name,
      brand,
      priceEur,
      pricePerUnit: detail.unitPrice || undefined,
      packSize,
      packUnit,
      rawSizeLabel,
      imageUrl: detail.primaryImage?.cell || detail.primaryImage?.default || undefined,
      productUrl: cfg.webProductUrl(String(detail.sku ?? sku)),
      nutritionPer100,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Extract a plausible EUR price from public supermarket HTML/JSON-LD without bypassing
 * any anti-bot or CAPTCHA gates (used for Tesco IE polite check).
 */
export function extractEurPriceFromHtml(html: string): number | null {
  const ldMatches = html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
  for (const m of ldMatches) {
    try {
      const data = JSON.parse(m[1] ?? '');
      const price = findPriceInObject(data);
      if (price !== null && price >= 0.2 && price <= 40) return Math.round(price * 100) / 100;
    } catch {
      // ignore invalid JSON-LD
    }
  }

  const euroMatch = html.match(/€\s*(\d{1,2}\.\d{2})/);
  if (euroMatch) {
    const val = Number(euroMatch[1]);
    if (Number.isFinite(val) && val >= 0.2 && val <= 40) return val;
  }
  return null;
}

function findPriceInObject(obj: unknown): number | null {
  if (!obj || typeof obj !== 'object') return null;
  if (Array.isArray(obj)) {
    for (const item of obj) {
      const p = findPriceInObject(item);
      if (p !== null) return p;
    }
    return null;
  }
  const rec = obj as Record<string, unknown>;
  if (rec.price !== undefined && (rec.priceCurrency === 'EUR' || rec.priceCurrency === undefined)) {
    const n = Number(rec.price);
    if (Number.isFinite(n) && n > 0) return n;
  }
  for (const val of Object.values(rec)) {
    if (val && typeof val === 'object') {
      const p = findPriceInObject(val);
      if (p !== null) return p;
    }
  }
  return null;
}

/**
 * Polite live catalog sync for an Irish supermarket.
 * - Dunnes Stores & SuperValu: queries their public Wynshop JSON storefront gateway for real
 *   brands, EUR prices, pack sizes, product images, and per-100g/ml nutrition labels.
 * - Tesco Ireland: attempts polite read-only fetch and falls back cleanly on HTTP 403/bot gate
 *   without bypassing any protection.
 * - Aldi & Lidl: local editable EUR catalogue only.
 */
export async function refreshStorePricesLive(
  storeId: StoreId,
  ingredients: IngredientCatalogItem[],
  existingPrices: Map<string, StorePrice>,
  onUpdate: (price: StorePrice) => void,
  limit = 100,
  onIngredientNutrition?: (ingredient: IngredientCatalogItem, nutrition: NutritionProfile) => void
): Promise<StoreRefreshResult> {
  const store = IRISH_STORES.find((s) => s.id === storeId);
  const storeName = store?.name ?? storeId;

  if (!store?.supportsLiveFetch) {
    return {
      storeId,
      storeName,
      attempted: 0,
      updatedLive: 0,
      nutritionUpdated: 0,
      fallbackLocal: ingredients.length,
      status: 'local_only_store',
      message: `${storeName} does not publish a live online grocery catalogue; using your local editable EUR catalogue.`,
    };
  }

  // Only query built-in catalogue items (never arbitrary user-imported ingredient text)
  const sample = ingredients.filter((i) => !i.id.startsWith('custom-')).slice(0, limit);

  // 1. Wynshop JSON API stores (Dunnes Stores & SuperValu)
  if (WYNSHOP_STORES[storeId]) {
    let updatedLive = 0;
    let nutritionUpdated = 0;
    const CONCURRENCY = 4;

    for (let i = 0; i < sample.length; i += CONCURRENCY) {
      const batch = sample.slice(i, i + CONCURRENCY);
      await Promise.all(
        batch.map(async (ing) => {
          const query = INGREDIENT_SEARCH_QUERIES[ing.id] ?? ing.name;
          const candidates = await searchStoreProducts(storeId, query, ing, 10);
          const best = candidates[0];
          if (!best) return;

          // Fetch full product details for real per-100g/ml nutrition table
          const detail = await fetchStoreProductDetail(storeId, best.sku, ing);
          const merged = detail ?? best;
          const nowIso = new Date().toISOString();

          const updatedPrice: StorePrice = {
            storeId,
            ingredientId: ing.id,
            packSize: merged.packSize,
            packUnit: merged.packUnit,
            priceEur: merged.priceEur,
            productName: merged.name,
            brand: merged.brand,
            sku: merged.sku,
            imageUrl: merged.imageUrl ?? best.imageUrl,
            pricePerUnit: merged.pricePerUnit ?? best.pricePerUnit,
            nutritionPer100: merged.nutritionPer100,
            productUrl: merged.productUrl,
            source: 'live',
            updatedAt: nowIso,
          };
          onUpdate(updatedPrice);
          updatedLive++;

          if (merged.nutritionPer100) {
            nutritionUpdated++;
            onIngredientNutrition?.(ing, merged.nutritionPer100);
          }
        })
      );
      if (i + CONCURRENCY < sample.length) {
        await new Promise((r) => setTimeout(r, 100));
      }
    }

    if (updatedLive > 0) {
      return {
        storeId,
        storeName,
        attempted: sample.length,
        updatedLive,
        nutritionUpdated,
        fallbackLocal: sample.length - updatedLive,
        status: 'live_updated',
        message: `Synced ${updatedLive}/${sample.length} real ${storeName} products (${nutritionUpdated} with live nutrition labels).`,
      };
    }

    return {
      storeId,
      storeName,
      attempted: sample.length,
      updatedLive: 0,
      nutritionUpdated: 0,
      fallbackLocal: ingredients.length,
      status: 'fallback_local',
      message: `${storeName} storefront API returned no matching products right now. Keeping cached/local EUR prices.`,
    };
  }

  // 2. HTML fallback stores (Tesco Ireland — stops immediately on 403/429/challenge)
  const buildUrl = STORE_HTML_SEARCH_URLS[storeId];
  if (!buildUrl) {
    return {
      storeId,
      storeName,
      attempted: 0,
      updatedLive: 0,
      nutritionUpdated: 0,
      fallbackLocal: ingredients.length,
      status: 'local_only_store',
      message: `${storeName} uses your local editable EUR catalogue.`,
    };
  }

  const htmlSample = sample.slice(0, 6);
  let updatedLive = 0;
  let blockedReason = '';
  const MAX_STORE_HTML_BYTES = 2 * 1024 * 1024;

  for (const ing of htmlSample) {
    const url = buildUrl(INGREDIENT_SEARCH_QUERIES[ing.id] ?? ing.name);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(url, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/html,application/xhtml+xml',
        },
      });

      if (res.status === 403 || res.status === 429 || res.status === 503) {
        blockedReason = `HTTP ${res.status} (site blocks automated fetching)`;
        break;
      }
      if (!res.ok) continue;

      const cl = Number(res.headers.get('content-length') ?? 0);
      if (Number.isFinite(cl) && cl > MAX_STORE_HTML_BYTES) continue;

      const html = await res.text();
      if (html.length > MAX_STORE_HTML_BYTES) continue;
      if (/captcha|cf-turnstile|access denied|verify you are human/i.test(html)) {
        blockedReason = 'anti-bot challenge detected';
        break;
      }

      const livePrice = extractEurPriceFromHtml(html);
      const existing = existingPrices.get(`${storeId}:${ing.id}`);
      if (livePrice !== null && existing) {
        onUpdate({
          ...existing,
          priceEur: livePrice,
          productUrl: url,
          source: 'live',
          updatedAt: new Date().toISOString(),
        });
        updatedLive++;
      }
    } catch {
      blockedReason = 'network timeout or unreachable';
      break;
    } finally {
      clearTimeout(timer);
    }
  }

  if (updatedLive > 0) {
    return {
      storeId,
      storeName,
      attempted: htmlSample.length,
      updatedLive,
      nutritionUpdated: 0,
      fallbackLocal: htmlSample.length - updatedLive,
      status: 'live_updated',
      message: `Updated ${updatedLive} live EUR price(s) from ${storeName}. Remaining items use local cached prices.`,
    };
  }

  return {
    storeId,
    storeName,
    attempted: htmlSample.length,
    updatedLive: 0,
    nutritionUpdated: 0,
    fallbackLocal: ingredients.length,
    status: 'fallback_local',
    message: `${storeName} public web pages could not be fetched automatically (${blockedReason || 'no structured price found'}). Use Dunnes Stores or SuperValu for live sync, or edit ${storeName} prices locally.`,
  };
}
