import { describe, expect, it } from 'vitest';
import {
  LOCAL_RECIPE_IMAGE_RE,
  detectIpFamily,
  isBlockedExternalHost,
  isBlockedHostname,
  isBlockedIp,
  isLocalRecipeImagePath,
  normalizeHostname,
  sanitizePublicHttpUrl,
} from '../src/shared/urlSafety.js';
import { safeExternalUrl } from '../src/client/recipeDisplay.js';
import {
  assertSafePublicUrl,
  isBlockedIp as serverIsBlockedIp,
  isSafeRecipeImageUrl,
  resolveSafeRecipeImageUrl,
} from '../src/server/urlImporter.js';

describe('shared urlSafety predicates and client/server parity', () => {
  it('re-exports the exact same isBlockedIp predicate on the server', () => {
    expect(serverIsBlockedIp).toBe(isBlockedIp);
  });

  it('matches only canonical local recipe image asset paths', () => {
    expect(LOCAL_RECIPE_IMAGE_RE.test('/api/recipe-images/tuscan-chicken-pasta.jpg')).toBe(true);
    expect(isLocalRecipeImagePath('/api/recipe-images/dish-1.webp')).toBe(true);
    expect(isLocalRecipeImagePath('/api/recipe-images/dish.jpeg')).toBe(true);
    expect(isLocalRecipeImagePath('/api/recipe-images/dish.png')).toBe(true);
    expect(isLocalRecipeImagePath('/api/recipe-images/../secret.txt')).toBe(false);
    expect(isLocalRecipeImagePath('/api/recipe-images/dish.svg')).toBe(false);
    expect(isLocalRecipeImagePath('/api/recipe-images/UpperCase.jpg')).toBe(false);
  });

  it('decodes public and private hex-normalized IPv4-mapped IPv6 addresses accurately', () => {
    expect(detectIpFamily('198.51.100.1')).toBe(4);
    expect(detectIpFamily('::ffff:c633:6401')).toBe(6);
    expect(detectIpFamily('::ffff:198.51.100.1')).toBe(6);
    expect(detectIpFamily('0177.0.0.1')).toBe(0);
    expect(detectIpFamily('2001:db8::1%eth0')).toBe(0);
    expect(detectIpFamily('example.com')).toBe(0);

    const allowedIps = [
      '198.51.100.1',
      '203.0.113.5',
      '2001:db8::1',
      '::ffff:c633:6401',
      '::FFFF:C633:6401',
      '0:0:0:0:0:ffff:c633:6401',
      '::ffff:198.51.100.1',
      '::ffff:cb00:7105',
      '::ffff:0:c633:6401',
      '64:ff9b::c633:6401',
      '2002:c633:6401::1',
    ];
    for (const ip of allowedIps) {
      expect(isBlockedIp(ip), `expected ${ip} to be allowed`).toBe(false);
    }

    const blockedIps = [
      '',
      'not-an-ip',
      '0177.0.0.1',
      '999.0.0.1',
      '127.0.0.1',
      '0.0.0.0',
      '10.0.0.1',
      '100.64.0.1',
      '100.127.255.254',
      '169.254.169.254',
      '172.16.0.1',
      '172.31.255.254',
      '192.168.1.1',
      '224.0.0.1',
      '255.255.255.255',
      '::',
      '::1',
      '0:0:0:0:0:0:0:1',
      'fc00::1',
      'fd12:3456:789a::1',
      'fe80::1',
      'fe80::1%eth0',
      '2001:db8::1%eth0',
      'fec0::1',
      'ff02::1',
      '::ffff:7f00:1',
      '::FFFF:7F00:1',
      '0:0:0:0:0:ffff:7f00:1',
      '::ffff:c0a8:101',
      '::ffff:6440:1',
      '::ffff:a00:1',
      '::ffff:ac10:1',
      '::ffff:a9fe:a9fe',
      '::ffff:0:0',
      '::ffff:e000:1',
      '::ffff:127.0.0.1',
      '::ffff:192.168.1.1',
      '::ffff:100.64.0.1',
      '::ffff:0:7f00:1',
      '::7f00:1',
      '64:ff9b::7f00:1',
      '64:ff9b:1::c633:6401',
      '2002:7f00:1::',
      '2002:c0a8:101::',
      '1::2::3',
      '1:2:3',
      '1:2:3:4:5:6::127.0.0.1',
    ];
    for (const ip of blockedIps) {
      expect(isBlockedIp(ip), `expected ${ip} to be blocked`).toBe(true);
    }
  });

  it('normalizes and blocks local, internal, and Tailscale hostnames consistently', () => {
    expect(normalizeHostname(' [::FFFF:C633:6401] ')).toBe('::ffff:c633:6401');
    expect(normalizeHostname('LOCALHOST.')).toBe('localhost');
    expect(isBlockedHostname('LOCALHOST.')).toBe(true);
    expect(isBlockedHostname('sub.localhost')).toBe(true);
    expect(isBlockedHostname('printer.local.')).toBe(true);
    expect(isBlockedHostname('node.example.ts.net.')).toBe(true);
    expect(isBlockedHostname('example.com')).toBe(false);
    expect(isBlockedExternalHost('intranet')).toBe(true);
    expect(isBlockedExternalHost('[::ffff:c633:6401]')).toBe(false);
    expect(isBlockedExternalHost('[::ffff:7f00:1]')).toBe(true);
  });

  it('strips userinfo and enforces identical allow/block decisions across shared, client, and server entry points', async () => {
    expect(sanitizePublicHttpUrl('https://chef:secret@example.com/photo.jpg')).toBe(
      'https://example.com/photo.jpg'
    );
    expect(sanitizePublicHttpUrl('https://user@example.com/photo.jpg')).toBe(
      'https://example.com/photo.jpg'
    );
    expect(sanitizePublicHttpUrl('/api/recipe-images/pasta.jpg', { allowLocalAsset: false })).toBeNull();
    expect(sanitizePublicHttpUrl('/api/recipe-images/pasta.jpg', { allowLocalAsset: true })).toBe(
      '/api/recipe-images/pasta.jpg'
    );

    const allowedUrls = [
      'https://example.com/photo.jpg',
      'https://198.51.100.1/photo.jpg',
      'https://[2001:db8::1]/photo.jpg',
      'https://[::ffff:198.51.100.1]/photo.jpg',
      'https://[::ffff:c633:6401]/photo.jpg',
      'https://chef:secret@example.com/photo.jpg',
      '/api/recipe-images/tuscan-chicken-pasta.jpg',
    ];
    for (const url of allowedUrls) {
      expect(safeExternalUrl(url), `client expected allow: ${url}`).not.toBeNull();
      expect(isSafeRecipeImageUrl(url, true), `server expected allow: ${url}`).toBe(true);
    }

    const blockedUrls = [
      'http://localhost:3847/api/health',
      'http://device.local/photo.jpg',
      'https://node.example.ts.net/photo.jpg',
      'http://127.0.0.1/photo.jpg',
      'http://100.64.0.1/photo.jpg',
      'http://192.168.1.1/photo.jpg',
      'http://[::1]/photo.jpg',
      'http://[::ffff:7f00:1]/photo.jpg',
      'http://[::ffff:c0a8:101]/photo.jpg',
      'http://[::ffff:6440:1]/photo.jpg',
      'http://[::ffff:127.0.0.1]/photo.jpg',
      'http://[64:ff9b::10.0.0.1]/photo.jpg',
      'http://[2002:7f00:1::]/photo.jpg',
      'https://chef:secret@127.0.0.1/photo.jpg',
      '/api/recipe-images/../secret.txt',
      'javascript:alert(1)',
    ];
    for (const url of blockedUrls) {
      expect(safeExternalUrl(url), `client expected block: ${url}`).toBeNull();
      expect(isSafeRecipeImageUrl(url, true), `server expected block: ${url}`).toBe(false);
    }

    const target = await assertSafePublicUrl('https://[::ffff:c633:6401]/photo.jpg');
    expect(target.address).toBe('::ffff:c633:6401');
    expect(target.family).toBe(6);
    expect(target.url.toString()).toBe('https://[::ffff:c633:6401]/photo.jpg');

    const resolvedPublic = await resolveSafeRecipeImageUrl('https://[::ffff:198.51.100.1]/photo.jpg');
    expect(resolvedPublic).toBe('https://[::ffff:c633:6401]/photo.jpg');

    for (const blockedV6 of [
      'https://[::ffff:7f00:1]/photo.jpg',
      'https://[::ffff:c0a8:101]/photo.jpg',
      'https://[::ffff:6440:1]/photo.jpg',
    ]) {
      await expect(assertSafePublicUrl(blockedV6)).rejects.toThrow(
        'Private or loopback IP addresses are not allowed.'
      );
      expect(await resolveSafeRecipeImageUrl(blockedV6)).toBeUndefined();
    }
  });
});
