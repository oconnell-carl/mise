import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  computeSessionExpiryIso,
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  parseCookieHeader,
  resolveAuthRequired,
  resolveInviteCode,
  serializeClearSessionCookie,
  serializeSessionCookie,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  verifyInviteCode,
  verifyPassword,
} from '../src/server/auth.js';
import { createApp, getMondayIso, type CreateAppOptions } from '../src/server/app.js';
import { DEFAULT_USER_EMAIL, MiseDb } from '../src/server/db.js';
import type {
  AuthStatusPayload,
  HouseholdSettings,
  MealPlan,
  PublicUser,
  Recipe,
  ShoppingListSummary,
  StorePrice,
} from '../src/shared/types.js';

function addDaysUtcIso(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.split('-').map(Number);
  const date = new Date(Date.UTC(year!, month! - 1, day! + days));
  return date.toISOString().slice(0, 10);
}

interface TestServerHandle {
  db: MiseDb;
  server: Server;
  baseUrl: string;
  host: string;
  close: () => Promise<void>;
}

async function startTestServer(options?: CreateAppOptions): Promise<TestServerHandle> {
  const db = new MiseDb(':memory:');
  const app = createApp(db, options);
  let server!: Server;
  let baseUrl = '';
  let host = '';
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      host = `127.0.0.1:${addr.port}`;
      baseUrl = `http://${host}`;
      resolve();
    });
  });
  return {
    db,
    server,
    baseUrl,
    host,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
    },
  };
}

function getSetCookieHeader(res: Response): string {
  const headers = res.headers as Headers & { getSetCookie?: () => string[] };
  if (typeof headers.getSetCookie === 'function') {
    const list = headers.getSetCookie();
    if (list.length > 0) return list[0] ?? '';
  }
  return res.headers.get('set-cookie') ?? '';
}

function extractCookiePair(res: Response): string {
  const setCookie = getSetCookieHeader(res);
  const firstSegment = setCookie.split(';')[0]?.trim() ?? '';
  return firstSegment;
}

function extractRawTokenFromCookie(cookiePair: string): string {
  const parsed = parseCookieHeader(cookiePair);
  return parsed[SESSION_COOKIE_NAME] ?? '';
}

async function registerUser(
  baseUrl: string,
  payload: { email: string; password: string; displayName: string; inviteCode?: string },
  extraHeaders?: Record<string, string>
): Promise<{ res: Response; cookie: string; setCookie: string; body: { user?: PublicUser; error?: string } }> {
  const res = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...extraHeaders,
    },
    body: JSON.stringify(payload),
  });
  const setCookie = getSetCookieHeader(res);
  const cookie = extractCookiePair(res);
  const body = (await res.json()) as { user?: PublicUser; error?: string };
  return { res, cookie, setCookie, body };
}

async function loginUser(
  baseUrl: string,
  payload: { email: string; password: string },
  extraHeaders?: Record<string, string>
): Promise<{ res: Response; cookie: string; setCookie: string; body: { user?: PublicUser; error?: string } }> {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...extraHeaders,
    },
    body: JSON.stringify(payload),
  });
  const setCookie = getSetCookieHeader(res);
  const cookie = extractCookiePair(res);
  const body = (await res.json()) as { user?: PublicUser; error?: string };
  return { res, cookie, setCookie, body };
}

