import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/server/app.js';
import { MiseDb } from '../src/server/db.js';
import {
  CONTENT_SECURITY_POLICY,
  FixedWindowRateLimiter,
  HSTS_HEADER_VALUE,
  wrapStoreRefreshHandler,
} from '../src/server/securityMiddleware.js';

async function listen(app: express.Express): Promise<{ server: Server; baseUrl: string }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const address = server.address() as AddressInfo;
      resolve({ server, baseUrl: `http://127.0.0.1:${address.port}` });
    });
  });
}

async function closeServer(server: Server): Promise<void> {
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

describe('security headers middleware', () => {
  it('sets defensive headers on API responses without x-powered-by', async () => {
    const db = new MiseDb(':memory:');
    const app = createApp(db);
    const { server, baseUrl } = await listen(app);
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      expect(res.status).toBe(200);
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.get('x-frame-options')).toBe('DENY');
      expect(res.headers.get('referrer-policy')).toBe('no-referrer');
      expect(res.headers.get('permissions-policy')).toBe('camera=(), microphone=(), geolocation=()');
      expect(res.headers.get('content-security-policy')).toBe(CONTENT_SECURITY_POLICY);
      expect(res.headers.get('x-powered-by')).toBeNull();
      expect(res.headers.get('strict-transport-security')).toBeNull();

      const csp = res.headers.get('content-security-policy') ?? '';
      for (const directive of [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "font-src 'self'",
        "img-src 'self' https: data: blob:",
        "connect-src 'self'",
        "frame-ancestors 'none'",
        "base-uri 'self'",
        "object-src 'none'",
        "form-action 'self'",
      ]) {
        expect(csp).toContain(directive);
      }
    } finally {
      await closeServer(server);
      db.close();
    }
  });

  it('sets HSTS only when the request is HTTPS or forwarded as HTTPS', async () => {
    const db = new MiseDb(':memory:');
    const app = createApp(db);
    const { server, baseUrl } = await listen(app);
    try {
      const plain = await fetch(`${baseUrl}/api/health`);
      expect(plain.headers.get('strict-transport-security')).toBeNull();

      const forwardedHttps = await fetch(`${baseUrl}/api/health`, {
        headers: { 'x-forwarded-proto': 'https' },
      });
      expect(forwardedHttps.headers.get('strict-transport-security')).toBe(HSTS_HEADER_VALUE);

      const forwardedChain = await fetch(`${baseUrl}/api/health`, {
        headers: { 'x-forwarded-proto': 'https, http' },
      });
      expect(forwardedChain.headers.get('strict-transport-security')).toBe(HSTS_HEADER_VALUE);

      const forwardedHttp = await fetch(`${baseUrl}/api/health`, {
        headers: { 'x-forwarded-proto': 'http' },
      });
      expect(forwardedHttp.headers.get('strict-transport-security')).toBeNull();
    } finally {
      await closeServer(server);
      db.close();
    }
  });

  it('sets security headers on unknown routes and error responses', async () => {
    const db = new MiseDb(':memory:');
    const app = createApp(db);
    const { server, baseUrl } = await listen(app);
    try {
      const notFound = await fetch(`${baseUrl}/api/does-not-exist`);
      expect(notFound.status).toBe(404);
      expect(notFound.headers.get('x-content-type-options')).toBe('nosniff');
      expect(notFound.headers.get('x-frame-options')).toBe('DENY');
      expect(notFound.headers.get('referrer-policy')).toBe('no-referrer');
      expect(notFound.headers.get('content-security-policy')).toBeTruthy();
      expect(notFound.headers.get('x-powered-by')).toBeNull();
    } finally {
      await closeServer(server);
      db.close();
    }
  });
});

