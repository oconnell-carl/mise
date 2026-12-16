import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  api,
  isForbiddenError,
  isUnauthorizedError,
} from '../src/client/api.js';
import {
  AuthScreen,
  formatAuthErrorMessage,
  validateAuthForm,
} from '../src/client/components/AuthScreen.js';
import {
  ProfileTab,
  validatePasswordChangeDraft,
} from '../src/client/components/ProfileTab.js';
import {
  ALL_APPLIANCES,
  type HouseholdSettings,
  type PublicUser,
} from '../src/shared/types.js';

const BASE_SETTINGS: HouseholdSettings = {
  servings: 4,
  weeklyBudgetEur: 80,
  selectedStoreId: 'tesco-ie',
  dietaryPreferences: [],
  blockedAllergens: [],
  availableAppliances: [...ALL_APPLIANCES],
  onboardingCompleted: true,
};

const SAMPLE_USER: PublicUser = {
  id: 'user-aoife',
  email: 'aoife@example.ie',
  displayName: 'Aoife Murphy',
  role: 'member',
  createdAt: '2026-12-16T00:00:00.000Z',
  updatedAt: '2026-12-16T00:00:00.000Z',
};

function makeJsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('ApiError and client auth API methods', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('distinguishes 401 and 403 ApiError instances cleanly', () => {
    const err401 = new ApiError(401, 'Authentication required.');
    const err403 = new ApiError(403, 'Only the recipe creator can edit/delete this recipe.');
    const err500 = new ApiError(500, 'Server error');

    expect(err401).toBeInstanceOf(Error);
    expect(err401.name).toBe('ApiError');
    expect(err401.status).toBe(401);
    expect(isUnauthorizedError(err401)).toBe(true);
    expect(isForbiddenError(err401)).toBe(false);

    expect(isForbiddenError(err403)).toBe(true);
    expect(isUnauthorizedError(err403)).toBe(false);

    expect(isUnauthorizedError(err500)).toBe(false);
    expect(isUnauthorizedError(new Error('401'))).toBe(false);
  });

  it('sends credentials: same-origin and hits all /api/auth/* endpoints', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      calls.push({ url, init });
      if (url === '/api/auth/me') {
        return makeJsonResponse(200, {
          user: SAMPLE_USER,
          authRequired: true,
          inviteCodeRequired: true,
        });
      }
      if (url === '/api/auth/register' || url === '/api/auth/login') {
        return makeJsonResponse(200, { user: SAMPLE_USER });
      }
      return makeJsonResponse(200, { ok: true });
    });

    const status = await api.getAuthStatus();
    expect(status).toEqual({
      user: SAMPLE_USER,
      authRequired: true,
      inviteCodeRequired: true,
    });

    const reg = await api.register({
      email: 'aoife@example.ie',
      password: 'correct-horse-battery',
      displayName: 'Aoife Murphy',
      inviteCode: 'FAMILY-2026',
    });
    expect(reg.user.email).toBe('aoife@example.ie');

    const loggedIn = await api.login({
      email: 'aoife@example.ie',
      password: 'correct-horse-battery',
    });
    expect(loggedIn.user.id).toBe('user-aoife');

    const changed = await api.changePassword({
      currentPassword: 'correct-horse-battery',
      newPassword: 'new-kitchen-password-99',
    });
    expect(changed).toEqual({ ok: true });

    const loggedOut = await api.logout();
    expect(loggedOut).toEqual({ ok: true });

    expect(fetchSpy).toHaveBeenCalledTimes(5);
    for (const call of calls) {
      expect(call.init?.credentials).toBe('same-origin');
      expect(call.init?.cache).toBe('no-store');
    }
    expect(calls[0]!.url).toBe('/api/auth/me');
    expect(calls[1]!.url).toBe('/api/auth/register');
    expect(calls[1]!.init?.method).toBe('POST');
    expect(calls[2]!.url).toBe('/api/auth/login');
    expect(calls[2]!.init?.method).toBe('POST');
    expect(calls[3]!.url).toBe('/api/auth/password');
    expect(calls[3]!.init?.method).toBe('POST');
    expect(calls[4]!.url).toBe('/api/auth/logout');
    expect(calls[4]!.init?.method).toBe('POST');
  });

  it('throws ApiError with status 401 and 403 preserving server error messages', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      makeJsonResponse(401, { error: 'Authentication required.' })
    );
    await expect(api.bootstrap()).rejects.toSatisfy(
      (err: unknown) =>
        isUnauthorizedError(err) && err.message === 'Authentication required.'
    );

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      makeJsonResponse(403, { error: 'Only the recipe creator can edit/delete this recipe.' })
    );
    await expect(api.deleteRecipe('shared-recipe')).rejects.toSatisfy(
      (err: unknown) =>
        isForbiddenError(err) &&
        err.message === 'Only the recipe creator can edit/delete this recipe.'
    );
  });

  it('uses friendly fallback messages when server returns empty error body', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('', { status: 401 }));
    await expect(api.bootstrap()).rejects.toSatisfy(
      (err: unknown) =>
        isUnauthorizedError(err) &&
        err.message === 'Please sign in to continue.' &&
        !/HTTP|status|500|401/i.test(err.message)
    );
  });
});

