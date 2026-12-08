import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import crypto from 'node:crypto';
import type {
  Allergen,
  IngredientCatalogItem,
  Recipe,
  RecipeIngredient,
  Unit,
} from '../shared/types.js';
import { deriveCfeStepsFromText } from '../shared/cfe.js';

const MAX_HTML_BYTES = 2 * 1024 * 1024; // 2 MB cap
const FETCH_TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 5;

export function isBlockedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    const [a, b] = parts;
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b !== undefined && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b !== undefined && b >= 64 && b <= 127) return true; // CGNAT / Tailscale
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // ULA
    if (
      lower.startsWith('fe8') ||
      lower.startsWith('fe9') ||
      lower.startsWith('fea') ||
      lower.startsWith('feb')
    ) {
      return true; // link-local
    }
    if (lower.startsWith('::ffff:')) {
      return isBlockedIp(lower.slice(7));
    }
    return false;
  }
  return true;
}

export interface ValidatedPublicTarget {
  url: URL;
  address: string;
  family: 4 | 6;
}

export async function assertSafePublicUrl(rawUrl: string): Promise<ValidatedPublicTarget> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid URL format.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// recipe URLs are allowed.');
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.ts.net')
  ) {
    throw new Error('Private or local network URLs are not allowed.');
  }

  const ipVer = net.isIP(host);
  if (ipVer === 4 || ipVer === 6) {
    if (isBlockedIp(host)) {
      throw new Error('Private or loopback IP addresses are not allowed.');
    }
    return { url: parsed, address: host, family: ipVer };
  }

  const records = await dns.lookup(host, { all: true });
  if (records.length === 0) {
    throw new Error('Could not resolve hostname.');
  }
  for (const rec of records) {
    if (isBlockedIp(rec.address)) {
      throw new Error('URL resolves to a private or loopback IP address.');
    }
  }
  const primary = records[0]!;
  return {
    url: parsed,
    address: primary.address,
    family: primary.family === 6 ? 6 : 4,
  };
}

export function isHttpUrl(raw?: string): boolean {
  if (!raw || typeof raw !== 'string') return false;
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

const LOCAL_RECIPE_IMAGE_RE = /^\/api\/recipe-images\/[a-z0-9-]+\.(jpg|jpeg|png|webp)$/;

/**
 * Validates a recipe imageUrl: allows either bundled local `/api/recipe-images/<slug>.<ext>`
 * paths or public http(s) URLs that do not target localhost, private/LAN/tailnet hosts, or blocked IPs.
 */
export function isSafeRecipeImageUrl(raw?: string, allowLocalAsset = true): boolean {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (allowLocalAsset && LOCAL_RECIPE_IMAGE_RE.test(trimmed)) {
    return true;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.ts.net')
  ) {
    return false;
  }
  const ipVer = net.isIP(host);
  if ((ipVer === 4 || ipVer === 6) && isBlockedIp(host)) {
    return false;
  }
  return true;
}

/**
 * Fetch a validated public URL with:
 * - pinned DNS lookup (prevents DNS rebinding / TOCTOU)
 * - manual redirect loop re-validating every hop through assertSafePublicUrl
 * - streaming 2 MB body cap (rejects oversized Content-Length and aborts mid-stream)
 */
export async function fetchPublicHtml(
  rawUrl: string,
  maxRedirects = MAX_REDIRECTS,
  maxBytes = MAX_HTML_BYTES
): Promise<{ html: string; finalUrl: string }> {
  let currentUrl = rawUrl;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const target = await assertSafePublicUrl(currentUrl);
    const response = await requestPinnedOnce(target, maxBytes);

    if (
      response.statusCode >= 300 &&
      response.statusCode < 400 &&
      response.location
    ) {
      if (hop === maxRedirects) {
        throw new Error('Recipe URL exceeded maximum redirect limit.');
      }
      currentUrl = new URL(response.location, target.url).toString();
      continue;
    }

    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw new Error(`Recipe URL returned HTTP ${response.statusCode}.`);
    }

    return { html: response.body, finalUrl: target.url.toString() };
  }

  throw new Error('Recipe URL exceeded maximum redirect limit.');
}