describe('FixedWindowRateLimiter', () => {
  it('allows up to max requests, denies the next with retryAfter, and resets after the window', () => {
    let current = 10_000;
    const limiter = new FixedWindowRateLimiter({
      windowMs: 5_000,
      max: 2,
      maxEntries: 10,
      now: () => current,
    });

    expect(limiter.check('client-a')).toMatchObject({ allowed: true, remaining: 1 });
    expect(limiter.check('client-a')).toMatchObject({ allowed: true, remaining: 0 });
    const denied = limiter.check('client-a');
    expect(denied.allowed).toBe(false);
    expect(denied.remaining).toBe(0);
    expect(denied.retryAfterSec).toBe(5);
    expect(limiter.check('client-b').allowed).toBe(true);

    current += 4_999;
    expect(limiter.check('client-a')).toMatchObject({ allowed: false, retryAfterSec: 1 });

    current += 1;
    expect(limiter.check('client-a')).toMatchObject({ allowed: true, remaining: 1 });
  });

  it('tracks separate windows per client key', () => {
    const current = 1_000;
    const limiter = new FixedWindowRateLimiter({
      windowMs: 1_000,
      max: 1,
      maxEntries: 10,
      now: () => current,
    });
    expect(limiter.check('ip-1').allowed).toBe(true);
    expect(limiter.check('ip-1').allowed).toBe(false);
    expect(limiter.check('ip-2').allowed).toBe(true);
    expect(limiter.size).toBe(2);
  });

  it('bounds memory with maxEntries by evicting expired and oldest keys', () => {
    let current = 1_000;
    const limiter = new FixedWindowRateLimiter({
      windowMs: 1_000,
      max: 1,
      maxEntries: 3,
      now: () => current,
    });

    for (let i = 0; i < 50; i += 1) {
      expect(limiter.check(`ip-${i}`).allowed).toBe(true);
      expect(limiter.size).toBeLessThanOrEqual(3);
    }

    current += 2_000;
    expect(limiter.check('fresh-ip').allowed).toBe(true);
    expect(limiter.size).toBe(1);
  });

  it('evicts the oldest entry when full and preserves recently used entries', () => {
    const limiter = new FixedWindowRateLimiter({
      windowMs: 60_000,
      max: 1,
      maxEntries: 2,
      now: () => 5_000,
    });
    expect(limiter.check('oldest').allowed).toBe(true);
    expect(limiter.check('recent').allowed).toBe(true);
    expect(limiter.check('oldest').allowed).toBe(false);
    expect(limiter.check('newcomer').allowed).toBe(true);
    expect(limiter.size).toBe(2);
    expect(limiter.check('oldest').allowed).toBe(false);
    expect(limiter.check('recent').allowed).toBe(true);
  });
});

