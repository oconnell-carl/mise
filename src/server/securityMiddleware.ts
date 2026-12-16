import type { NextFunction, Request, RequestHandler, Response } from 'express';

export const HSTS_HEADER_VALUE = 'max-age=31536000; includeSubDomains';

export const CONTENT_SECURITY_POLICY = [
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
].join('; ');

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const forwarded = req.headers['x-forwarded-proto'];
  const values = Array.isArray(forwarded) ? forwarded : [forwarded];
  return values.some(
    (value) => typeof value === 'string' && value.split(',')[0]?.trim().toLowerCase() === 'https'
  );
}

export function securityHeadersMiddleware(req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
  if (isHttpsRequest(req)) {
    res.setHeader('Strict-Transport-Security', HSTS_HEADER_VALUE);
  }
  next();
}

export interface RateLimitRule {
  windowMs: number;
  max: number;
  maxEntries?: number;
}

export interface ResolvedRateLimitRule {
  windowMs: number;
  max: number;
  maxEntries: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
}

export interface RateLimiterOptions extends RateLimitRule {
  now?: () => number;
  message?: string;
}

export interface SecurityRateLimitConfig {
  auth?: Partial<RateLimitRule>;
  outbound?: Partial<RateLimitRule>;
  refreshCooldownMs?: number;
  now?: () => number;
}

export const DEFAULT_AUTH_RATE_LIMIT: RateLimitRule = {
  windowMs: 15 * 60 * 1000,
  max: 20,
  maxEntries: 5_000,
};

export const DEFAULT_OUTBOUND_RATE_LIMIT: RateLimitRule = {
  windowMs: 60 * 1000,
  max: 40,
  maxEntries: 5_000,
};

export const DEFAULT_REFRESH_COOLDOWN_MS = 30_000;

interface WindowEntry {
  count: number;
  resetAt: number;
}

export class FixedWindowRateLimiter {
  private readonly windowMs: number;
  private readonly max: number;
  private readonly maxEntries: number;
  private readonly now: () => number;
  private readonly entries = new Map<string, WindowEntry>();

  constructor(options: ResolvedRateLimitRule & { now?: () => number }) {
    this.windowMs = Math.max(1, Math.trunc(options.windowMs));
    this.max = Math.max(1, Math.trunc(options.max));
    this.maxEntries = Math.max(1, Math.trunc(options.maxEntries));
    this.now = options.now ?? Date.now;
  }

  get limit(): number {
    return this.max;
  }

  get size(): number {
    return this.entries.size;
  }

  check(key: string): RateLimitDecision {
    const current = this.now();
    let entry = this.entries.get(key);
    if (entry && current >= entry.resetAt) {
      this.entries.delete(key);
      entry = undefined;
    }
    if (!entry) {
      if (this.entries.size >= this.maxEntries) {
        this.evictOldest(current);
      }
      entry = { count: 0, resetAt: current + this.windowMs };
      this.entries.set(key, entry);
    } else {
      this.entries.delete(key);
      this.entries.set(key, entry);
    }
    if (entry.count >= this.max) {
      return {
        allowed: false,
        remaining: 0,
        retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - current) / 1000)),
      };
    }
    entry.count += 1;
    return {
      allowed: true,
      remaining: Math.max(0, this.max - entry.count),
      retryAfterSec: 0,
    };
  }

  private evictOldest(current: number): void {
    for (const [key, entry] of this.entries) {
      if (current >= entry.resetAt) {
        this.entries.delete(key);
      }
    }
    while (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) return;
      this.entries.delete(oldestKey);
    }
  }
}

export function createRateLimiter(options: RateLimiterOptions): RequestHandler {
  const limiter = new FixedWindowRateLimiter({
    windowMs: options.windowMs,
    max: options.max,
    maxEntries: options.maxEntries ?? 5_000,
    now: options.now,
  });
  const errorMessage = options.message ?? 'Too many requests. Please wait before trying again.';

  return (req: Request, res: Response, next: NextFunction): void => {
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const decision = limiter.check(key);
    res.setHeader('X-RateLimit-Limit', String(limiter.limit));
    res.setHeader('X-RateLimit-Remaining', String(decision.remaining));
    if (!decision.allowed) {
      res.setHeader('Retry-After', String(decision.retryAfterSec));
      res.status(429).json({ error: errorMessage });
      return;
    }
    next();
  };
}

export interface StoreRefreshGuardOptions {
  cooldownMs: number;
  maxEntries?: number;
  now?: () => number;
  message?: string;
}

export type StoreRefreshLease =
  | { allowed: true; complete: (succeeded: boolean) => void }
  | { allowed: false; retryAfterSec: number; message: string };

export class StoreRefreshGuard {
  private readonly cooldownMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;
  private readonly errorMessage: string;
  private readonly inFlight = new Set<string>();
  private readonly cooldownUntil = new Map<string, number>();

  constructor(options: StoreRefreshGuardOptions) {
    this.cooldownMs = Math.max(0, Math.trunc(options.cooldownMs));
    this.maxEntries = Math.max(1, Math.trunc(options.maxEntries ?? 1_000));
    this.now = options.now ?? Date.now;
    this.errorMessage =
      options.message ?? 'A refresh for this store is already in progress or was just completed.';
  }

  tryAcquire(storeId: string): StoreRefreshLease {
    const current = this.now();
    if (this.inFlight.has(storeId)) {
      return { allowed: false, retryAfterSec: 1, message: this.errorMessage };
    }
    const until = this.cooldownUntil.get(storeId);
    if (until !== undefined && current < until) {
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((until - current) / 1000)),
        message: this.errorMessage,
      };
    }
    this.inFlight.add(storeId);
    let completed = false;
    return {
      allowed: true,
      complete: (succeeded: boolean) => {
        if (completed) return;
        completed = true;
        this.inFlight.delete(storeId);
        if (succeeded && this.cooldownMs > 0) {
          const finishedAt = this.now();
          this.pruneCooldowns(finishedAt);
          if (!this.cooldownUntil.has(storeId) && this.cooldownUntil.size >= this.maxEntries) {
            const oldestKey = this.cooldownUntil.keys().next().value;
            if (oldestKey !== undefined) {
              this.cooldownUntil.delete(oldestKey);
            }
          }
          this.cooldownUntil.set(storeId, finishedAt + this.cooldownMs);
        }
      },
    };
  }

  private pruneCooldowns(current: number): void {
    for (const [key, until] of this.cooldownUntil) {
      if (current >= until) {
        this.cooldownUntil.delete(key);
      }
    }
  }
}

export function wrapStoreRefreshHandler(
  options: StoreRefreshGuardOptions,
  handler: (req: Request, res: Response) => Promise<boolean | void>
): RequestHandler {
  const guard = new StoreRefreshGuard(options);

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const storeId = String(req.params.storeId ?? '');
    const lease = guard.tryAcquire(storeId);
    if (!lease.allowed) {
      res.setHeader('Retry-After', String(lease.retryAfterSec));
      res.status(429).json({ error: lease.message });
      return;
    }
    let succeeded = false;
    try {
      const outcome = await handler(req, res);
      succeeded = outcome !== false && res.statusCode < 400;
    } catch (err) {
      next(err);
    } finally {
      lease.complete(succeeded);
    }
  };
}