describe('AuthScreen form validation and error formatting', () => {
  it('validates login inputs and normalizes email', () => {
    const valid = validateAuthForm(
      'login',
      {
        email: '  Aoife@Example.IE ',
        password: 'secret-password',
        displayName: '',
        inviteCode: '',
      },
      true
    );
    expect(valid).toEqual({
      ok: true,
      mode: 'login',
      payload: { email: 'aoife@example.ie', password: 'secret-password' },
    });

    const invalid = validateAuthForm(
      'login',
      { email: 'not-an-email', password: '', displayName: '', inviteCode: '' },
      false
    );
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      expect(invalid.fieldErrors.email).toBeDefined();
      expect(invalid.fieldErrors.password).toBeDefined();
      expect(invalid.fieldErrors.displayName).toBeUndefined();
      expect(invalid.fieldErrors.inviteCode).toBeUndefined();
    }
  });

  it('validates register inputs with and without invite code requirement', () => {
    const withoutInvite = validateAuthForm(
      'register',
      {
        email: 'sean@example.ie',
        password: 'kitchen-password',
        displayName: '  Sean  ',
        inviteCode: '',
      },
      false
    );
    expect(withoutInvite).toEqual({
      ok: true,
      mode: 'register',
      payload: {
        email: 'sean@example.ie',
        password: 'kitchen-password',
        displayName: 'Sean',
      },
    });

    const missingInvite = validateAuthForm(
      'register',
      {
        email: 'sean@example.ie',
        password: 'kitchen-password',
        displayName: 'Sean',
        inviteCode: '   ',
      },
      true
    );
    expect(missingInvite.ok).toBe(false);
    if (!missingInvite.ok) {
      expect(missingInvite.fieldErrors.inviteCode).toBeDefined();
    }

    const withInvite = validateAuthForm(
      'register',
      {
        email: 'sean@example.ie',
        password: 'kitchen-password',
        displayName: 'Sean',
        inviteCode: ' DUBLIN-2026 ',
      },
      true
    );
    expect(withInvite).toEqual({
      ok: true,
      mode: 'register',
      payload: {
        email: 'sean@example.ie',
        password: 'kitchen-password',
        displayName: 'Sean',
        inviteCode: 'DUBLIN-2026',
      },
    });

    const shortPass = validateAuthForm(
      'register',
      {
        email: 'sean@example.ie',
        password: 'short',
        displayName: 'Sean',
        inviteCode: '',
      },
      false
    );
    expect(shortPass.ok).toBe(false);
    if (!shortPass.ok) {
      expect(shortPass.fieldErrors.password).toContain('8');
    }
  });

  it('formats server and network errors without leaking technical jargon', () => {
    expect(
      formatAuthErrorMessage(new ApiError(401, 'Invalid email or password.'), 'login')
    ).toBe('Invalid email or password.');
    expect(
      formatAuthErrorMessage(new ApiError(403, 'Invalid or missing invite code.'), 'register')
    ).toBe('Invalid or missing invite code.');

    const serverMsg = formatAuthErrorMessage(
      new ApiError(502, 'mise server is unreachable (502).'),
      'login'
    );
    expect(serverMsg).not.toContain('502');
    expect(serverMsg).toContain('try again');

    const networkMsg = formatAuthErrorMessage(new TypeError('Failed to fetch'), 'login');
    expect(networkMsg).not.toContain('TypeError');
    expect(networkMsg).not.toContain('fetch');
  });
});

describe('ProfileTab password change validation', () => {
  it('validates current password, minimum length, confirmation match, and change', () => {
    expect(
      validatePasswordChangeDraft({
        currentPassword: '',
        newPassword: 'new-password-123',
        confirmPassword: 'new-password-123',
      })
    ).toEqual({ ok: false, error: 'Enter your current password.' });

    expect(
      validatePasswordChangeDraft({
        currentPassword: 'old-password-123',
        newPassword: 'short',
        confirmPassword: 'short',
      })
    ).toEqual({ ok: false, error: 'New password must be 8–128 characters.' });

    expect(
      validatePasswordChangeDraft({
        currentPassword: 'old-password-123',
        newPassword: 'new-password-123',
        confirmPassword: 'different-password',
      })
    ).toEqual({ ok: false, error: 'New passwords do not match.' });

    expect(
      validatePasswordChangeDraft({
        currentPassword: 'same-password-123',
        newPassword: 'same-password-123',
        confirmPassword: 'same-password-123',
      })
    ).toEqual({
      ok: false,
      error: 'Choose a new password different from your current password.',
    });

    expect(
      validatePasswordChangeDraft({
        currentPassword: 'old-password-123',
        newPassword: 'new-password-456',
        confirmPassword: 'new-password-456',
      })
    ).toEqual({
      ok: true,
      payload: {
        currentPassword: 'old-password-123',
        newPassword: 'new-password-456',
      },
    });
  });
});