describe('rate limiting in the Express app', () => {
  it('returns 429 with Retry-After and JSON error on auth endpoints once the limit is exceeded', async () => {
    let current = 1_000;
    const db = new MiseDb(':memory:');
    const app = createApp(db, {
      rateLimits: {
        auth: { windowMs: 10_000, max: 2, maxEntries: 100 },
        now: () => current,
      },
    });
    const { server, baseUrl } = await listen(app);
    try {
      const first = await fetch(`${baseUrl}/api/auth/login`, { method: 'POST' });
      expect(first.status).toBe(400);
      expect(first.headers.get('x-ratelimit-limit')).toBe('2');
      expect(first.headers.get('x-ratelimit-remaining')).toBe('1');

      const second = await fetch(`${baseUrl}/api/auth/register`, { method: 'POST' });
      expect(second.status).toBe(400);
      expect(second.headers.get('x-ratelimit-remaining')).toBe('0');

      const limited = await fetch(`${baseUrl}/api/auth/login`, { method: 'POST' });
      expect(limited.status).toBe(429);
      expect(limited.headers.get('retry-after')).toBe('10');
      const body = (await limited.json()) as { error?: string };
      expect(typeof body.error).toBe('string');
      expect((body.error ?? '').length).toBeGreaterThan(0);

      current += 10_000;
      const afterReset = await fetch(`${baseUrl}/api/auth/login`, { method: 'POST' });
      expect(afterReset.status).toBe(400);
    } finally {
      await closeServer(server);
      db.close();
    }
  });

  it('limits outbound-fetching endpoints and returns 429 with Retry-After', async () => {
    let current = 1_000;
    const db = new MiseDb(':memory:');
    const app = createApp(db, {
      rateLimits: {
        outbound: { windowMs: 30_000, max: 3, maxEntries: 100 },
        refreshCooldownMs: 0,
        now: () => current,
      },
    });
    const { server, baseUrl } = await listen(app);
    try {
      const search = await fetch(`${baseUrl}/api/stores/lidl-ie/search`);
      expect(search.status).toBe(400);

      const link = await fetch(
        `${baseUrl}/api/stores/lidl-ie/prices/chicken-breast/link-product`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        }
      );
      expect(link.status).toBe(400);

      const refresh = await fetch(`${baseUrl}/api/stores/lidl-ie/refresh`, { method: 'POST' });
      expect(refresh.status).toBe(200);

      const limited = await fetch(`${baseUrl}/api/stores/lidl-ie/search?q=beans`);
      expect(limited.status).toBe(429);
      expect(limited.headers.get('retry-after')).toBe('30');
      const body = (await limited.json()) as { error?: string };
      expect(typeof body.error).toBe('string');

      const importLimited = await fetch(`${baseUrl}/api/recipes/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      expect(importLimited.status).toBe(429);
      expect(importLimited.headers.get('retry-after')).toBe('30');

      current += 30_000;
      const afterReset = await fetch(`${baseUrl}/api/stores/lidl-ie/search`);
      expect(afterReset.status).toBe(400);
    } finally {
      await closeServer(server);
      db.close();
    }
  });

  it('applies the outbound limiter to recipe import', async () => {
    const db = new MiseDb(':memory:');
    const app = createApp(db, {
      rateLimits: {
        outbound: { windowMs: 10_000, max: 1, maxEntries: 10 },
        now: () => 4_000,
      },
    });
    const { server, baseUrl } = await listen(app);
    try {
      const first = await fetch(`${baseUrl}/api/recipes/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      expect(first.status).toBe(400);

      const second = await fetch(`${baseUrl}/api/recipes/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      expect(second.status).toBe(429);
      expect(second.headers.get('retry-after')).toBe('10');
      const body = (await second.json()) as { error?: string };
      expect(typeof body.error).toBe('string');
    } finally {
      await closeServer(server);
      db.close();
    }
  });

  it('enforces per-store cooldown on repeated refresh calls with 429 and Retry-After', async () => {
    let current = 20_000;
    const db = new MiseDb(':memory:');
    const app = createApp(db, {
      rateLimits: {
        outbound: { windowMs: 60_000, max: 100, maxEntries: 100 },
        refreshCooldownMs: 5_000,
        now: () => current,
      },
    });
    const { server, baseUrl } = await listen(app);
    try {
      const first = await fetch(`${baseUrl}/api/stores/lidl-ie/refresh`, { method: 'POST' });
      expect(first.status).toBe(200);

      const immediate = await fetch(`${baseUrl}/api/stores/lidl-ie/refresh`, { method: 'POST' });
      expect(immediate.status).toBe(429);
      expect(immediate.headers.get('retry-after')).toBe('5');
      const body = (await immediate.json()) as { error?: string };
      expect(typeof body.error).toBe('string');

      current += 4_000;
      const stillCooling = await fetch(`${baseUrl}/api/stores/lidl-ie/refresh`, { method: 'POST' });
      expect(stillCooling.status).toBe(429);
      expect(stillCooling.headers.get('retry-after')).toBe('1');

      current += 1_000;
      const afterCooldown = await fetch(`${baseUrl}/api/stores/lidl-ie/refresh`, { method: 'POST' });
      expect(afterCooldown.status).toBe(200);
    } finally {
      await closeServer(server);
      db.close();
    }
  });
});

describe('store refresh guard', () => {
  it('rejects a concurrent refresh while one is in flight', async () => {
    let current = 50_000;
    let releaseGate: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    let markEntered: () => void = () => {};
    const entered = new Promise<void>((resolve) => {
      markEntered = resolve;
    });

    const app = express();
    app.post(
      '/api/stores/:storeId/refresh',
      wrapStoreRefreshHandler({ cooldownMs: 60_000, now: () => current }, async (req, res) => {
        if (req.params.storeId === 'lidl-ie') {
          markEntered();
          await gate;
        }
        res.json({ ok: true });
      })
    );
    const { server, baseUrl } = await listen(app);
    try {
      const firstPromise = fetch(`${baseUrl}/api/stores/lidl-ie/refresh`, { method: 'POST' });
      await entered;

      const concurrent = await fetch(`${baseUrl}/api/stores/lidl-ie/refresh`, { method: 'POST' });
      expect(concurrent.status).toBe(429);
      expect(concurrent.headers.get('retry-after')).toBe('1');
      const concurrentBody = (await concurrent.json()) as { error?: string };
      expect(typeof concurrentBody.error).toBe('string');

      const otherStore = await fetch(`${baseUrl}/api/stores/tesco-ie/refresh`, { method: 'POST' });
      await otherStore;

      releaseGate();
      const first = await firstPromise;
      expect(first.status).toBe(200);

      const rapidRepeat = await fetch(`${baseUrl}/api/stores/lidl-ie/refresh`, { method: 'POST' });
      expect(rapidRepeat.status).toBe(429);
      expect(rapidRepeat.headers.get('retry-after')).toBe('60');

      current += 60_000;
      const afterCooldown = await fetch(`${baseUrl}/api/stores/lidl-ie/refresh`, {
        method: 'POST',
      });
      expect(afterCooldown.status).toBe(200);
    } finally {
      await closeServer(server);
    }
  });

  it('keeps the in-flight lock held when the client aborts mid-refresh until async work settles', async () => {
    let current = 80_000;
    let releaseWork: () => void = () => {};
    const workGate = new Promise<void>((resolve) => {
      releaseWork = resolve;
    });
    let markStarted: () => void = () => {};
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });

    const app = express();
    app.post(
      '/api/stores/:storeId/refresh',
      wrapStoreRefreshHandler({ cooldownMs: 10_000, now: () => current }, async (_req, res) => {
        markStarted();
        await workGate;
        if (!res.writableEnded) {
          res.json({ ok: true });
        }
      })
    );
    const { server, baseUrl } = await listen(app);
    try {
      const ac = new AbortController();
      const abortedReq = fetch(`${baseUrl}/api/stores/lidl-ie/refresh`, {
        method: 'POST',
        signal: ac.signal,
      }).catch(() => null);
      await started;
      ac.abort();
      await abortedReq;

      const whileStillRunning = await fetch(`${baseUrl}/api/stores/lidl-ie/refresh`, {
        method: 'POST',
      });
      expect(whileStillRunning.status).toBe(429);
      expect(whileStillRunning.headers.get('retry-after')).toBe('1');

      releaseWork();
      await new Promise((resolve) => setImmediate(resolve));

      current += 10_000;
      const afterWorkDone = await fetch(`${baseUrl}/api/stores/lidl-ie/refresh`, {
        method: 'POST',
      });
      expect(afterWorkDone.status).toBe(200);
    } finally {
      await closeServer(server);
    }
  });

  it('releases the in-flight lock without applying a cooldown when the handler throws', async () => {
    let attempts = 0;
    const app = express();
    app.post(
      '/api/stores/:storeId/refresh',
      wrapStoreRefreshHandler({ cooldownMs: 60_000, now: () => 90_000 }, async (_req, res) => {
        attempts += 1;
        if (attempts === 1) {
          throw new Error('Upstream store timeout');
        }
        res.json({ ok: true, attempts });
      })
    );
    app.use(
      (
        err: unknown,
        _req: express.Request,
        res: express.Response,
        _next: express.NextFunction
      ) => {
        res.status(500).json({ error: err instanceof Error ? err.message : 'failed' });
      }
    );
    const { server, baseUrl } = await listen(app);
    try {
      const failed = await fetch(`${baseUrl}/api/stores/lidl-ie/refresh`, { method: 'POST' });
      expect(failed.status).toBe(500);

      const retried = await fetch(`${baseUrl}/api/stores/lidl-ie/refresh`, { method: 'POST' });
      expect(retried.status).toBe(200);
      const body = (await retried.json()) as { ok: boolean; attempts: number };
      expect(body).toEqual({ ok: true, attempts: 2 });
    } finally {
      await closeServer(server);
    }
  });

  it('isolates rate-limit buckets per client IP behind a trusted proxy', async () => {
    const db = new MiseDb(':memory:');
    const app = createApp(db, {
      trustProxy: true,
      rateLimits: {
        auth: { windowMs: 60_000, max: 1, maxEntries: 10 },
        now: () => 100_000,
      },
    });
    const { server, baseUrl } = await listen(app);
    try {
      const clientA1 = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'X-Forwarded-For': '203.0.113.10' },
      });
      expect(clientA1.status).toBe(400);

      const clientA2 = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'X-Forwarded-For': '203.0.113.10' },
      });
      expect(clientA2.status).toBe(429);

      const clientB1 = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'X-Forwarded-For': '203.0.113.20' },
      });
      expect(clientB1.status).toBe(400);
    } finally {
      await closeServer(server);
      db.close();
    }
  });
});