describe('auth crypto and config helpers', () => {
  it('hashes passwords with scrypt format and unique salts, and verifies accurately', async () => {
    const hashA = await hashPassword('sourdough-loaf-2026');
    const hashB = await hashPassword('sourdough-loaf-2026');
    expect(hashA).toMatch(/^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
    expect(hashB).toMatch(/^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
    expect(hashA).not.toBe(hashB);

    expect(await verifyPassword('sourdough-loaf-2026', hashA)).toBe(true);
    expect(await verifyPassword('wrong-password', hashA)).toBe(false);
    expect(await verifyPassword('!disabled', '!disabled')).toBe(false);
    expect(await verifyPassword('sourdough-loaf-2026', 'scrypt$bad$hash')).toBe(false);
    expect(await verifyPassword('a'.repeat(129), hashA)).toBe(false);
  });

  it('resolves authRequired defaults cleanly across local, Railway, and explicit overrides', () => {
    expect(resolveAuthRequired(true, {})).toBe(true);
    expect(resolveAuthRequired(false, { RAILWAY_ENVIRONMENT: 'production', MISE_AUTH_REQUIRED: 'true' })).toBe(false);
    expect(resolveAuthRequired(undefined, { NODE_ENV: 'production' })).toBe(false);
    expect(resolveAuthRequired(undefined, { RAILWAY_ENVIRONMENT: 'production' })).toBe(true);
    expect(resolveAuthRequired(undefined, { RAILWAY_ENVIRONMENT: 'production', MISE_AUTH_REQUIRED: 'false' })).toBe(false);
    expect(resolveAuthRequired(undefined, { MISE_AUTH_REQUIRED: 'true' })).toBe(true);
    expect(resolveAuthRequired(undefined, {})).toBe(false);
  });

  it('resolves and verifies optional invite codes in constant time', () => {
    expect(resolveInviteCode(undefined, {})).toBeNull();
    expect(resolveInviteCode('   ', {})).toBeNull();
    expect(resolveInviteCode('  kitchen-pass  ', {})).toBe('kitchen-pass');
    expect(verifyInviteCode(undefined, null)).toBe(true);
    expect(verifyInviteCode(undefined, 'kitchen-pass')).toBe(false);
    expect(verifyInviteCode('wrong', 'kitchen-pass')).toBe(false);
    expect(verifyInviteCode('  kitchen-pass ', 'kitchen-pass')).toBe(true);
  });

  it('serializes and parses session cookies with expected security flags', () => {
    const token = generateSessionToken();
    const httpCookie = serializeSessionCookie(token, { secure: false });
    expect(httpCookie).toContain(`${SESSION_COOKIE_NAME}=${token}`);
    expect(httpCookie).toContain('HttpOnly');
    expect(httpCookie).toContain('Path=/');
    expect(httpCookie).toContain('SameSite=Lax');
    expect(httpCookie).toContain(`Max-Age=${SESSION_TTL_SECONDS}`);
    expect(httpCookie).not.toContain('Secure');

    const httpsCookie = serializeSessionCookie(token, { secure: true });
    expect(httpsCookie).toContain('; Secure');

    const cleared = serializeClearSessionCookie({ secure: true });
    expect(cleared).toContain(`${SESSION_COOKIE_NAME}=`);
    expect(cleared).toContain('Max-Age=0');
    expect(cleared).toContain('HttpOnly');
    expect(cleared).toContain('SameSite=Lax');
    expect(cleared).toContain('; Secure');

    const parsed = parseCookieHeader(`other=1; ${SESSION_COOKIE_NAME}=${token}`);
    expect(parsed[SESSION_COOKIE_NAME]).toBe(token);
  });
});

describe('auth lifecycle, gating, session expiry, and password rotation', () => {
  let srv: TestServerHandle;

  beforeAll(async () => {
    srv = await startTestServer({ authRequired: true, inviteCode: '' });
  });

  afterAll(async () => {
    await srv.close();
  });

  it('allows /api/health and /api/auth/me unauthenticated while gating protected routes with 401', async () => {
    const healthRes = await fetch(`${srv.baseUrl}/api/health`);
    expect(healthRes.status).toBe(200);

    const meRes = await fetch(`${srv.baseUrl}/api/auth/me`);
    expect(meRes.status).toBe(200);
    const me = (await meRes.json()) as AuthStatusPayload;
    expect(me).toEqual({
      user: null,
      authRequired: true,
      inviteCodeRequired: false,
    });

    const protectedChecks: Array<[string, RequestInit | undefined]> = [
      ['/api/bootstrap', undefined],
      ['/api/recipes', undefined],
      ['/api/shopping-list/2026-12-14', undefined],
      [
        '/api/settings',
        { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ servings: 2 }) },
      ],
      [
        '/api/recipes',
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Soup' }) },
      ],
      [
        '/api/plans/generate',
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ weekStart: '2026-12-14' }) },
      ],
      [
        '/api/shopping-list/2026-12-14/check',
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ itemKey: 'a', checked: true }) },
      ],
      [
        '/api/stores/tesco-ie/prices/chicken-breast',
        { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ priceEur: 5, packSize: 500 }) },
      ],
    ];

    for (const [route, init] of protectedChecks) {
      const res = await fetch(`${srv.baseUrl}${route}`, init);
      expect(res.status, `Expected 401 for ${route}`).toBe(401);
    }
  });

  it('validates registration fields and runs full register -> me -> logout -> login -> password change lifecycle', async () => {
    const badEmail = await registerUser(srv.baseUrl, {
      email: 'not-an-email',
      password: 'valid-password-123',
      displayName: 'Alice',
    });
    expect(badEmail.res.status).toBe(400);

    const shortPw = await registerUser(srv.baseUrl, {
      email: 'alice@example.com',
      password: 'short',
      displayName: 'Alice',
    });
    expect(shortPw.res.status).toBe(400);

    const longPw = await registerUser(srv.baseUrl, {
      email: 'alice@example.com',
      password: 'x'.repeat(129),
      displayName: 'Alice',
    });
    expect(longPw.res.status).toBe(400);

    const emptyName = await registerUser(srv.baseUrl, {
      email: 'alice@example.com',
      password: 'valid-password-123',
      displayName: '   ',
    });
    expect(emptyName.res.status).toBe(400);

    const reg = await registerUser(srv.baseUrl, {
      email: 'Alice@Example.com',
      password: 'valid-password-123',
      displayName: 'Alice O’Connor',
    });
    expect(reg.res.status).toBe(201);
    expect(reg.body.user?.email).toBe('alice@example.com');
    expect(reg.body.user?.displayName).toBe('Alice O’Connor');
    expect(reg.body.user?.role).toBe('member');
    expect(Object.hasOwn(reg.body.user ?? {}, 'passwordHash')).toBe(false);
    expect(reg.setCookie).toContain('HttpOnly');
    expect(reg.setCookie).toContain('SameSite=Lax');
    expect(reg.setCookie).toContain('Path=/');
    expect(reg.setCookie).toContain(`Max-Age=${SESSION_TTL_SECONDS}`);
    expect(reg.setCookie).not.toContain('; Secure');

    const rawRegToken = extractRawTokenFromCookie(reg.cookie);
    expect(rawRegToken.length).toBeGreaterThanOrEqual(32);
    const storedUser = srv.db.getUserByEmail('alice@example.com');
    expect(storedUser).not.toBeNull();
    expect(storedUser?.passwordHash).toMatch(/^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
    expect(storedUser?.passwordHash).not.toContain('valid-password-123');

    const storedSession = srv.db.getSessionByTokenHash(hashSessionToken(rawRegToken));
    expect(storedSession?.userId).toBe(storedUser?.id);
    expect(srv.db.getSessionByTokenHash(rawRegToken)).toBeNull();

    const dup = await registerUser(srv.baseUrl, {
      email: 'ALICE@example.com',
      password: 'another-password-123',
      displayName: 'Alice Clone',
    });
    expect(dup.res.status).toBe(409);

    const meAuthed = (await (
      await fetch(`${srv.baseUrl}/api/auth/me`, { headers: { Cookie: reg.cookie } })
    ).json()) as AuthStatusPayload;
    expect(meAuthed.user?.email).toBe('alice@example.com');

    const logoutRes = await fetch(`${srv.baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: reg.cookie },
    });
    expect(logoutRes.status).toBe(200);
    expect(getSetCookieHeader(logoutRes)).toContain('Max-Age=0');
    expect(srv.db.getSessionByTokenHash(hashSessionToken(rawRegToken))).toBeNull();

    const meAfterLogout = (await (
      await fetch(`${srv.baseUrl}/api/auth/me`, { headers: { Cookie: reg.cookie } })
    ).json()) as AuthStatusPayload;
    expect(meAfterLogout.user).toBeNull();

    const bootAfterLogout = await fetch(`${srv.baseUrl}/api/bootstrap`, {
      headers: { Cookie: reg.cookie },
    });
    expect(bootAfterLogout.status).toBe(401);

    const missingEmailLogin = await loginUser(srv.baseUrl, {
      email: 'nobody@example.com',
      password: 'valid-password-123',
    });
    expect(missingEmailLogin.res.status).toBe(401);
    expect(missingEmailLogin.body.error).toBe('Invalid email or password.');

    const wrongPwLogin = await loginUser(srv.baseUrl, {
      email: 'alice@example.com',
      password: 'wrong-password-123',
    });
    expect(wrongPwLogin.res.status).toBe(401);
    expect(wrongPwLogin.body.error).toBe('Invalid email or password.');

    const defaultUserLogin = await loginUser(srv.baseUrl, {
      email: DEFAULT_USER_EMAIL,
      password: '!disabled',
    });
    expect(defaultUserLogin.res.status).toBe(401);
    expect(defaultUserLogin.body.error).toBe('Invalid email or password.');

    const loginOne = await loginUser(srv.baseUrl, {
      email: 'alice@example.com',
      password: 'valid-password-123',
    });
    expect(loginOne.res.status).toBe(200);
    expect(loginOne.body.user?.email).toBe('alice@example.com');

    const loginTwo = await loginUser(srv.baseUrl, {
      email: 'alice@example.com',
      password: 'valid-password-123',
    });
    expect(loginTwo.res.status).toBe(200);

    const unauthPwChange = await fetch(`${srv.baseUrl}/api/auth/password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        currentPassword: 'valid-password-123',
        newPassword: 'brand-new-password-456',
      }),
    });
    expect(unauthPwChange.status).toBe(401);

    const wrongCurrentPw = await fetch(`${srv.baseUrl}/api/auth/password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: loginOne.cookie },
      body: JSON.stringify({
        currentPassword: 'incorrect-password',
        newPassword: 'brand-new-password-456',
      }),
    });
    expect(wrongCurrentPw.status).toBe(401);

    const shortNewPw = await fetch(`${srv.baseUrl}/api/auth/password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: loginOne.cookie },
      body: JSON.stringify({
        currentPassword: 'valid-password-123',
        newPassword: 'short',
      }),
    });
    expect(shortNewPw.status).toBe(400);

    const changePwRes = await fetch(`${srv.baseUrl}/api/auth/password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: loginOne.cookie },
      body: JSON.stringify({
        currentPassword: 'valid-password-123',
        newPassword: 'brand-new-password-456',
      }),
    });
    expect(changePwRes.status).toBe(200);
    const rotatedCookie = extractCookiePair(changePwRes);
    expect(rotatedCookie).toContain(`${SESSION_COOKIE_NAME}=`);
    expect(rotatedCookie).not.toBe(loginOne.cookie);

    const oldSessionOneMe = (await (
      await fetch(`${srv.baseUrl}/api/auth/me`, { headers: { Cookie: loginOne.cookie } })
    ).json()) as AuthStatusPayload;
    expect(oldSessionOneMe.user).toBeNull();

    const oldSessionTwoMe = (await (
      await fetch(`${srv.baseUrl}/api/auth/me`, { headers: { Cookie: loginTwo.cookie } })
    ).json()) as AuthStatusPayload;
    expect(oldSessionTwoMe.user).toBeNull();

    const rotatedSessionMe = (await (
      await fetch(`${srv.baseUrl}/api/auth/me`, { headers: { Cookie: rotatedCookie } })
    ).json()) as AuthStatusPayload;
    expect(rotatedSessionMe.user?.email).toBe('alice@example.com');

    const oldPasswordLogin = await loginUser(srv.baseUrl, {
      email: 'alice@example.com',
      password: 'valid-password-123',
    });
    expect(oldPasswordLogin.res.status).toBe(401);

    const newPasswordLogin = await loginUser(srv.baseUrl, {
      email: 'alice@example.com',
      password: 'brand-new-password-456',
    });
    expect(newPasswordLogin.res.status).toBe(200);
  });

  it('rejects expired sessions without reviving them and renews aging valid sessions', async () => {
    const user = srv.db.getUserByEmail('alice@example.com');
    expect(user).not.toBeNull();

    const expiredToken = generateSessionToken();
    const expiredHash = hashSessionToken(expiredToken);
    const pastIso = new Date(Date.now() - 60_000).toISOString();
    srv.db.createSession({
      tokenHash: expiredHash,
      userId: user!.id,
      createdAt: new Date(Date.now() - 3_600_000).toISOString(),
      expiresAt: pastIso,
      lastSeenAt: new Date(Date.now() - 3_600_000).toISOString(),
    });

    const expiredCookie = `${SESSION_COOKIE_NAME}=${expiredToken}`;
    const meExpired = (await (
      await fetch(`${srv.baseUrl}/api/auth/me`, { headers: { Cookie: expiredCookie } })
    ).json()) as AuthStatusPayload;
    expect(meExpired.user).toBeNull();

    const bootExpired = await fetch(`${srv.baseUrl}/api/bootstrap`, {
      headers: { Cookie: expiredCookie },
    });
    expect(bootExpired.status).toBe(401);

    const expiredRowAfter = srv.db.db
      .prepare('SELECT expires_at FROM sessions WHERE token_hash = ?')
      .get(expiredHash) as { expires_at: string } | undefined;
    expect(expiredRowAfter?.expires_at).toBe(pastIso);

    const agingToken = generateSessionToken();
    const agingHash = hashSessionToken(agingToken);
    const fiveDaysOutIso = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString();
    srv.db.createSession({
      tokenHash: agingHash,
      userId: user!.id,
      createdAt: new Date(Date.now() - 25 * 24 * 60 * 60 * 1000).toISOString(),
      expiresAt: fiveDaysOutIso,
      lastSeenAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
    });

    const agingRes = await fetch(`${srv.baseUrl}/api/auth/me`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${agingToken}` },
    });
    expect(agingRes.status).toBe(200);
    const agingBody = (await agingRes.json()) as AuthStatusPayload;
    expect(agingBody.user?.email).toBe('alice@example.com');
    const renewedSetCookie = getSetCookieHeader(agingRes);
    expect(renewedSetCookie).toContain(`${SESSION_COOKIE_NAME}=${agingToken}`);
    expect(renewedSetCookie).toContain(`Max-Age=${SESSION_TTL_SECONDS}`);

    const renewedRow = srv.db.getSessionByTokenHash(agingHash);
    expect(renewedRow).not.toBeNull();
    expect(Date.parse(renewedRow!.expiresAt)).toBeGreaterThan(Date.parse(fiveDaysOutIso) + 20 * 24 * 60 * 60 * 1000);
    expect(Date.parse(renewedRow!.expiresAt)).toBeLessThanOrEqual(Date.parse(computeSessionExpiryIso()) + 5_000);
  });
});

