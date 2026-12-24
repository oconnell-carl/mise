import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildE2eServerEnv, E2E_SERVER_BASE_ENV_KEYS } from '../e2e/serverEnv.js';
import { createApp } from '../src/server/app.js';
import { MiseDb } from '../src/server/db.js';
import { startServer } from '../src/server/index.js';
import {
  assertOutboundFetchAllowed,
  E2E_OFFLINE_ENV_VAR,
  OFFLINE_FETCH_BLOCKED_CODE,
  OfflineFetchBlockedError,
  resolveOfflineMode,
} from '../src/server/offlineGuard.js';
import { SEED_INGREDIENTS } from '../src/server/seedData.js';
import {
  fetchStoreProductDetail,
  refreshStorePricesLive,
  searchStoreProducts,
} from '../src/server/storeFetcher.js';
import {
  assertSafePublicUrl,
  fetchPublicHtml,
  importRecipeFromUrl,
  resolveSafeRecipeImageUrl,
  type PinnedHttpRequest,
  type PublicDnsLookup,
} from '../src/server/urlImporter.js';
import type { StorePrice } from '../src/shared/types.js';

interface TestServerContext {
  db: MiseDb;
  server: ReturnType<ReturnType<typeof createApp>['listen']>;
  baseUrl: string;
  cleanup?: () => void;
}

async function startTempApp(options?: Parameters<typeof createApp>[1]): Promise<TestServerContext> {
  const db = new MiseDb(':memory:');
  const app = createApp(db, options);
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address() as AddressInfo;
  return {
    db,
    server,
    baseUrl: `http://127.0.0.1:${addr.port}`,
  };
}

async function stopTempApp(ctx: TestServerContext): Promise<void> {
  await new Promise<void>((resolve) => ctx.server.close(() => resolve()));
  ctx.db.close();
  ctx.cleanup?.();
}

describe('E2E server environment allowlist', () => {
  it('includes only allowlisted variables and drops ambient host secrets', () => {
    const hostEnv: NodeJS.ProcessEnv = {
      PATH: '/usr/local/bin:/usr/bin',
      HOME: '/home/secret-user',
      AWS_SECRET_ACCESS_KEY: 'super-secret-aws-key',
      ANTHROPIC_AUTH_TOKEN: 'secret-token',
      DATABASE_URL: 'postgres://user:pass@host/db',
      RAILWAY_ENVIRONMENT: 'production',
      MISE_AUTH_REQUIRED: 'true',
      MISE_INVITE_CODE: 'HOST-INVITE',
      NODE_OPTIONS: '--require /tmp/evil.js',
    };

    const env = buildE2eServerEnv({
      port: 4123,
      dbPath: '/tmp/mise-e2e/mise.db',
      hostEnv,
    });

    expect(Object.keys(env).sort()).toEqual([...E2E_SERVER_BASE_ENV_KEYS].sort());
    expect(env).toEqual({
      PATH: '/usr/local/bin:/usr/bin',
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: '4123',
      MISE_DB_PATH: '/tmp/mise-e2e/mise.db',
      [E2E_OFFLINE_ENV_VAR]: 'true',
    });
    expect(env.AWS_SECRET_ACCESS_KEY).toBeUndefined();
    expect(env.ANTHROPIC_AUTH_TOKEN).toBeUndefined();
    expect(env.RAILWAY_ENVIRONMENT).toBeUndefined();
    expect(env.MISE_AUTH_REQUIRED).toBeUndefined();
    expect(env.MISE_INVITE_CODE).toBeUndefined();
    expect(env.HOME).toBeUndefined();
    expect(env.NODE_OPTIONS).toBeUndefined();
  });

  it('includes MISE_AUTH_REQUIRED and MISE_INVITE_CODE only when explicitly requested', () => {
    const env = buildE2eServerEnv({
      port: 4124,
      dbPath: '/tmp/mise-e2e/auth.db',
      authRequired: true,
      inviteCode: 'TEST-INVITE',
      hostEnv: { PATH: '/usr/bin', SECRET_KEY: 'hidden' },
    });

    expect(env.MISE_AUTH_REQUIRED).toBe('true');
    expect(env.MISE_INVITE_CODE).toBe('TEST-INVITE');
    expect(env[E2E_OFFLINE_ENV_VAR]).toBe('true');
    expect(env.SECRET_KEY).toBeUndefined();
  });

  it('prevents ambient secrets in parent process.env from leaking into spawned child processes', () => {
    const secretKey = 'MISE_UNIT_TEST_AMBIENT_SECRET';
    const previousSecret = process.env[secretKey];
    process.env[secretKey] = 'never-leak-me';
    try {
      const childEnv = buildE2eServerEnv({
        port: 4125,
        dbPath: '/tmp/mise-e2e/child.db',
      });
      const raw = execFileSync(
        process.execPath,
        ['-e', 'process.stdout.write(JSON.stringify(process.env))'],
        { env: childEnv, encoding: 'utf8' }
      );
      const observed = JSON.parse(raw) as Record<string, string>;
      expect(observed[secretKey]).toBeUndefined();
      expect(observed.HOST).toBe('127.0.0.1');
      expect(observed.PORT).toBe('4125');
      expect(observed.MISE_DB_PATH).toBe('/tmp/mise-e2e/child.db');
      expect(observed[E2E_OFFLINE_ENV_VAR]).toBe('true');
    } finally {
      if (previousSecret === undefined) {
        delete process.env[secretKey];
      } else {
        process.env[secretKey] = previousSecret;
      }
    }
  });
});