function requestPinnedOnce(
  target: ValidatedPublicTarget,
  maxBytes: number
): Promise<{ statusCode: number; location?: string; body: string }> {
  return new Promise((resolve, reject) => {
    const isHttps = target.url.protocol === 'https:';
    const mod = isHttps ? https : http;
    const req = mod.request(
      {
        protocol: target.url.protocol,
        hostname: target.url.hostname,
        port: target.url.port || (isHttps ? 443 : 80),
        path: `${target.url.pathname}${target.url.search}`,
        method: 'GET',
        timeout: FETCH_TIMEOUT_MS,
        // Pin the already-validated IP to prevent DNS rebinding (TOCTOU)
        lookup: (_host, _opts, cb) => {
          cb(null, target.address, target.family);
        },
        headers: {
          Host: target.url.host,
          'User-Agent': 'mise-local-recipe-importer/0.1 (personal household app)',
          Accept: 'text/html,application/xhtml+xml',
        },
      },
      (res) => {
        const statusCode = res.statusCode ?? 0;
        const location = typeof res.headers.location === 'string' ? res.headers.location : undefined;

        // If redirect, drain and return immediately so the caller validates the next hop
        if (statusCode >= 300 && statusCode < 400 && location) {
          res.resume();
          resolve({ statusCode, location, body: '' });
          return;
        }

        const contentLength = Number(res.headers['content-length'] ?? 0);
        if (Number.isFinite(contentLength) && contentLength > maxBytes) {
          req.destroy();
          reject(new Error('Recipe page exceeded the 2 MB size limit.'));
          return;
        }

        const chunks: Buffer[] = [];
        let total = 0;

        res.on('data', (chunk: Buffer) => {
          total += chunk.length;
          if (total > maxBytes) {
            req.destroy();
            reject(new Error('Recipe page exceeded the 2 MB size limit.'));
            return;
          }
          chunks.push(chunk);
        });

        res.on('end', () => {
          resolve({ statusCode, body: Buffer.concat(chunks).toString('utf-8') });
        });

        res.on('error', (err) => reject(err));
      }
    );

    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Recipe URL request timed out.'));
    });

    req.on('error', (err) => reject(err));
    req.end();
  });
}

export function parseIsoDurationMinutes(iso?: string): number {
  if (!iso || typeof iso !== 'string') return 0;
  const m = iso.match(/P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?/i);
  if (!m) return 0;
  const days = Number(m[1] || 0);
  const hours = Number(m[2] || 0);
  const mins = Number(m[3] || 0);
  return days * 1440 + hours * 60 + mins;
}

export function parseServings(raw: unknown): number {
  if (typeof raw === 'number' && raw > 0) return Math.round(raw);
  const str = Array.isArray(raw) ? String(raw[0] ?? '') : String(raw ?? '');
  const m = str.match(/\d+/);
  const n = m ? Number(m[0]) : 4;
  return n >= 1 && n <= 24 ? n : 4;
}

const UNIT_ALIASES: Record<string, Unit> = {
  g: 'g',
  gram: 'g',
  grams: 'g',
  kg: 'kg',
  kilogram: 'kg',
  kilograms: 'kg',
  ml: 'ml',
  millilitre: 'ml',
  millilitres: 'ml',
  milliliter: 'ml',
  milliliters: 'ml',
  l: 'l',
  litre: 'l',
  litres: 'l',
  liter: 'l',
  liters: 'l',
  tbsp: 'tbsp',
  tablespoon: 'tbsp',
  tablespoons: 'tbsp',
  tsp: 'tsp',
  teaspoon: 'tsp',
  teaspoons: 'tsp',
  clove: 'clove',
  cloves: 'clove',
  can: 'can',
  cans: 'can',
  tin: 'can',
  tins: 'can',
  slice: 'slice',
  slices: 'slice',
  bunch: 'bunch',
  bunches: 'bunch',
  cup: 'ml',
  cups: 'ml',
  oz: 'g',
  lb: 'g',
};

function parseFraction(token: string): number | null {
  const unicodeMap: Record<string, number> = {
    '½': 0.5,
    '⅓': 0.33,
    '⅔': 0.67,
    '¼': 0.25,
    '¾': 0.75,
  };
  if (unicodeMap[token] !== undefined) return unicodeMap[token];
  if (/^\d+\/\d+$/.test(token)) {
    const [num, den] = token.split('/').map(Number);
    return den && den > 0 ? num! / den : null;
  }
  const n = Number(token);
  return Number.isFinite(n) ? n : null;
}

