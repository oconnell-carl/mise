import crypto from 'node:crypto';
import type express from 'express';
import type { StoredSession } from './db.js';

export const SESSION_COOKIE_NAME = 'mise_session';
export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
export const SESSION_TTL_MS = SESSION_TTL_SECONDS * 1000;
export const SESSION_RENEW_THRESHOLD_MS = 60 * 60 * 1000;

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;
export const DISPLAY_NAME_MIN_LENGTH = 1;
export const DISPLAY_NAME_MAX_LENGTH = 80;
export const EMAIL_MAX_LENGTH = 254;

const SCRYPT_SALT_BYTES = 16;
const SCRYPT_KEY_BYTES = 64;
const SCRYPT_OPTIONS: crypto.ScryptOptions = {
  N: 16384,
  r: 8,
  p: 1,
};

const HEX_PATTERN = /^[0-9a-f]+$/i;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const SESSION_TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,256}$/;
const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const DUMMY_SALT = Buffer.alloc(SCRYPT_SALT_BYTES, 0x5a);
const DUMMY_HASH = Buffer.alloc(SCRYPT_KEY_BYTES, 0xa5);

function deriveScryptKey(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, SCRYPT_KEY_BYTES, SCRYPT_OPTIONS, (err, derivedKey) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(derivedKey);
    });
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(SCRYPT_SALT_BYTES);
  const derived = await deriveScryptKey(password, salt);
  return `scrypt$${salt.toString('hex')}$${derived.toString('hex')}`;
}

export async function verifyDummyPassword(password: string): Promise<void> {
  const bounded = password.slice(0, PASSWORD_MAX_LENGTH);
  const derived = await deriveScryptKey(bounded, DUMMY_SALT);
  crypto.timingSafeEqual(derived, DUMMY_HASH);
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  if (password.length === 0 || password.length > PASSWORD_MAX_LENGTH) {
    await verifyDummyPassword(password);
    return false;
  }
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    await verifyDummyPassword(password);
    return false;
  }
  const saltHex = parts[1] ?? '';
  const hashHex = parts[2] ?? '';
  if (
    saltHex.length !== SCRYPT_SALT_BYTES * 2 ||
    hashHex.length !== SCRYPT_KEY_BYTES * 2 ||
    !HEX_PATTERN.test(saltHex) ||
    !HEX_PATTERN.test(hashHex)
  ) {
    await verifyDummyPassword(password);
    return false;
  }
  const salt = Buffer.from(saltHex, 'hex');
  const expected = Buffer.from(hashHex, 'hex');
  const derived = await deriveScryptKey(password, salt);
  if (derived.length !== expected.length) {
    return false;
  }
  return crypto.timingSafeEqual(derived, expected);
}

export function validateEmail(
  raw: unknown
): { ok: true; email: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'A valid email address is required.' };
  }
  const email = raw.trim().toLowerCase();
  if (email.length === 0 || email.length > EMAIL_MAX_LENGTH || !EMAIL_PATTERN.test(email)) {
    return { ok: false, error: 'Please enter a valid email address.' };
  }
  return { ok: true, email };
}

export function validatePassword(
  raw: unknown
): { ok: true; password: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') {
    return {
      ok: false,
      error: `Password must be ${PASSWORD_MIN_LENGTH}–${PASSWORD_MAX_LENGTH} characters.`,
    };
  }
  if (raw.length < PASSWORD_MIN_LENGTH || raw.length > PASSWORD_MAX_LENGTH) {
    return {
      ok: false,
      error: `Password must be ${PASSWORD_MIN_LENGTH}–${PASSWORD_MAX_LENGTH} characters.`,
    };
  }
  return { ok: true, password: raw };
}

export function validateDisplayName(
  raw: unknown
): { ok: true; displayName: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') {
    return {
      ok: false,
      error: `Display name must be ${DISPLAY_NAME_MIN_LENGTH}–${DISPLAY_NAME_MAX_LENGTH} characters.`,
    };
  }
  const displayName = raw.trim();
  if (
    displayName.length < DISPLAY_NAME_MIN_LENGTH ||
    displayName.length > DISPLAY_NAME_MAX_LENGTH
  ) {
    return {
      ok: false,
      error: `Display name must be ${DISPLAY_NAME_MIN_LENGTH}–${DISPLAY_NAME_MAX_LENGTH} characters.`,
    };
  }
  return { ok: true, displayName };
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

export function computeSessionExpiryIso(nowMs: number = Date.now()): string {
  return new Date(nowMs + SESSION_TTL_MS).toISOString();
}

