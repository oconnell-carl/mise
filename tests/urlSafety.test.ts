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

  it('decodes and blocks Teredo 2001::/32 addresses with private/reserved embedded IPv4 while allowing public Teredo', async () => {
    const allowedTeredoAndAdjacentIps = [
      '2001:0:4136:e378:8000:63bf:39cc:9bfe',
      '2001:0000:4136:E378:8000:63BF:39CC:9BFE',
      '2001:0:c633:6401:8000:63bf:34ff:8efa',
      '2001:1:4136:e378:8000:63bf:80ff:fffe',
      '2001:db8::1',
    ];
    for (const ip of allowedTeredoAndAdjacentIps) {
      expect(detectIpFamily(ip), `expected IPv6 family for ${ip}`).toBe(6);
      expect(isBlockedIp(ip), `expected ${ip} to be allowed`).toBe(false);
      expect(isBlockedExternalHost(`[${ip}]`), `expected [${ip}] to be allowed`).toBe(false);
    }

    const blockedTeredoIps = [
      '2001:0:4136:e378:8000:63bf:80ff:fffe',
      '2001:0000:4136:E378:8000:63BF:80FF:FFFE',
      '2001:0:c633:6401::80ff:fffe',
      '2001:0:4136:e378:8000:63bf:128.255.255.254',
      '2001:0:c633:6401:8000:63bf:f5ff:fffe',
      '2001:0:c633:6401:8000:63bf:53ef:fffe',
      '2001:0:c633:6401:8000:63bf:3f57:fefe',
      '2001:0:c633:6401:8000:63bf:5601:5601',
      '2001:0:c633:6401:8000:63bf:9bbf:fffe',
      '2001:0:c633:6401:8000:63bf:ffff:ffff',
      '2001:0:c633:6401:8000:63bf:1fff:fffe',
      '2001:0:c633:6401:8000:63bf:0:0',
      '2001:0:7f00:1:8000:63bf:39cc:9bfe',
      '2001:0:a00:1:8000:63bf:39cc:9bfe',
      '2001:0:c0a8:101:8000:63bf:39cc:9bfe',
      '2001:0:a9fe:a9fe:8000:63bf:39cc:9bfe',
      '2001:0:6440:1:8000:63bf:39cc:9bfe',
      '2001:0::39cc:9bfe',
      '2001::',
    ];
    for (const ip of blockedTeredoIps) {
      expect(isBlockedIp(ip), `expected Teredo ${ip} to be blocked`).toBe(true);
      expect(isBlockedExternalHost(`[${ip}]`), `expected [${ip}] to be blocked`).toBe(true);
    }

    const publicTeredoUrl = 'https://[2001:0:4136:e378:8000:63bf:39cc:9bfe]/photo.jpg';
    expect(sanitizePublicHttpUrl(publicTeredoUrl)).toBe(publicTeredoUrl);
    expect(safeExternalUrl(publicTeredoUrl)).toBe(publicTeredoUrl);
    expect(isSafeRecipeImageUrl(publicTeredoUrl, true)).toBe(true);
    const publicTarget = await assertSafePublicUrl(publicTeredoUrl);
    expect(publicTarget.family).toBe(6);
    expect(publicTarget.address).toBe('2001:0:4136:e378:8000:63bf:39cc:9bfe');

    for (const blockedTeredoUrl of [
      'https://[2001:0:4136:e378:8000:63bf:80ff:fffe]/photo.jpg',
      'https://[2001:0:c633:6401:8000:63bf:5601:5601]/photo.jpg',
      'https://[2001:0:7f00:1:8000:63bf:39cc:9bfe]/photo.jpg',
    ]) {
      expect(sanitizePublicHttpUrl(blockedTeredoUrl)).toBeNull();
      expect(safeExternalUrl(blockedTeredoUrl)).toBeNull();
      expect(isSafeRecipeImageUrl(blockedTeredoUrl, true)).toBe(false);
      await expect(assertSafePublicUrl(blockedTeredoUrl)).rejects.toThrow(
        'Private or loopback IP addresses are not allowed.'
      );
      expect(await resolveSafeRecipeImageUrl(blockedTeredoUrl)).toBeUndefined();
    }

    await expect(
      assertSafePublicUrl('https://recipes.example.com/photo.jpg', async () => [
        { address: '2001:0:4136:e378:8000:63bf:80ff:fffe', family: 6 },
      ])
    ).rejects.toThrow('URL resolves to a private or loopback IP address.');
  });

  it('rejects raw non-canonical IPv4 host inputs directly in isBlockedExternalHost without falsely blocking valid public hosts', () => {
    const blockedRawHosts = [
      '127.1',
      '127.0.1',
      '10.1',
      '192.168.1',
      '169.254.43518',
      '100.4194305',
      '0.0',
      '198.51.25601',
      '0177.0.0.1',
      '0177.0000.0000.0001',
      '127.0.0.01',
      '012.0.0.1',
      '0144.0100.0.1',
      '0300.0250.0.1',
      '0306.063.0144.01',
      '0177.1',
      '0x7f.0.0.1',
      '0x7f.0x0.0x0.0x1',
      '0X7F.0X0.0X0.0X1',
      '0x7f.1',
      '127.0x1',
      '127.0.0.0x1',
      '127.0.0.0x',
      '0xc0.0xa8.0x01.0x01',
      '0xc6.0x33.0x64.0x01',
      '2130706433',
      '0x7f000001',
      '0X7F000001',
      '017700000001',
      '167772161',
      '0',
      '3325256705',
      '0xc6336401',
      '127.1.',
      '0177.0.0.1.',
      '2130706433.',
      '0x7f000001.',
      '[127.1]',
      '[0177.0.0.1]',
      ' 127.1 ',
      '999.0.0.1',
      '127.0.0.256',
      '127.0.0.1.1',
      'foo.123',
      'foo.0x1',
    ];
    for (const host of blockedRawHosts) {
      expect(isBlockedExternalHost(host), `expected raw host '${host}' to be blocked`).toBe(true);
    }

    const allowedHosts = [
      '198.51.100.1',
      '203.0.113.5',
      '198.51.100.1.',
      '[2001:db8::1]',
      '[::ffff:c633:6401]',
      '[2001:0:4136:e378:8000:63bf:39cc:9bfe]',
      'example.com',
      '123.example.com',
      '0177.0.0.1.example.com',
      '0x7f.example.org',
      'cdn01.bbcgoodfood.com',
      'recipes.xn--p1ai',
    ];
    for (const host of allowedHosts) {
      expect(isBlockedExternalHost(host), `expected host '${host}' to be allowed`).toBe(false);
    }
  });
});