export function parseIngredientLine(line: string): {
  quantity: number;
  unit: Unit;
  name: string;
  prepNote?: string;
} {
  const clean = line.replace(/\s+/g, ' ').trim();
  const [mainPart, ...noteParts] = clean.split(',');
  const prepNote = noteParts.join(',').trim() || undefined;
  const text = (mainPart ?? clean).trim();

  const m = text.match(/^(\d+(?:\.\d+)?|\d+\/\d+|[½⅓⅔¼¾])(?:\s+(\d+\/\d+|[½⅓⅔¼¾]))?\s*([a-zA-Z]+)?\s*(.*)$/);
  if (!m) {
    return { quantity: 1, unit: 'pcs', name: text || clean, prepNote };
  }

  let qty = parseFraction(m[1]!) ?? 1;
  if (m[2]) {
    qty += parseFraction(m[2]) ?? 0;
  }

  const rawUnit = (m[3] ?? '').toLowerCase();
  let unit: Unit = 'pcs';
  let name = (m[4] ?? '').trim();

  if (rawUnit && UNIT_ALIASES[rawUnit]) {
    unit = UNIT_ALIASES[rawUnit];
    if (rawUnit === 'cup' || rawUnit === 'cups') qty = Math.round(qty * 240);
    if (rawUnit === 'oz') qty = Math.round(qty * 28.35);
    if (rawUnit === 'lb') qty = Math.round(qty * 454);
  } else {
    name = [m[3], m[4]].filter(Boolean).join(' ').trim();
  }

  name = name.replace(/^of\s+/i, '').trim() || clean;
  return { quantity: Math.max(0.1, Math.round(qty * 100) / 100), unit, name, prepNote };
}

const INGREDIENT_STOP_WORDS = new Set([
  'ripe', 'fresh', 'frozen', 'tinned', 'canned', 'dried', 'smoked', 'sliced',
  'diced', 'chopped', 'minced', 'ground', 'irish', 'spanish', 'greek', 'free',
  'range', 'organic', 'large', 'medium', 'small', 'lean', 'baby', 'soft',
  'smooth', 'extra', 'virgin', 'light', 'full', 'clear', 'brown', 'white',
  'green', 'mixed', 'mature', 'boneless', 'firm', 'flat', 'split', 'double',
  'concentrated', 'sweet', 'style', 'natural', 'whole', 'raw', 'cooked',
  'plain', 'fine', 'finely', 'coarse', 'fat', 'root', 'garden', 'toasted',
  // Packaging / form nouns that do not change ingredient identity
  'fillet', 'fillets', 'bulb', 'bulbs', 'clove', 'cloves', 'leaf', 'leaves',
  'ring', 'head', 'bunch', 'tin', 'pot', 'pots', 'cube', 'cubes', 'wedge',
  'pack', 'oil',
]);

// Words that ARE meaningful identity words (kept even if short, e.g. 'cod', 'oil', 'soy', 'egg')
const KEEP_SHORT_WORDS = new Set(['cod', 'soy', 'egg', 'ham', 'oat', 'rye', 'pea', 'oil']);

function stemToken(w: string): string {
  if (w.length > 4 && w.endsWith('ies')) return `${w.slice(0, -3)}y`;
  if (w.length > 4 && w.endsWith('oes')) return w.slice(0, -2);
  if (w.length > 4 && w.endsWith('ves')) return `${w.slice(0, -3)}f`;
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us')) {
    return w.slice(0, -1);
  }
  return w;
}

function coreTokens(s: string, keepOil = false, keepSweet = false): Set<string> {
  const words = s
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  const result = new Set<string>();
  for (const raw of words) {
    if (raw === 'oil' && keepOil) {
      result.add('oil');
      continue;
    }
    if (raw === 'sweet' && keepSweet) {
      result.add('sweet');
      continue;
    }
    if (raw.length < 3 && !KEEP_SHORT_WORDS.has(raw)) continue;
    if (raw.length === 3 && !KEEP_SHORT_WORDS.has(raw)) continue;
    if (INGREDIENT_STOP_WORDS.has(raw)) continue;
    result.add(stemToken(raw));
  }
  return result;
}

function setsEqual(a: Set<string>, b: Set<string>): boolean {
  if (a.size === 0 || a.size !== b.size) return false;
  for (const item of a) {
    if (!b.has(item)) return false;
  }
  return true;
}

function matchByCoreTokens(
  lower: string,
  catalog: IngredientCatalogItem[],
  keepSweet: boolean
): IngredientCatalogItem | null {
  const queryHasOil = /\boil\b/.test(lower);
  const queryTokens = coreTokens(lower, queryHasOil, keepSweet);
  if (queryTokens.size === 0) return null;

  for (const item of catalog) {
    const itemNameLower = item.name.toLowerCase();
    const itemKeepOil = /\boil\b/.test(itemNameLower) && !/\bin oil\b/.test(itemNameLower);
    const nameTokens = coreTokens(itemNameLower, itemKeepOil, keepSweet);
    if (setsEqual(queryTokens, nameTokens)) {
      return item;
    }
    const idTokens = coreTokens(item.id.replace(/-/g, ' '), item.id.includes('oil'), keepSweet);
    if (setsEqual(queryTokens, idTokens)) {
      return item;
    }
  }

  return null;
}

