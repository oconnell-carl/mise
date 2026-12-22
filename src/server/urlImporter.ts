import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import crypto from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import {
  FALLBACK_PLACEHOLDER_NUTRITION,
  type Allergen,
  type IngredientCatalogItem,
  type Recipe,
  type RecipeIngredient,
  type Unit,
} from '../shared/types.js';
import { deriveCfeStepsFromText } from '../shared/cfe.js';
import {
  detectIpFamily,
  isBlockedHostname,
  isBlockedIp,
  isLocalRecipeImagePath,
  normalizeHostname,
  sanitizePublicHttpUrl,
  unwrapHostname,
} from '../shared/urlSafety.js';
import { parseYouTubeVideoId } from '../shared/youtube.js';
import {
  buildYouTubeRecipeDraft,
  extractYouTubePageData,
  isAllowedYouTubeCaptionUrl,
  parseYouTubeCaptions,
  selectPreferredCaptionTrack,
  type YouTubeTranscriptCue,
} from './youtubeImporter.js';
import { assertOutboundFetchAllowed } from './offlineGuard.js';

export { isBlockedIp } from '../shared/urlSafety.js';

const MAX_HTML_BYTES = 2 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 5;
export const DEFAULT_DNS_LOOKUP_TIMEOUT_MS = 3_000;
const DNS_TIMEOUT_SENTINEL = Symbol('dns-timeout');

export interface ValidatedPublicTarget {
  url: URL;
  address: string;
  family: 4 | 6;
}

export type PublicDnsLookup = (
  hostname: string
) => Promise<Array<{ address: string; family: number }>>;

export type PinnedHttpRequest = (
  options: http.RequestOptions,
  callback: (res: http.IncomingMessage) => void
) => http.ClientRequest;

export interface FetchPublicHtmlOptions {
  timeoutMs?: number;
  dnsTimeoutMs?: number;
  lookupDns?: PublicDnsLookup;
  requestHttp?: PinnedHttpRequest;
  requestHttps?: PinnedHttpRequest;
  offlineMode?: boolean;
}

export interface ResolveSafeImageUrlOptions {
  allowLocalAsset?: boolean;
  lookupDns?: PublicDnsLookup;
  offlineMode?: boolean;
  dnsTimeoutMs?: number;
}

export interface AssertSafePublicUrlOptions {
  offlineMode?: boolean;
  dnsTimeoutMs?: number;
}

const MAX_IMAGE_CANDIDATES = 5;
const MAX_CAPTION_BYTES = 512 * 1024;
const MAX_CAPTION_REDIRECTS = 2;

export interface ImportRecipeResult {
  recipe: Recipe;
  newCatalogItems: IngredientCatalogItem[];
  sourceType: 'recipe-page' | 'youtube';
  isPartialDraft: boolean;
  importNotice?: string;
}

function resolveDnsTimeoutMs(timeoutMs?: number): number {
  return timeoutMs !== undefined && Number.isFinite(timeoutMs) && timeoutMs > 0
    ? timeoutMs
    : DEFAULT_DNS_LOOKUP_TIMEOUT_MS;
}

export function createBoundedDnsLookup(
  lookupDns: PublicDnsLookup,
  timeoutMs: number = DEFAULT_DNS_LOOKUP_TIMEOUT_MS
): PublicDnsLookup {
  const effectiveTimeoutMs = resolveDnsTimeoutMs(timeoutMs);
  return async (hostname: string) => {
    const timeoutAbort = new AbortController();
    const lookupPromise = Promise.resolve().then(() => lookupDns(hostname));
    lookupPromise.catch(() => undefined);

    const timeoutPromise: Promise<typeof DNS_TIMEOUT_SENTINEL> = delay(
      effectiveTimeoutMs,
      DNS_TIMEOUT_SENTINEL,
      { signal: timeoutAbort.signal }
    ).catch(() => DNS_TIMEOUT_SENTINEL);

    try {
      const outcome = await Promise.race([lookupPromise, timeoutPromise]);
      if (outcome === DNS_TIMEOUT_SENTINEL) {
        throw new Error('DNS lookup timed out.');
      }
      return outcome;
    } finally {
      timeoutAbort.abort();
    }
  };
}