export function shouldRenewSession(session: StoredSession, nowMs: number = Date.now()): boolean {
  const expiresMs = Date.parse(session.expiresAt);
  if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
    return false;
  }
  return expiresMs < nowMs + SESSION_TTL_MS - SESSION_RENEW_THRESHOLD_MS;
}

export function parseCookieHeader(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex <= 0) continue;
    const name = part.slice(0, eqIndex).trim();
    if (!name || Object.hasOwn(cookies, name)) continue;
    const rawValue = part.slice(eqIndex + 1).trim();
    try {
      cookies[name] = decodeURIComponent(rawValue);
    } catch {
      cookies[name] = rawValue;
    }
  }
  return cookies;
}

export function extractSessionToken(req: express.Request): string | null {
  const cookies = parseCookieHeader(req.headers.cookie);
  const rawToken = cookies[SESSION_COOKIE_NAME];
  if (!rawToken || !SESSION_TOKEN_PATTERN.test(rawToken)) {
    return null;
  }
  return rawToken;
}

function getFirstHeaderValue(header: string | string[] | undefined): string {
  const raw = Array.isArray(header) ? header[0] : header;
  if (!raw) return '';
  return (raw.split(',')[0] ?? '').trim();
}

export function isSecureCookieRequest(
  req: express.Request,
  isSecureCookie?: boolean,
  trustProxy = false
): boolean {
  if (isSecureCookie) return true;
  if (req.secure) return true;
  if (!trustProxy) return false;
  const forwardedProto = getFirstHeaderValue(req.headers['x-forwarded-proto']).toLowerCase();
  return forwardedProto === 'https';
}

export function serializeSessionCookie(
  token: string,
  options: { secure: boolean; maxAgeSeconds?: number }
): string {
  const maxAge = options.maxAgeSeconds ?? SESSION_TTL_SECONDS;
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
  ];
  if (options.secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function serializeClearSessionCookie(options: { secure: boolean }): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
  ];
  if (options.secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function resolveAuthRequired(
  explicitOption?: boolean,
  env: NodeJS.ProcessEnv = process.env
): boolean {
  if (explicitOption !== undefined) {
    return explicitOption;
  }
  const raw = env.MISE_AUTH_REQUIRED?.trim().toLowerCase();
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  return Boolean(env.RAILWAY_ENVIRONMENT?.trim());
}

export function resolveInviteCode(
  explicitOption?: string,
  env: NodeJS.ProcessEnv = process.env
): string | null {
  const raw = explicitOption !== undefined ? explicitOption : env.MISE_INVITE_CODE;
  const trimmed = raw?.trim() ?? '';
  return trimmed.length > 0 ? trimmed : null;
}

export function verifyInviteCode(provided: unknown, expectedCode: string | null): boolean {
  if (expectedCode === null) return true;
  if (typeof provided !== 'string') return false;
  const candidate = provided.trim();
  if (candidate.length === 0) return false;
  const candidateDigest = crypto.createHash('sha256').update(candidate, 'utf8').digest();
  const expectedDigest = crypto.createHash('sha256').update(expectedCode, 'utf8').digest();
  return crypto.timingSafeEqual(candidateDigest, expectedDigest);
}

export function isStateChangingMethod(method: string): boolean {
  return STATE_CHANGING_METHODS.has(method.toUpperCase());
}

function normalizeHostForProtocol(rawHost: string, protocol: string): string {
  const lower = rawHost.trim().toLowerCase();
  if (protocol === 'https:' && lower.endsWith(':443')) {
    return lower.slice(0, -4);
  }
  if (protocol === 'http:' && lower.endsWith(':80')) {
    return lower.slice(0, -3);
  }
  return lower;
}

export function isOriginAllowedForRequest(
  req: express.Request,
  trustProxy = false
): boolean {
  const originHeader = req.headers.origin;
  if (originHeader === undefined) {
    return true;
  }
  if (typeof originHeader !== 'string' || originHeader.trim().length === 0) {
    return false;
  }
  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(originHeader);
  } catch {
    return false;
  }
  if (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:') {
    return false;
  }
  const expectedHostRaw = trustProxy
    ? getFirstHeaderValue(req.headers['x-forwarded-host']) || getFirstHeaderValue(req.headers.host)
    : getFirstHeaderValue(req.headers.host);
  if (!expectedHostRaw) {
    return false;
  }
  const expectedHost = normalizeHostForProtocol(expectedHostRaw, parsedOrigin.protocol);
  return parsedOrigin.host.toLowerCase() === expectedHost;
}