describe('invite code gate', () => {
  let srv: TestServerHandle;

  beforeAll(async () => {
    srv = await startTestServer({ authRequired: true, inviteCode: 'family-table-2026' });
  });

  afterAll(async () => {
    await srv.close();
  });

  it('reports inviteCodeRequired and rejects missing or wrong invite codes with 403', async () => {
    const me = (await (await fetch(`${srv.baseUrl}/api/auth/me`)).json()) as AuthStatusPayload;
    expect(me.inviteCodeRequired).toBe(true);

    const missing = await registerUser(srv.baseUrl, {
      email: 'friend@example.com',
      password: 'friend-password-123',
      displayName: 'Friend',
    });
    expect(missing.res.status).toBe(403);

    const wrong = await registerUser(srv.baseUrl, {
      email: 'friend@example.com',
      password: 'friend-password-123',
      displayName: 'Friend',
      inviteCode: 'wrong-code',
    });
    expect(wrong.res.status).toBe(403);

    const accepted = await registerUser(srv.baseUrl, {
      email: 'friend@example.com',
      password: 'friend-password-123',
      displayName: 'Friend',
      inviteCode: '  family-table-2026  ',
    });
    expect(accepted.res.status).toBe(201);
    expect(accepted.body.user?.email).toBe('friend@example.com');
  });
});