export async function defaultDnsLookup(
  hostname: string,
  timeoutMs: number = DEFAULT_DNS_LOOKUP_TIMEOUT_MS
): Promise<Array<{ address: string; family: number }>> {
  return createBoundedDnsLookup(
    (target) => dns.lookup(target, { all: true }),
    timeoutMs
  )(hostname);
}

export function createRequestDnsLookup(
  lookupDns: PublicDnsLookup = defaultDnsLookup
): PublicDnsLookup {
  const inflightByHost = new Map<string, Promise<Array<{ address: string; family: number }>>>();
  return (hostname: string) => {
    const key = normalizeHostname(hostname);
    const existing = inflightByHost.get(key);
    if (existing) {
      return existing;
    }
    const pending = Promise.resolve().then(() => lookupDns(key));
    pending.catch(() => undefined);
    inflightByHost.set(key, pending);
    return pending;
  };
}

function withOptionalDnsTimeout(
  lookupDns: PublicDnsLookup,
  timeoutMs?: number
): PublicDnsLookup {
  if (timeoutMs === undefined) {
    return lookupDns;
  }
  if (lookupDns === defaultDnsLookup) {
    return (target: string) => defaultDnsLookup(target, timeoutMs);
  }
  return createBoundedDnsLookup(lookupDns, timeoutMs);
}

export async function assertSafePublicUrl(
  rawUrl: string,
  lookupDns: PublicDnsLookup = defaultDnsLookup,
  options?: AssertSafePublicUrlOptions
): Promise<ValidatedPublicTarget> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid URL format.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// recipe URLs are allowed.');
  }

  const unwrapped = unwrapHostname(parsed.hostname);
  const host = normalizeHostname(parsed.hostname);
  if (isBlockedHostname(host)) {
    throw new Error('Private or local network URLs are not allowed.');
  }

  const hostIpFamily = detectIpFamily(host);
  const ipFamily = hostIpFamily || detectIpFamily(unwrapped);
  if (ipFamily === 4 || ipFamily === 6) {
    const ipCandidate = hostIpFamily ? host : unwrapped;
    if (isBlockedIp(ipCandidate)) {
      throw new Error('Private or loopback IP addresses are not allowed.');
    }
    parsed.username = '';
    parsed.password = '';
    return { url: parsed, address: ipCandidate, family: ipFamily };
  }

  if (unwrapped.includes(':') || !host.includes('.')) {
    throw new Error('Private or local network URLs are not allowed.');
  }

  assertOutboundFetchAllowed('recipe URL DNS lookup', options?.offlineMode);

  const effectiveLookup = withOptionalDnsTimeout(lookupDns, options?.dnsTimeoutMs);

  const records = await effectiveLookup(host);
  if (records.length === 0) {
    throw new Error('Could not resolve hostname.');
  }
  for (const rec of records) {
    if (isBlockedIp(rec.address)) {
      throw new Error('URL resolves to a private or loopback IP address.');
    }
  }
  const primary = records[0]!;
  parsed.username = '';
  parsed.password = '';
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

export function isSafeRecipeImageUrl(raw?: string, allowLocalAsset = true): boolean {
  return sanitizePublicHttpUrl(raw, { allowLocalAsset }) !== null;
}

export async function resolveSafeRecipeImageUrl(
  raw?: string,
  options?: ResolveSafeImageUrlOptions
): Promise<string | undefined> {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const allowLocalAsset = options?.allowLocalAsset ?? true;
  if (allowLocalAsset && isLocalRecipeImagePath(trimmed)) {
    return trimmed;
  }
  try {
    const validated = await assertSafePublicUrl(trimmed, options?.lookupDns, {
      offlineMode: options?.offlineMode,
      dnsTimeoutMs: options?.dnsTimeoutMs,
    });
    return validated.url.toString();
  } catch {
    return undefined;
  }
}

