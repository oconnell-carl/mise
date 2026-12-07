import type { IngredientCatalogItem, StoreId, StorePrice } from '../shared/types.js';
import { IRISH_STORES } from '../shared/types.js';

export interface StoreRefreshResult {
  storeId: StoreId;
  storeName: string;
  attempted: number;
  updatedLive: number;
  fallbackLocal: number;
  status: 'live_updated' | 'fallback_local' | 'local_only_store';
  message: string;
}

const STORE_SEARCH_URLS: Partial<Record<StoreId, (query: string) => string>> = {
  'tesco-ie': (q) => `https://www.tesco.ie/groceries/en-IE/search?query=${encodeURIComponent(q)}`,
  dunnes: (q) => `https://www.dunnesstoresgrocery.com/sm/delivery/rsid/258/results?q=${encodeURIComponent(q)}`,
  supervalu: (q) => `https://shop.supervalu.ie/sm/delivery/rsid/5550/results?q=${encodeURIComponent(q)}`,
};

/**
 * Extract a plausible EUR price from public supermarket HTML/JSON-LD without bypassing
 * any anti-bot or CAPTCHA gates.
 */
export function extractEurPriceFromHtml(html: string): number | null {
  // 1. Check JSON-LD Product/Offer price first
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

  // 2. Fallback: look for structured EUR currency price token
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
 * Attempt polite, read-only public price refresh for a subset of ingredients at an Irish supermarket.
 * Never bypasses CAPTCHAs or bot-protection: if blocked (403/429/challenge), stops immediately
 * and falls back cleanly to the local cached/editable catalogue.
 */
export async function refreshStorePricesLive(
  storeId: StoreId,
  ingredients: IngredientCatalogItem[],
  existingPrices: Map<string, StorePrice>,
  onUpdate: (price: StorePrice) => void,
  limit = 6
): Promise<StoreRefreshResult> {
  const store = IRISH_STORES.find((s) => s.id === storeId);
  const storeName = store?.name ?? storeId;
  const buildUrl = STORE_SEARCH_URLS[storeId];

  if (!store?.supportsLiveFetch || !buildUrl) {
    return {
      storeId,
      storeName,
      attempted: 0,
      updatedLive: 0,
      fallbackLocal: ingredients.length,
      status: 'local_only_store',
      message: `${storeName} does not publish a live online grocery catalogue; using your local editable EUR catalogue.`,
    };
  }

  // Only query built-in catalogue items (never custom user/imported recipe ingredient text)
  const sample = ingredients.filter((i) => !i.id.startsWith('custom-')).slice(0, limit);
  let updatedLive = 0;
  let blockedReason = '';

  const MAX_STORE_HTML_BYTES = 2 * 1024 * 1024;

  for (const ing of sample) {
    const url = buildUrl(ing.name);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(url, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'mise-local-price-checker/0.1 (personal household meal planner)',
          Accept: 'text/html,application/xhtml+xml',
        },
      });

      if (res.status === 403 || res.status === 429 || res.status === 503) {
        blockedReason = `HTTP ${res.status} (bot/rate gate)`;
        break;
      }
      if (!res.ok) continue;

      const cl = Number(res.headers.get('content-length') ?? 0);
      if (Number.isFinite(cl) && cl > MAX_STORE_HTML_BYTES) continue;

      const reader = res.body?.getReader();
      let html = '';
      if (reader) {
        const chunks: Uint8Array[] = [];
        let total = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > MAX_STORE_HTML_BYTES) {
            await reader.cancel();
            break;
          }
          chunks.push(value);
        }
        const merged = new Uint8Array(total);
        let offset = 0;
        for (const c of chunks) {
          merged.set(c, offset);
          offset += c.byteLength;
        }
        html = new TextDecoder('utf-8').decode(merged);
      }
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
      attempted: sample.length,
      updatedLive,
      fallbackLocal: sample.length - updatedLive,
      status: 'live_updated',
      message: `Updated ${updatedLive} live EUR price(s) from ${storeName}. Remaining items use local cached prices.`,
    };
  }

  return {
    storeId,
    storeName,
    attempted: sample.length,
    updatedLive: 0,
    fallbackLocal: ingredients.length,
    status: 'fallback_local',
    message: `${storeName} public web pages could not be fetched automatically (${blockedReason || 'no structured price found'}). Falling back cleanly to local editable EUR prices.`,
  };
}