describe('multi-user API isolation and shared community recipe library', () => {
  let srv: TestServerHandle;
  let cookieA: string;
  let cookieB: string;
  let cookieAdmin: string;

  beforeAll(async () => {
    srv = await startTestServer({ authRequired: true, inviteCode: '' });
    const regA = await registerUser(srv.baseUrl, {
      email: 'user-a@example.com',
      password: 'password-alpha-123',
      displayName: 'User A',
    });
    const regB = await registerUser(srv.baseUrl, {
      email: 'user-b@example.com',
      password: 'password-bravo-123',
      displayName: 'User B',
    });
    cookieA = regA.cookie;
    cookieB = regB.cookie;

    const adminHash = await hashPassword('password-admin-123');
    srv.db.createUser({
      email: 'admin@example.com',
      displayName: 'Admin User',
      passwordHash: adminHash,
      role: 'admin',
    });
    const loginAdmin = await loginUser(srv.baseUrl, {
      email: 'admin@example.com',
      password: 'password-admin-123',
    });
    cookieAdmin = loginAdmin.cookie;
  });

  afterAll(async () => {
    await srv.close();
  });

  it('isolates settings, weekly meal plans, swaps, locks, shopping checks, and store-price overrides between users', async () => {
    const setA = await fetch(`${srv.baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({
        servings: 6,
        weeklyBudgetEur: 130,
        selectedStoreId: 'dunnes',
        blockedAllergens: ['dairy'],
      }),
    });
    expect(setA.status).toBe(200);

    const setB = await fetch(`${srv.baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookieB },
      body: JSON.stringify({
        servings: 2,
        weeklyBudgetEur: 55,
        selectedStoreId: 'aldi-ie',
        blockedAllergens: ['peanuts'],
      }),
    });
    expect(setB.status).toBe(200);

    const bootA = (await (
      await fetch(`${srv.baseUrl}/api/bootstrap`, { headers: { Cookie: cookieA } })
    ).json()) as { currentWeek: string; settings: HouseholdSettings; prices: StorePrice[] };
    const bootB = (await (
      await fetch(`${srv.baseUrl}/api/bootstrap`, { headers: { Cookie: cookieB } })
    ).json()) as { currentWeek: string; settings: HouseholdSettings; prices: StorePrice[] };
    const weekStart = addDaysUtcIso(bootB.currentWeek, 7);

    expect(bootA.settings.servings).toBe(6);
    expect(bootA.settings.weeklyBudgetEur).toBe(130);
    expect(bootA.settings.selectedStoreId).toBe('dunnes');
    expect(bootA.settings.blockedAllergens).toEqual(['dairy']);

    expect(bootB.settings.servings).toBe(2);
    expect(bootB.settings.weeklyBudgetEur).toBe(55);
    expect(bootB.settings.selectedStoreId).toBe('aldi-ie');
    expect(bootB.settings.blockedAllergens).toEqual(['peanuts']);

    const genARes = await fetch(`${srv.baseUrl}/api/plans/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({ weekStart }),
    });
    expect(genARes.status).toBe(200);
    const genA = (await genARes.json()) as { plan: MealPlan; shoppingList: ShoppingListSummary };
    expect(genA.plan.days).toHaveLength(7);

    const lockARes = await fetch(`${srv.baseUrl}/api/plans/${weekStart}/lock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({ dayIndex: 0 }),
    });
    expect(lockARes.status).toBe(200);

    const bCandidatesBeforePlan = await fetch(
      `${srv.baseUrl}/api/plans/${weekStart}/swap-candidates/0`,
      { headers: { Cookie: cookieB } }
    );
    expect(bCandidatesBeforePlan.status).toBe(404);

    const bSwapBeforePlan = await fetch(`${srv.baseUrl}/api/plans/${weekStart}/swap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieB },
      body: JSON.stringify({ dayIndex: 0 }),
    });
    expect(bSwapBeforePlan.status).toBe(404);

    const bLockBeforePlan = await fetch(`${srv.baseUrl}/api/plans/${weekStart}/lock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieB },
      body: JSON.stringify({ dayIndex: 0 }),
    });
    expect(bLockBeforePlan.status).toBe(404);

    const genBRes = await fetch(`${srv.baseUrl}/api/plans/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieB },
      body: JSON.stringify({ weekStart }),
    });
    expect(genBRes.status).toBe(200);

    const firstKeyA = genA.shoppingList.items[0]!.key;
    const checkARes = await fetch(`${srv.baseUrl}/api/shopping-list/${weekStart}/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({ itemKey: firstKeyA, checked: true }),
    });
    expect(checkARes.status).toBe(200);

    const shopA = (await (
      await fetch(`${srv.baseUrl}/api/shopping-list/${weekStart}`, { headers: { Cookie: cookieA } })
    ).json()) as ShoppingListSummary;
    const shopB = (await (
      await fetch(`${srv.baseUrl}/api/shopping-list/${weekStart}`, { headers: { Cookie: cookieB } })
    ).json()) as ShoppingListSummary;
    expect(shopA.checkedCount).toBe(1);
    expect(shopB.checkedCount).toBe(0);

    const originalChickenPrice = bootB.prices.find(
      (p) => p.storeId === 'tesco-ie' && p.ingredientId === 'chicken-breast'
    )?.priceEur;
    expect(originalChickenPrice).toBeDefined();

    const priceOverrideA = await fetch(`${srv.baseUrl}/api/stores/tesco-ie/prices/chicken-breast`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({ priceEur: 9.87, packSize: 500, packUnit: 'g' }),
    });
    expect(priceOverrideA.status).toBe(200);

    const bootAAfterPrice = (await (
      await fetch(`${srv.baseUrl}/api/bootstrap`, { headers: { Cookie: cookieA } })
    ).json()) as { prices: StorePrice[] };
    const bootBAfterPrice = (await (
      await fetch(`${srv.baseUrl}/api/bootstrap`, { headers: { Cookie: cookieB } })
    ).json()) as { prices: StorePrice[] };

    expect(
      bootAAfterPrice.prices.find((p) => p.storeId === 'tesco-ie' && p.ingredientId === 'chicken-breast')?.priceEur
    ).toBe(9.87);
    expect(
      bootBAfterPrice.prices.find((p) => p.storeId === 'tesco-ie' && p.ingredientId === 'chicken-breast')?.priceEur
    ).toBe(originalChickenPrice);

    const createIngA = await fetch(`${srv.baseUrl}/api/ingredients`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({
        name: 'Smoked Paprika Paste',
        aisle: 'Spices & Oils',
        baseUnit: 'g',
        allergens: [],
        initialPrice: {
          storeId: 'tesco-ie',
          priceEur: 3.45,
          packSize: 150,
          packUnit: 'g',
        },
      }),
    });
    expect(createIngA.status).toBe(201);
    const createdIngPayload = (await createIngA.json()) as { ingredient: { id: string } };
    const customIngId = createdIngPayload.ingredient.id;

    const bootAAfterIng = (await (
      await fetch(`${srv.baseUrl}/api/bootstrap`, { headers: { Cookie: cookieA } })
    ).json()) as { prices: StorePrice[] };
    const bootBAfterIng = (await (
      await fetch(`${srv.baseUrl}/api/bootstrap`, { headers: { Cookie: cookieB } })
    ).json()) as { prices: StorePrice[] };

    expect(bootAAfterIng.prices.find((p) => p.ingredientId === customIngId)?.priceEur).toBe(3.45);
    expect(bootBAfterIng.prices.find((p) => p.ingredientId === customIngId)).toBeUndefined();
  });

  it('shares community recipes for reading, favouriting, and planning while restricting edit/delete to creator or admin', async () => {
    const createRes = await fetch(`${srv.baseUrl}/api/recipes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({
        title: 'User A Garlic Chicken Traybake',
        description: 'Community shared test recipe',
        servings: 4,
        prepMin: 10,
        cookMin: 25,
        isFavorite: true,
        appliances: ['oven'],
        ingredients: [
          {
            id: 'ri-1',
            ingredientId: 'chicken-breast',
            name: 'Chicken Breast',
            quantity: 500,
            unit: 'g',
            orderIndex: 0,
          },
        ],
        steps: [
          {
            id: 'st-1',
            stageIndex: 0,
            stageLabel: 'Roast',
            instruction: 'Roast until golden.',
            ingredientIds: ['ri-1'],
          },
        ],
      }),
    });
    expect(createRes.status).toBe(201);
    const createdRecipe = (await createRes.json()) as Recipe;

    const recipesB = (await (
      await fetch(`${srv.baseUrl}/api/recipes`, { headers: { Cookie: cookieB } })
    ).json()) as { recipes: Recipe[] };
    const visibleToB = recipesB.recipes.find((r) => r.id === createdRecipe.id);
    expect(visibleToB).toBeDefined();
    expect(visibleToB?.isFavorite).toBe(false);

    const favBOn = (await (
      await fetch(`${srv.baseUrl}/api/recipes/${createdRecipe.id}/favorite`, {
        method: 'POST',
        headers: { Cookie: cookieB },
      })
    ).json()) as Recipe;
    expect(favBOn.isFavorite).toBe(true);

    const favBOff = (await (
      await fetch(`${srv.baseUrl}/api/recipes/${createdRecipe.id}/favorite`, {
        method: 'POST',
        headers: { Cookie: cookieB },
      })
    ).json()) as Recipe;
    expect(favBOff.isFavorite).toBe(false);

    const recipesAAfterBFav = (await (
      await fetch(`${srv.baseUrl}/api/recipes`, { headers: { Cookie: cookieA } })
    ).json()) as { recipes: Recipe[] };
    expect(recipesAAfterBFav.recipes.find((r) => r.id === createdRecipe.id)?.isFavorite).toBe(true);

    const weekB = addDaysUtcIso(getMondayIso(), 14);
    const planDays = Array.from({ length: 7 }, (_, dayIndex) => ({
      dayIndex,
      recipeId: createdRecipe.id,
      servings: 2,
      locked: false,
    }));
    const planWithCommunityRecipe = await fetch(`${srv.baseUrl}/api/plans/${weekB}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookieB },
      body: JSON.stringify({ days: planDays }),
    });
    expect(planWithCommunityRecipe.status).toBe(200);

    const bEditA = await fetch(`${srv.baseUrl}/api/recipes/${createdRecipe.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookieB },
      body: JSON.stringify({ title: 'Hijacked Title' }),
    });
    expect(bEditA.status).toBe(403);

    const bDeleteA = await fetch(`${srv.baseUrl}/api/recipes/${createdRecipe.id}`, {
      method: 'DELETE',
      headers: { Cookie: cookieB },
    });
    expect(bDeleteA.status).toBe(403);

    const seededRecipe = recipesB.recipes.find((r) => r.id !== createdRecipe.id)!;
    const bEditSeeded = await fetch(`${srv.baseUrl}/api/recipes/${seededRecipe.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookieB },
      body: JSON.stringify({ title: 'Hijacked Seeded' }),
    });
    expect(bEditSeeded.status).toBe(403);

    const bDeleteSeeded = await fetch(`${srv.baseUrl}/api/recipes/${seededRecipe.id}`, {
      method: 'DELETE',
      headers: { Cookie: cookieB },
    });
    expect(bDeleteSeeded.status).toBe(403);

    const bDeleteMissing = await fetch(`${srv.baseUrl}/api/recipes/non-existent-recipe-id`, {
      method: 'DELETE',
      headers: { Cookie: cookieB },
    });
    expect(bDeleteMissing.status).toBe(404);

    const aEditOwn = await fetch(`${srv.baseUrl}/api/recipes/${createdRecipe.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({ title: 'User A Updated Traybake' }),
    });
    expect(aEditOwn.status).toBe(200);
    expect(((await aEditOwn.json()) as Recipe).title).toBe('User A Updated Traybake');

    const adminEditA = await fetch(`${srv.baseUrl}/api/recipes/${createdRecipe.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
      body: JSON.stringify({ title: 'Admin Polished Traybake' }),
    });
    expect(adminEditA.status).toBe(200);

    const aDeleteOwn = await fetch(`${srv.baseUrl}/api/recipes/${createdRecipe.id}`, {
      method: 'DELETE',
      headers: { Cookie: cookieA },
    });
    expect(aDeleteOwn.status).toBe(200);
  });
});