describe('Server-side offline fetch guard', () => {
  const originalOfflineEnv = process.env[E2E_OFFLINE_ENV_VAR];
  const contexts: TestServerContext[] = [];

  afterEach(async () => {
    vi.restoreAllMocks();
    if (originalOfflineEnv === undefined) {
      delete process.env[E2E_OFFLINE_ENV_VAR];
    } else {
      process.env[E2E_OFFLINE_ENV_VAR] = originalOfflineEnv;
    }
    while (contexts.length > 0) {
      const ctx = contexts.pop();
      if (ctx) {
        await stopTempApp(ctx);
      }
    }
  });

  it('parses MISE_E2E_OFFLINE flag strictly and defaults to off when unset', () => {
    expect(resolveOfflineMode(undefined, {})).toBe(false);
    expect(resolveOfflineMode(undefined, { [E2E_OFFLINE_ENV_VAR]: '' })).toBe(false);
    expect(resolveOfflineMode(undefined, { [E2E_OFFLINE_ENV_VAR]: 'false' })).toBe(false);
    expect(resolveOfflineMode(undefined, { [E2E_OFFLINE_ENV_VAR]: '0' })).toBe(false);
    expect(resolveOfflineMode(undefined, { [E2E_OFFLINE_ENV_VAR]: 'true' })).toBe(true);
    expect(resolveOfflineMode(undefined, { [E2E_OFFLINE_ENV_VAR]: ' TRUE ' })).toBe(true);
    expect(resolveOfflineMode(undefined, { [E2E_OFFLINE_ENV_VAR]: '1' })).toBe(true);
    expect(resolveOfflineMode(false, { [E2E_OFFLINE_ENV_VAR]: 'true' })).toBe(false);
    expect(resolveOfflineMode(true, {})).toBe(true);

    expect(() => assertOutboundFetchAllowed('test', false, { [E2E_OFFLINE_ENV_VAR]: 'true' })).not.toThrow();
    expect(() => assertOutboundFetchAllowed('test', true, {})).toThrow(OfflineFetchBlockedError);
  });

  it('blocks storeFetcher live search, detail, and refresh with zero fetch calls while keeping Aldi local-only', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('unexpected live fetch'));
    process.env[E2E_OFFLINE_ENV_VAR] = 'true';

    await expect(searchStoreProducts('dunnes', 'chicken')).rejects.toThrow(OfflineFetchBlockedError);
    await expect(searchStoreProducts('supervalu', 'pasta')).rejects.toThrow(OfflineFetchBlockedError);
    await expect(fetchStoreProductDetail('dunnes', 'sku-123')).rejects.toThrow(OfflineFetchBlockedError);

    const existing = new Map<string, StorePrice>();
    const onUpdate = vi.fn();
    await expect(
      refreshStorePricesLive('dunnes', SEED_INGREDIENTS.slice(0, 2), existing, onUpdate, 2)
    ).rejects.toThrow(OfflineFetchBlockedError);
    await expect(
      refreshStorePricesLive('supervalu', SEED_INGREDIENTS.slice(0, 2), existing, onUpdate, 2)
    ).rejects.toThrow(OfflineFetchBlockedError);
    await expect(
      refreshStorePricesLive('tesco-ie', SEED_INGREDIENTS.slice(0, 2), existing, onUpdate, 2)
    ).rejects.toThrow(OfflineFetchBlockedError);

    const aldiResult = await refreshStorePricesLive(
      'aldi-ie',
      SEED_INGREDIENTS.slice(0, 2),
      existing,
      onUpdate,
      2
    );
    expect(aldiResult.status).toBe('local_only_store');
    expect(aldiResult.attempted).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it('allows local-only store search and detail cleanly in offline mode while rejecting network-backed stores', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('unexpected live fetch'));
    process.env[E2E_OFFLINE_ENV_VAR] = 'true';

    await expect(searchStoreProducts('aldi-ie', 'chicken')).resolves.toEqual([]);
    await expect(searchStoreProducts('lidl-ie', 'pasta')).resolves.toEqual([]);
    await expect(fetchStoreProductDetail('aldi-ie', 'sku-123')).resolves.toBeNull();
    await expect(fetchStoreProductDetail('lidl-ie', 'sku-456')).resolves.toBeNull();
    await expect(fetchStoreProductDetail('dunnes', '')).resolves.toBeNull();

    await expect(searchStoreProducts('dunnes', 'chicken')).rejects.toThrow(OfflineFetchBlockedError);
    await expect(searchStoreProducts('supervalu', 'pasta')).rejects.toThrow(OfflineFetchBlockedError);
    await expect(fetchStoreProductDetail('dunnes', 'sku-123')).rejects.toThrow(OfflineFetchBlockedError);
    await expect(fetchStoreProductDetail('supervalu', 'sku-456')).rejects.toThrow(OfflineFetchBlockedError);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('preserves normal live storeFetcher behavior when MISE_E2E_OFFLINE is unset', async () => {
    delete process.env[E2E_OFFLINE_ENV_VAR];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          items: [
            {
              sku: 'dunnes-chicken-1',
              name: 'Dunnes Irish Chicken Breast Fillets 500g',
              brand: 'Dunnes Stores',
              priceNumeric: 5.5,
              available: true,
              unitOfSize: { abbreviation: 'g', size: 500 },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const products = await searchStoreProducts('dunnes', 'chicken');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(products).toHaveLength(1);
    expect(products[0]?.sku).toBe('dunnes-chicken-1');
  });

  it('blocks urlImporter DNS lookups and HTTP requests in offline mode while preserving local image assets', async () => {
    const lookupDns = vi.fn<PublicDnsLookup>(async () => [{ address: '198.51.100.10', family: 4 }]);
    const requestHttp = vi.fn<PinnedHttpRequest>();
    const requestHttps = vi.fn<PinnedHttpRequest>();

    await expect(
      fetchPublicHtml('https://recipes.example.com/pasta', undefined, undefined, {
        lookupDns,
        requestHttp,
        requestHttps,
        offlineMode: true,
      })
    ).rejects.toThrow(OfflineFetchBlockedError);

    await expect(
      fetchPublicHtml('http://198.51.100.10/pasta', undefined, undefined, {
        lookupDns,
        requestHttp,
        requestHttps,
        offlineMode: true,
      })
    ).rejects.toThrow(OfflineFetchBlockedError);

    await expect(
      importRecipeFromUrl('https://recipes.example.com/pasta', SEED_INGREDIENTS, {
        lookupDns,
        requestHttp,
        requestHttps,
        offlineMode: true,
      })
    ).rejects.toThrow(OfflineFetchBlockedError);

    await expect(
      assertSafePublicUrl('https://recipes.example.com/pasta', lookupDns, { offlineMode: true })
    ).rejects.toThrow(OfflineFetchBlockedError);

    expect(
      await resolveSafeRecipeImageUrl('/api/recipe-images/pasta.jpg', {
        allowLocalAsset: true,
        lookupDns,
        offlineMode: true,
      })
    ).toBe('/api/recipe-images/pasta.jpg');

    expect(
      await resolveSafeRecipeImageUrl('https://cdn.example.com/pasta.jpg', {
        allowLocalAsset: true,
        lookupDns,
        offlineMode: true,
      })
    ).toBeUndefined();

    expect(lookupDns).not.toHaveBeenCalled();
    expect(requestHttp).not.toHaveBeenCalled();
    expect(requestHttps).not.toHaveBeenCalled();
  });

  it('returns deterministic HTTP 503 responses on outbound API endpoints in offline mode without tripping refresh cooldowns', async () => {
    const lookupDns = vi.fn<PublicDnsLookup>(async () => [{ address: '198.51.100.10', family: 4 }]);
    const requestHttp = vi.fn<PinnedHttpRequest>();
    const requestHttps = vi.fn<PinnedHttpRequest>();
    const ctx = await startTempApp({
      offlineMode: true,
      lookupDns,
      requestHttp,
      requestHttps,
    });
    contexts.push(ctx);

    const importRes = await fetch(`${ctx.baseUrl}/api/recipes/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://recipes.example.com/pasta' }),
    });
    expect(importRes.status).toBe(503);
    const importBody = (await importRes.json()) as { error: string; code: string };
    expect(importBody.code).toBe(OFFLINE_FETCH_BLOCKED_CODE);
    expect(importBody.error).toContain(E2E_OFFLINE_ENV_VAR);

    const searchRes = await fetch(`${ctx.baseUrl}/api/stores/dunnes/search?q=chicken`);
    expect(searchRes.status).toBe(503);
    const searchBody = (await searchRes.json()) as { code: string };
    expect(searchBody.code).toBe(OFFLINE_FETCH_BLOCKED_CODE);

    const linkRes = await fetch(`${ctx.baseUrl}/api/stores/dunnes/prices/chicken-breast/link-product`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sku: '12345' }),
    });
    expect(linkRes.status).toBe(503);
    const linkBody = (await linkRes.json()) as { code: string };
    expect(linkBody.code).toBe(OFFLINE_FETCH_BLOCKED_CODE);

    const refreshRes1 = await fetch(`${ctx.baseUrl}/api/stores/dunnes/refresh`, { method: 'POST' });
    expect(refreshRes1.status).toBe(503);
    const refreshRes2 = await fetch(`${ctx.baseUrl}/api/stores/dunnes/refresh`, { method: 'POST' });
    expect(refreshRes2.status).toBe(503);

    const tescoRefreshRes = await fetch(`${ctx.baseUrl}/api/stores/tesco-ie/refresh`, { method: 'POST' });
    expect(tescoRefreshRes.status).toBe(503);

    const aldiRefreshRes = await fetch(`${ctx.baseUrl}/api/stores/aldi-ie/refresh`, { method: 'POST' });
    expect(aldiRefreshRes.status).toBe(200);
    const aldiBody = (await aldiRefreshRes.json()) as { status: string; attempted: number };
    expect(aldiBody.status).toBe('local_only_store');
    expect(aldiBody.attempted).toBe(0);

    const aldiSearchRes = await fetch(`${ctx.baseUrl}/api/stores/aldi-ie/search?q=chicken`);
    expect(aldiSearchRes.status).toBe(200);
    const aldiSearchBody = (await aldiSearchRes.json()) as { storeId: string; products: unknown[] };
    expect(aldiSearchBody.storeId).toBe('aldi-ie');
    expect(aldiSearchBody.products).toEqual([]);

    const aldiLinkRes = await fetch(`${ctx.baseUrl}/api/stores/aldi-ie/prices/chicken-breast/link-product`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sku: '12345' }),
    });
    expect(aldiLinkRes.status).toBe(404);

    const createRecipeRes = await fetch(`${ctx.baseUrl}/api/recipes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Offline Image Check',
        imageUrl: 'https://cdn.example.com/photo.jpg',
        ingredients: [],
        steps: [],
      }),
    });
    expect(createRecipeRes.status).toBe(201);
    const createdRecipe = (await createRecipeRes.json()) as { imageUrl?: string };
    expect(createdRecipe.imageUrl).toBeUndefined();

    expect(lookupDns).not.toHaveBeenCalled();
    expect(requestHttp).not.toHaveBeenCalled();
    expect(requestHttps).not.toHaveBeenCalled();
  });

  it('wires MISE_E2E_OFFLINE from startServer(env) without mutating global process.env', async () => {
    delete process.env[E2E_OFFLINE_ENV_VAR];
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-offline-start-'));
    const started = startServer({
      HOST: '127.0.0.1',
      PORT: '0',
      MISE_DB_PATH: path.join(tmpDir, 'mise.db'),
      [E2E_OFFLINE_ENV_VAR]: 'true',
    });
    await new Promise<void>((resolve) => {
      if (started.server.listening) {
        resolve();
        return;
      }
      started.server.once('listening', () => resolve());
    });
    const addr = started.server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    contexts.push({
      db: started.db,
      server: started.server,
      baseUrl,
      cleanup: () => {
        started.shutdownController.unregister();
        fs.rmSync(tmpDir, { recursive: true, force: true });
      },
    });

    const res = await fetch(`${baseUrl}/api/stores/dunnes/search?q=onion`);
    expect(res.status).toBe(503);
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe(OFFLINE_FETCH_BLOCKED_CODE);
  });

  it('keeps normal URL importing working when MISE_E2E_OFFLINE is unset', async () => {
    delete process.env[E2E_OFFLINE_ENV_VAR];
    const fixtureHtml = `<!doctype html><html><head><script type="application/ld+json">${JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'Recipe',
      name: 'Live Mode Test Soup',
      recipeYield: '2 servings',
      recipeIngredient: ['200g carrots'],
      recipeInstructions: [{ '@type': 'HowToStep', text: 'Simmer carrots until tender.' }],
    })}</script></head><body></body></html>`;

    const mockOrigin = await new Promise<http.Server>((resolve) => {
      const s = http.createServer((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(fixtureHtml);
      });
      s.listen(0, '127.0.0.1', () => resolve(s));
    });
    const originPort = (mockOrigin.address() as AddressInfo).port;

    try {
      const ctx = await startTempApp({
        lookupDns: async () => [{ address: '198.51.100.42', family: 4 }],
        requestHttp: (reqOpts, cb) =>
          http.request(
            {
              ...reqOpts,
              hostname: '127.0.0.1',
              port: originPort,
              lookup: undefined,
            },
            cb
          ),
      });
      contexts.push(ctx);

      const res = await fetch(`${ctx.baseUrl}/api/recipes/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'http://recipes.example.com/soup', draft: true }),
      });
      expect(res.status).toBe(200);
      const data = (await res.json()) as { recipe: { title: string } };
      expect(data.recipe.title).toBe('Live Mode Test Soup');
    } finally {
      await new Promise<void>((resolve) => mockOrigin.close(() => resolve()));
    }
  });
});