export function matchCatalogIngredient(
  parsedName: string,
  catalog: IngredientCatalogItem[]
): IngredientCatalogItem | null {
  const lower = parsedName.toLowerCase().trim();
  if (!lower) return null;

  // 1. Exact normalized name match
  for (const item of catalog) {
    if (item.name.toLowerCase().trim() === lower) {
      return item;
    }
  }

  // 2. Exact core-identity token set match against item name or item id.
  // Requires EVERY core token on both sides to match so single shared words
  // (e.g. "beef stock" vs "beef mince", "black pepper" vs "bell pepper",
  // "plain flour" vs "flour tortilla wraps") never falsely cross-match.
  // When "sweet" appears in the query, prefer a match that preserves "sweet"
  // (e.g. "sweet potato" -> sweet-potato) before falling back to stop-word
  // stripping for generic sweet-prefixed produce (e.g. "sweet onion" -> onion).
  if (/\bsweet\b/.test(lower)) {
    const sweetMatch = matchByCoreTokens(lower, catalog, true);
    if (sweetMatch) return sweetMatch;
  }

  return matchByCoreTokens(lower, catalog, false);
}

const ALLERGEN_PATTERNS: Array<{ allergen: Allergen; pattern: RegExp }> = [
  { allergen: 'gluten', pattern: /\b(wheat|flour|bread|pasta|spaghetti|penne|noodle|couscous|barley|rye|tortilla|naan|pitta|soy sauce|crouton|breadcrumb)\b/i },
  { allergen: 'dairy', pattern: /\b(milk|cream|butter|cheese|cheddar|parmesan|mozzarella|feta|halloumi|ricotta|yogurt|yoghurt|whey|ghee|pesto)\b/i },
  { allergen: 'eggs', pattern: /\b(egg|eggs|mayo|mayonnaise|aioli)\b/i },
  { allergen: 'fish', pattern: /\b(fish|salmon|cod|haddock|tuna|mackerel|trout|anchovy|anchovies|sardine|sea bass)\b/i },
  { allergen: 'shellfish', pattern: /\b(prawn|prawns|shrimp|crab|lobster|mussel|mussels|clam|clams|scallop|oyster|squid|calamari)\b/i },
  { allergen: 'nuts', pattern: /\b(walnut|walnuts|almond|almonds|cashew|cashews|hazelnut|pecan|pistachio|pine nut|macadamia|pesto)\b/i },
  { allergen: 'peanuts', pattern: /\b(peanut|peanuts|satay)\b/i },
  { allergen: 'soy', pattern: /\b(soy|soya|tofu|edamame|tempeh|miso|tamari)\b/i },
  { allergen: 'sesame', pattern: /\b(sesame|tahini)\b/i },
];

export function inferAllergensFromName(name: string): Allergen[] {
  const found: Allergen[] = [];
  for (const { allergen, pattern } of ALLERGEN_PATTERNS) {
    if (pattern.test(name)) found.push(allergen);
  }
  return found;
}

function extractRecipeJsonLd(html: string): Record<string, unknown> | null {
  const regex = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;

  const isRecipeType = (t: unknown): boolean => {
    if (typeof t === 'string') return t.toLowerCase() === 'recipe';
    if (Array.isArray(t)) return t.some((x) => typeof x === 'string' && x.toLowerCase() === 'recipe');
    return false;
  };

  while ((match = regex.exec(html)) !== null) {
    const raw = match[1]?.trim();
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw);
      const candidates: unknown[] = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>)['@graph'])
          ? ((parsed as Record<string, unknown>)['@graph'] as unknown[])
          : [parsed];

      for (const c of candidates) {
        if (c && typeof c === 'object' && isRecipeType((c as Record<string, unknown>)['@type'])) {
          return c as Record<string, unknown>;
        }
      }
    } catch {
      // ignore invalid json-ld blocks
    }
  }
  return null;
}

function flattenInstructions(raw: unknown): string[] {
  if (!raw) return [];
  if (typeof raw === 'string') {
    return raw
      .split(/\r?\n+/)
      .map((s) => stripHtml(s).trim())
      .filter(Boolean);
  }
  if (Array.isArray(raw)) {
    const out: string[] = [];
    for (const item of raw) {
      if (typeof item === 'string') {
        const t = stripHtml(item).trim();
        if (t) out.push(t);
      } else if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>;
        if (Array.isArray(obj.itemListElement)) {
          out.push(...flattenInstructions(obj.itemListElement));
        } else if (typeof obj.text === 'string') {
          const t = stripHtml(obj.text).trim();
          if (t) out.push(t);
        }
      }
    }
    return out;
  }
  return [];
}

