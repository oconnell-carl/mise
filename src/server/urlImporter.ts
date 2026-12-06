import dns from 'node:dns/promises';
import net from 'node:net';
import crypto from 'node:crypto';
import type {
  IngredientCatalogItem,
  Recipe,
  RecipeIngredient,
  Unit,
} from '../shared/types.js';
import { deriveCfeStepsFromText } from '../shared/cfe.js';

const MAX_HTML_BYTES = 2 * 1024 * 1024; // 2 MB cap
const FETCH_TIMEOUT_MS = 10_000;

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
    if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
      return true; // link-local
    }
    if (lower.startsWith('::ffff:')) {
      return isBlockedIp(lower.slice(7));
    }
    return false;
  }
  return true;
}

export async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid URL format.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// recipe URLs are allowed.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.ts.net')
  ) {
    throw new Error('Private or local network URLs are not allowed.');
  }

  if (net.isIP(host)) {
    if (isBlockedIp(host)) {
      throw new Error('Private or loopback IP addresses are not allowed.');
    }
    return parsed;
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
  return parsed;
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
  // Split optional prep note after comma
  const [mainPart, ...noteParts] = clean.split(',');
  const prepNote = noteParts.join(',').trim() || undefined;
  const text = (mainPart ?? clean).trim();

  // Match leading quantity like "500g", "1 1/2 tbsp", "2 large", "½ tsp"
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
    // Convert US/imperial cups/oz/lb into metric ml/g cleanly
    if (rawUnit === 'cup' || rawUnit === 'cups') qty = Math.round(qty * 240);
    if (rawUnit === 'oz') qty = Math.round(qty * 28.35);
    if (rawUnit === 'lb') qty = Math.round(qty * 454);
  } else {
    name = [m[3], m[4]].filter(Boolean).join(' ').trim();
  }

  // Strip leading "of "
  name = name.replace(/^of\s+/i, '').trim() || clean;
  return { quantity: Math.max(0.1, Math.round(qty * 100) / 100), unit, name, prepNote };
}

export function matchCatalogIngredient(
  parsedName: string,
  catalog: IngredientCatalogItem[]
): IngredientCatalogItem | null {
  const lower = parsedName.toLowerCase();
  // Exact or substring match
  for (const item of catalog) {
    const itemLower = item.name.toLowerCase();
    if (lower === itemLower || lower.includes(itemLower) || itemLower.includes(lower)) {
      return item;
    }
  }
  // Token overlap match
  const tokens = lower
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4);
  let best: IngredientCatalogItem | null = null;
  let bestScore = 0;
  for (const item of catalog) {
    const itemWords = item.name
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/);
    const overlap = tokens.filter((t) => itemWords.some((w) => w.includes(t) || t.includes(w))).length;
    if (overlap > bestScore) {
      bestScore = overlap;
      best = item;
    }
  }
  return bestScore > 0 ? best : null;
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
          baseUnit: parsed.unit === 'ml' || parsed.unit === 'l' || parsed.unit === 'tbsp' || parsed.unit === 'tsp' ? 'ml' : parsed.unit === 'pcs' || parsed.unit === 'clove' ? 'pcs' : 'g',
          gramsPerPiece: 100,
          nutritionPer100: { kcal: 100, proteinG: 4, carbsG: 12, fatG: 3, fiberG: 2 },
          allergens: [],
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
  const safeUrl = await assertSafePublicUrl(rawUrl);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const res = await fetch(safeUrl.toString(), {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'mise-local-recipe-importer/0.1 (personal household app)',
        Accept: 'text/html,application/xhtml+xml',
      },
    });

    if (!res.ok) {
      throw new Error(`Recipe URL returned HTTP ${res.status}.`);
    }

    const buf = await res.arrayBuffer();
    if (buf.byteLength > MAX_HTML_BYTES) {
      throw new Error('Recipe page exceeded the 2 MB size limit.');
    }
    const html = new TextDecoder('utf-8').decode(buf);
    return parseRecipeFromHtml(html, safeUrl.toString(), catalog);
  } finally {
    clearTimeout(timer);
  }
}