describe('CSRF Origin checks, Secure cookie flags, and local hybrid mode', () => {
  it('blocks mismatched Origin headers on cookie-authenticated mutations and permits matching Origin', async () => {
    const srv = await startTestServer({ authRequired: true, inviteCode: '' });
    try {
      const reg = await registerUser(srv.baseUrl, {
        email: 'csrf@example.com',
        password: 'csrf-password-123',
        displayName: 'CSRF Tester',
      });
      expect(reg.res.status).toBe(201);

      const crossSiteSettings = await fetch(`${srv.baseUrl}/api/settings`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Cookie: reg.cookie,
          Origin: 'https://evil.example',
        },
        body: JSON.stringify({ servings: 8 }),
      });
      expect(crossSiteSettings.status).toBe(403);

      const nullOriginSettings = await fetch(`${srv.baseUrl}/api/settings`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Cookie: reg.cookie,
          Origin: 'null',
        },
        body: JSON.stringify({ servings: 8 }),
      });
      expect(nullOriginSettings.status).toBe(403);

      const crossSiteLogout = await fetch(`${srv.baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: {
          Cookie: reg.cookie,
          Origin: 'https://evil.example',
        },
      });
      expect(crossSiteLogout.status).toBe(403);

      const crossSiteGet = await fetch(`${srv.baseUrl}/api/bootstrap`, {
        headers: {
          Cookie: reg.cookie,
          Origin: 'https://evil.example',
        },
      });
      expect(crossSiteGet.status).toBe(200);

      const sameOriginSettings = await fetch(`${srv.baseUrl}/api/settings`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Cookie: reg.cookie,
          Origin: srv.baseUrl,
        },
        body: JSON.stringify({ servings: 5 }),
      });
      expect(sameOriginSettings.status).toBe(200);

      const spoofedForwardedHost = await fetch(`${srv.baseUrl}/api/settings`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Cookie: reg.cookie,
          Origin: 'https://evil.example',
          'X-Forwarded-Host': 'evil.example',
        },
        body: JSON.stringify({ servings: 8 }),
      });
      expect(spoofedForwardedHost.status).toBe(403);
      expect(spoofedForwardedHost.headers.get('set-cookie')).toBeNull();
    } finally {
      await srv.close();
    }

    const proxiedSrv = await startTestServer({
      authRequired: true,
      inviteCode: '',
      trustProxy: true,
    });
    try {
      const regProxied = await registerUser(proxiedSrv.baseUrl, {
        email: 'proxied-csrf@example.com',
        password: 'csrf-password-123',
        displayName: 'Proxied User',
      });
      expect(regProxied.res.status).toBe(201);

      const forwardedHostSettings = await fetch(`${proxiedSrv.baseUrl}/api/settings`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Cookie: regProxied.cookie,
          Origin: 'https://mise.example.com',
          'X-Forwarded-Host': 'mise.example.com:443',
        },
        body: JSON.stringify({ servings: 3 }),
      });
      expect(forwardedHostSettings.status).toBe(200);

      const mismatchedForwardedHost = await fetch(`${proxiedSrv.baseUrl}/api/settings`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Cookie: regProxied.cookie,
          Origin: 'https://evil.example',
          'X-Forwarded-Host': 'mise.example.com',
        },
        body: JSON.stringify({ servings: 9 }),
      });
      expect(mismatchedForwardedHost.status).toBe(403);
    } finally {
      await proxiedSrv.close();
    }
  });

  it('sets Secure cookie attribute only behind trusted proxy HTTPS or when secureCookies is true', async () => {
    const srvDefault = await startTestServer({ authRequired: true, inviteCode: '' });
    const srvProxied = await startTestServer({
      authRequired: true,
      inviteCode: '',
      trustProxy: true,
    });
    const srvSecure = await startTestServer({
      authRequired: true,
      inviteCode: '',
      secureCookies: true,
    });
    try {
      const untrustedHeader = await registerUser(
        srvDefault.baseUrl,
        {
          email: 'untrusted-proto@example.com',
          password: 'proxy-password-123',
          displayName: 'Untrusted Proto User',
        },
        { 'X-Forwarded-Proto': 'https' }
      );
      expect(untrustedHeader.res.status).toBe(201);
      expect(untrustedHeader.setCookie).not.toContain('; Secure');

      const viaProxy = await registerUser(
        srvProxied.baseUrl,
        {
          email: 'proxy@example.com',
          password: 'proxy-password-123',
          displayName: 'Proxy User',
        },
        { 'X-Forwarded-Proto': 'https' }
      );
      expect(viaProxy.res.status).toBe(201);
      expect(viaProxy.setCookie).toContain('; Secure');

      const viaOption = await registerUser(srvSecure.baseUrl, {
        email: 'secure@example.com',
        password: 'secure-password-123',
        displayName: 'Secure User',
      });
      expect(viaOption.res.status).toBe(201);
      expect(viaOption.setCookie).toContain('; Secure');

      const logoutSecure = await fetch(`${srvSecure.baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: { Cookie: viaOption.cookie },
      });
      expect(logoutSecure.status).toBe(200);
      expect(getSetCookieHeader(logoutSecure)).toContain('; Secure');
      expect(getSetCookieHeader(logoutSecure)).toContain('Max-Age=0');
    } finally {
      await srvDefault.close();
      await srvProxied.close();
      await srvSecure.close();
    }
  });

  it('scopes signed-in users independently even when authRequired is false', async () => {
    const srv = await startTestServer({ authRequired: false, inviteCode: '' });
    try {
      const defaultSet = await fetch(`${srv.baseUrl}/api/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ servings: 7, weeklyBudgetEur: 140 }),
      });
      expect(defaultSet.status).toBe(200);

      const reg = await registerUser(srv.baseUrl, {
        email: 'local-member@example.com',
        password: 'member-password-123',
        displayName: 'Local Member',
      });
      expect(reg.res.status).toBe(201);

      const memberSet = await fetch(`${srv.baseUrl}/api/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: reg.cookie },
        body: JSON.stringify({ servings: 2, weeklyBudgetEur: 60 }),
      });
      expect(memberSet.status).toBe(200);

      const defaultBoot = (await (await fetch(`${srv.baseUrl}/api/bootstrap`)).json()) as {
        settings: HouseholdSettings;
      };
      const memberBoot = (await (
        await fetch(`${srv.baseUrl}/api/bootstrap`, { headers: { Cookie: reg.cookie } })
      ).json()) as { settings: HouseholdSettings };

      expect(defaultBoot.settings.servings).toBe(7);
      expect(defaultBoot.settings.weeklyBudgetEur).toBe(140);
      expect(memberBoot.settings.servings).toBe(2);
      expect(memberBoot.settings.weeklyBudgetEur).toBe(60);
    } finally {
      await srv.close();
    }
  });
});