function stripHtml(s: string): string {
  return s
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ');
}

export function extractRecipeImageUrl(raw: unknown, baseUrl: string): string | undefined {
  const resolveCandidate = (candidate: unknown): string | undefined => {
    if (typeof candidate === 'string') {
      const trimmed = candidate.trim();
      if (!trimmed) return undefined;
      try {
        const resolved = new URL(trimmed, baseUrl).toString();
        return isSafeRecipeImageUrl(resolved, false) ? resolved : undefined;
      } catch {
        return undefined;
      }
    }
    if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
      const obj = candidate as Record<string, unknown>;
      return resolveCandidate(obj.url) ?? resolveCandidate(obj.contentUrl);
    }
    return undefined;
  };

  if (Array.isArray(raw)) {
    for (const item of raw) {
      const url = resolveCandidate(item);
      if (url) return url;
    }
    return undefined;
  }
  return resolveCandidate(raw);
}

export function parseRecipeFromHtml(
  html: string,
  sourceUrl: string,
  catalog: IngredientCatalogItem[]
): { recipe: Recipe; newCatalogItems: IngredientCatalogItem[] } {
  const ld = extractRecipeJsonLd(html);
  if (!ld) {
    throw new Error(
      'No schema.org Recipe metadata found at that URL. You can still add the recipe manually.'
    );
  }

  const title = stripHtml(String(ld.name ?? 'Imported Recipe')).trim();
  const description = stripHtml(String(ld.description ?? '')).trim().slice(0, 300);
  const servings = parseServings(ld.recipeYield);
  const prepMin = parseIsoDurationMinutes(String(ld.prepTime ?? '')) || 10;
  const cookMin = parseIsoDurationMinutes(String(ld.cookTime ?? '')) || 20;

  const rawIngs = Array.isArray(ld.recipeIngredient) ? ld.recipeIngredient.map(String) : [];
  const rawSteps = flattenInstructions(ld.recipeInstructions);

  const newCatalogItems: IngredientCatalogItem[] = [];
  const ingredients: RecipeIngredient[] = rawIngs
    .map((s) => stripHtml(s).trim())
    .filter(Boolean)
    .map((line, idx) => {
      const parsed = parseIngredientLine(line);
      const matched = matchCatalogIngredient(parsed.name, [...catalog, ...newCatalogItems]);
      let ingredientId: string;
      if (matched) {
        ingredientId = matched.id;
      } else {
        ingredientId =
          'custom-' +
          parsed.name
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '')
            .slice(0, 32) +
          '-' +
          crypto.randomBytes(2).toString('hex');
        newCatalogItems.push({
          id: ingredientId,
          name: parsed.name,
          aisle: 'Other',
          baseUnit:
            parsed.unit === 'ml' || parsed.unit === 'l' || parsed.unit === 'tbsp' || parsed.unit === 'tsp'
              ? 'ml'
              : parsed.unit === 'pcs' || parsed.unit === 'clove'
                ? 'pcs'
                : 'g',
          gramsPerPiece: 100,
          nutritionPer100: { kcal: 100, proteinG: 4, carbsG: 12, fatG: 3, fiberG: 2 },
          allergens: inferAllergensFromName(parsed.name),
        });
      }
      return {
        id: `ing-${idx + 1}`,
        ingredientId,
        name: matched?.name ?? parsed.name,
        quantity: parsed.quantity,
        unit: parsed.unit,
        prepNote: parsed.prepNote,
        orderIndex: idx,
      };
    });

  const steps = deriveCfeStepsFromText(ingredients, rawSteps);
  const nowIso = new Date().toISOString();

  const recipe: Recipe = {
    id: `imported-${crypto.randomBytes(4).toString('hex')}`,
    title,
    description,
    servings,
    prepMin,
    cookMin,
    sourceUrl,
    imageUrl: extractRecipeImageUrl(ld.image, sourceUrl),
    isFavorite: false,
    dietaryTags: [],
    appliances: ['hob'],
    ingredients,
    steps,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  return { recipe, newCatalogItems };
}

export async function importRecipeFromUrl(
  rawUrl: string,
  catalog: IngredientCatalogItem[]
): Promise<{ recipe: Recipe; newCatalogItems: IngredientCatalogItem[] }> {
  const { html, finalUrl } = await fetchPublicHtml(rawUrl);
  return parseRecipeFromHtml(html, finalUrl, catalog);
}