export async function fetchPublicHtml(
  rawUrl: string,
  maxRedirects = MAX_REDIRECTS,
  maxBytes = MAX_HTML_BYTES,
  options?: FetchPublicHtmlOptions
): Promise<{ html: string; finalUrl: string }> {
  assertOutboundFetchAllowed('recipe URL import', options?.offlineMode);
  let currentUrl = rawUrl;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const target = await assertSafePublicUrl(currentUrl, options?.lookupDns, {
      offlineMode: options?.offlineMode,
      dnsTimeoutMs: options?.dnsTimeoutMs,
    });
    const response = await requestPinnedOnce(target, maxBytes, options);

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
  maxBytes: number,
  options?: FetchPublicHtmlOptions
): Promise<{ statusCode: number; location?: string; body: string }> {
  assertOutboundFetchAllowed('recipe URL HTTP request', options?.offlineMode);
  return new Promise((resolve, reject) => {
    const isHttps = target.url.protocol === 'https:';
    const requestFn = isHttps
      ? (options?.requestHttps ?? https.request)
      : (options?.requestHttp ?? http.request);
    const timeoutMs =
      options?.timeoutMs !== undefined && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
        ? options.timeoutMs
        : FETCH_TIMEOUT_MS;
    const req = requestFn(
      {
        protocol: target.url.protocol,
        hostname: target.url.hostname,
        port: target.url.port || (isHttps ? 443 : 80),
        path: `${target.url.pathname}${target.url.search}`,
        method: 'GET',
        timeout: timeoutMs,
        lookup: (_host, opts, cb) => {
          if (opts?.all) {
            cb(null, [{ address: target.address, family: target.family }]);
            return;
          }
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
  'fillet', 'fillets', 'bulb', 'bulbs', 'clove', 'cloves', 'leaf', 'leaves',
  'ring', 'head', 'bunch', 'tin', 'pot', 'pots', 'cube', 'cubes', 'wedge',
  'pack', 'oil',
]);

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

  for (const item of catalog) {
    if (item.name.toLowerCase().trim() === lower) {
      return item;
    }
  }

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
      continue;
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

function collectRecipeImageCandidates(raw: unknown, baseUrl: string): string[] {
  const candidates: string[] = [];
  const seen = new Set<string>();

  const visit = (candidate: unknown): void => {
    if (candidates.length >= MAX_IMAGE_CANDIDATES) return;
    if (typeof candidate === 'string') {
      const trimmed = candidate.trim();
      if (!trimmed) return;
      try {
        const resolved = new URL(trimmed, baseUrl).toString();
        const sanitized = sanitizePublicHttpUrl(resolved, { allowLocalAsset: false });
        if (sanitized && !seen.has(sanitized)) {
          seen.add(sanitized);
          candidates.push(sanitized);
        }
      } catch {
        return;
      }
      return;
    }
    if (Array.isArray(candidate)) {
      for (const item of candidate) {
        if (candidates.length >= MAX_IMAGE_CANDIDATES) break;
        visit(item);
      }
      return;
    }
    if (candidate && typeof candidate === 'object') {
      const obj = candidate as Record<string, unknown>;
      visit(obj.url);
      visit(obj.contentUrl);
    }
  };

  visit(raw);
  return candidates;
}

export function extractRecipeImageUrl(raw: unknown, baseUrl: string): string | undefined {
  return collectRecipeImageCandidates(raw, baseUrl)[0];
}

export async function extractSafeRecipeImageUrl(
  raw: unknown,
  baseUrl: string,
  lookupDns?: PublicDnsLookup,
  offlineMode?: boolean,
  dnsTimeoutMs?: number
): Promise<string | undefined> {
  const candidates = collectRecipeImageCandidates(raw, baseUrl);
  const scopedLookup = createRequestDnsLookup(
    withOptionalDnsTimeout(lookupDns ?? defaultDnsLookup, dnsTimeoutMs)
  );
  for (const candidate of candidates) {
    const safeUrl = await resolveSafeRecipeImageUrl(candidate, {
      allowLocalAsset: false,
      lookupDns: scopedLookup,
      offlineMode,
    });
    if (safeUrl) return safeUrl;
  }
  return undefined;
}

export function createFallbackCatalogItem(
  ingredientId: string,
  name: string,
  unit: Unit
): IngredientCatalogItem {
  return {
    id: ingredientId,
    name: name.trim(),
    aisle: 'Other',
    baseUnit:
      unit === 'ml' || unit === 'l' || unit === 'tbsp' || unit === 'tsp'
        ? 'ml'
        : unit === 'pcs' || unit === 'clove'
          ? 'pcs'
          : 'g',
    gramsPerPiece: 100,
    nutritionPer100: { ...FALLBACK_PLACEHOLDER_NUTRITION },
    allergens: inferAllergensFromName(name),
    nutritionEstimated: true,
  };
}

export function buildRecipeIngredientsFromLines(
  rawLines: string[],
  catalog: IngredientCatalogItem[]
): { ingredients: RecipeIngredient[]; newCatalogItems: IngredientCatalogItem[] } {
  const newCatalogItems: IngredientCatalogItem[] = [];
  const ingredients: RecipeIngredient[] = rawLines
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
        newCatalogItems.push(createFallbackCatalogItem(ingredientId, parsed.name, parsed.unit));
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

  return { ingredients, newCatalogItems };
}

function parseRecipeFromHtmlInternal(
  html: string,
  sourceUrl: string,
  catalog: IngredientCatalogItem[]
): { recipe: Recipe; newCatalogItems: IngredientCatalogItem[]; rawImage: unknown } {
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
  const { ingredients, newCatalogItems } = buildRecipeIngredientsFromLines(rawIngs, catalog);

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

  return { recipe, newCatalogItems, rawImage: ld.image };
}

export function parseRecipeFromHtml(
  html: string,
  sourceUrl: string,
  catalog: IngredientCatalogItem[]
): { recipe: Recipe; newCatalogItems: IngredientCatalogItem[] } {
  const youtubeVideoId = parseYouTubeVideoId(sourceUrl);
  if (youtubeVideoId) {
    const page = extractYouTubePageData(html, youtubeVideoId);
    const draft = buildYouTubeRecipeDraft(page, [], catalog, buildRecipeIngredientsFromLines);
    return {
      recipe: {
        ...draft.recipe,
        imageUrl: extractRecipeImageUrl(draft.rawImageCandidates, sourceUrl),
      },
      newCatalogItems: draft.newCatalogItems,
    };
  }
  const { recipe, newCatalogItems } = parseRecipeFromHtmlInternal(html, sourceUrl, catalog);
  return { recipe, newCatalogItems };
}

export async function importRecipeFromUrl(
  rawUrl: string,
  catalog: IngredientCatalogItem[],
  options?: FetchPublicHtmlOptions
): Promise<ImportRecipeResult> {
  const { html, finalUrl } = await fetchPublicHtml(rawUrl, undefined, undefined, options);
  const youtubeVideoId = parseYouTubeVideoId(finalUrl) ?? parseYouTubeVideoId(rawUrl);

  if (youtubeVideoId) {
    const page = extractYouTubePageData(html, youtubeVideoId);
    let transcriptCues: YouTubeTranscriptCue[] = [];
    const preferredTrack = selectPreferredCaptionTrack(page.captionTracks);
    if (preferredTrack && isAllowedYouTubeCaptionUrl(preferredTrack.baseUrl, finalUrl)) {
      try {
        const captionRes = await fetchPublicHtml(
          preferredTrack.baseUrl,
          MAX_CAPTION_REDIRECTS,
          MAX_CAPTION_BYTES,
          options
        );
        transcriptCues = parseYouTubeCaptions(captionRes.html);
      } catch {
        transcriptCues = [];
      }
    }

    const draft = buildYouTubeRecipeDraft(
      page,
      transcriptCues,
      catalog,
      buildRecipeIngredientsFromLines
    );
    const imageUrl = await extractSafeRecipeImageUrl(
      draft.rawImageCandidates,
      finalUrl,
      options?.lookupDns,
      options?.offlineMode,
      options?.dnsTimeoutMs
    );
    return {
      recipe: {
        ...draft.recipe,
        imageUrl,
      },
      newCatalogItems: draft.newCatalogItems,
      sourceType: 'youtube',
      isPartialDraft: draft.isPartialDraft,
      importNotice: draft.importNotice,
    };
  }

  const { recipe, newCatalogItems, rawImage } = parseRecipeFromHtmlInternal(html, finalUrl, catalog);
  const imageUrl = await extractSafeRecipeImageUrl(
    rawImage,
    finalUrl,
    options?.lookupDns,
    options?.offlineMode,
    options?.dnsTimeoutMs
  );
  return {
    recipe: {
      ...recipe,
      imageUrl,
    },
    newCatalogItems,
    sourceType: 'recipe-page',
    isPartialDraft: false,
  };
}