describe('AuthScreen and ProfileTab rendered markup & storage guardrails', () => {
  it('renders Sign In and Create Account views with conditional Invite Code and optional dismiss', () => {
    const loginHtml = renderToStaticMarkup(
      createElement(AuthScreen, {
        inviteCodeRequired: true,
        initialMode: 'login',
        notice: 'Your session expired — please sign in again.',
        onAuthenticated: () => {},
      })
    );
    expect(loginHtml).toContain('Sign In');
    expect(loginHtml).toContain('Create Account');
    expect(loginHtml).toContain('type="email"');
    expect(loginHtml).toContain('autoComplete="email"');
    expect(loginHtml).toContain('autoComplete="current-password"');
    expect(loginHtml).toContain('role="alert"');
    expect(loginHtml).toContain('Your session expired');
    expect(loginHtml).not.toContain('auth-display-name');
    expect(loginHtml).not.toContain('auth-invite-code');
    expect(loginHtml).not.toContain('Back to kitchen');

    const registerWithInvite = renderToStaticMarkup(
      createElement(AuthScreen, {
        inviteCodeRequired: true,
        initialMode: 'register',
        onAuthenticated: () => {},
        onDismiss: () => {},
      })
    );
    expect(registerWithInvite).toContain('auth-display-name');
    expect(registerWithInvite).toContain('autoComplete="name"');
    expect(registerWithInvite).toContain('autoComplete="new-password"');
    expect(registerWithInvite).toContain('auth-invite-code');
    expect(registerWithInvite).toContain('Back to kitchen');

    const registerWithoutInvite = renderToStaticMarkup(
      createElement(AuthScreen, {
        inviteCodeRequired: false,
        initialMode: 'register',
        onAuthenticated: () => {},
      })
    );
    expect(registerWithoutInvite).toContain('auth-display-name');
    expect(registerWithoutInvite).not.toContain('auth-invite-code');
  });

  it('renders signed-in Account card and local household mode Account card in ProfileTab', () => {
    const signedInHtml = renderToStaticMarkup(
      createElement(ProfileTab, {
        settings: BASE_SETTINGS,
        stores: [],
        selectedStore: null,
        ingredients: [],
        prices: [],
        refreshingStore: false,
        authUser: SAMPLE_USER,
        authRequired: true,
        onUpdateSettings: async () => {},
        onRefreshStore: async () => {},
        onOpenProductPicker: () => {},
        onSavePrice: async () => {},
        onRestartOnboarding: () => {},
        onSignOut: async () => {},
        onChangePassword: async () => {},
      })
    );
    expect(signedInHtml).toContain('Account');
    expect(signedInHtml).toContain('Aoife Murphy');
    expect(signedInHtml).toContain('aoife@example.ie');
    expect(signedInHtml).toContain('Sign Out');
    expect(signedInHtml).toContain('Change password');

    const localModeHtml = renderToStaticMarkup(
      createElement(ProfileTab, {
        settings: BASE_SETTINGS,
        stores: [],
        selectedStore: null,
        ingredients: [],
        prices: [],
        refreshingStore: false,
        authUser: null,
        authRequired: false,
        onUpdateSettings: async () => {},
        onRefreshStore: async () => {},
        onOpenProductPicker: () => {},
        onSavePrice: async () => {},
        onRestartOnboarding: () => {},
        onOpenAuth: () => {},
      })
    );
    expect(localModeHtml).toContain('Local household mode');
    expect(localModeHtml).toContain('Sign In / Create Account');
  });

  it('never stores credentials or session tokens in localStorage or sessionStorage', () => {
    const repoRoot = path.resolve(import.meta.dirname, '..');
    const authFiles = [
      'src/client/api.ts',
      'src/client/App.tsx',
      'src/client/components/AuthScreen.tsx',
      'src/client/components/ProfileTab.tsx',
    ];
    for (const rel of authFiles) {
      const content = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
      expect(content).not.toMatch(/\blocalStorage\b/);
      expect(content).not.toMatch(/\bsessionStorage\b/);
    }
  });
});
