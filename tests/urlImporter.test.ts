import dns from 'node:dns/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { afterAll, afterEach, beforeAll, describe, it, expect, vi } from 'vitest';
import {
  assertSafePublicUrl,
  createBoundedDnsLookup,
  createFallbackCatalogItem,
  createRequestDnsLookup,
  DEFAULT_DNS_LOOKUP_TIMEOUT_MS,
  defaultDnsLookup,
  extractRecipeImageUrl,
  extractSafeRecipeImageUrl,
  fetchPublicHtml,
  importRecipeFromUrl,
  inferAllergensFromName,
  isBlockedIp,
  isHttpUrl,
  isSafeRecipeImageUrl,
  matchCatalogIngredient,
  parseIngredientLine,
  parseRecipeFromHtml,
  resolveSafeRecipeImageUrl,
  type PinnedHttpRequest,
  type PublicDnsLookup,
} from '../src/server/urlImporter.js';
import { extractEurPriceFromHtml } from '../src/server/storeFetcher.js';
import { SEED_INGREDIENTS } from '../src/server/seedData.js';
import { FALLBACK_PLACEHOLDER_NUTRITION } from '../src/shared/types.js';

describe('urlImporter SSRF & parsing', () => {
  it('blocks private, loopback, link-local, and Tailscale CGNAT IPs', () => {
    expect(isBlockedIp('127.0.0.1')).toBe(true);
    expect(isBlockedIp('10.0.0.5')).toBe(true);
    expect(isBlockedIp('192.168.0.10')).toBe(true);
    expect(isBlockedIp('172.16.0.1')).toBe(true);
    expect(isBlockedIp('169.254.169.254')).toBe(true);
    expect(isBlockedIp('100.64.0.1')).toBe(true);
    expect(isBlockedIp('::1')).toBe(true);
    expect(isBlockedIp('::ffff:7f00:1')).toBe(true);
    expect(isBlockedIp('::ffff:c0a8:101')).toBe(true);
    expect(isBlockedIp('::ffff:6440:1')).toBe(true);
    expect(isBlockedIp('0:0:0:0:0:ffff:7f00:1')).toBe(true);
    expect(isBlockedIp('198.51.100.1')).toBe(false);
    expect(isBlockedIp('::ffff:c633:6401')).toBe(false);
    expect(isBlockedIp('::ffff:198.51.100.1')).toBe(false);
  });

  it('rejects non-http schemes, localhost, and private hex IPv4-mapped IPv6 URLs while allowing public ones', async () => {
    await expect(assertSafePublicUrl('file:///etc/passwd')).rejects.toThrow();
    await expect(assertSafePublicUrl('http://localhost:3847/api/bootstrap')).rejects.toThrow();
    await expect(assertSafePublicUrl('http://192.168.0.2:8080')).rejects.toThrow();
    await expect(assertSafePublicUrl('https://node.example.ts.net')).rejects.toThrow();
    await expect(assertSafePublicUrl('https://[::ffff:7f00:1]/recipe')).rejects.toThrow();
    await expect(assertSafePublicUrl('https://[::ffff:c0a8:101]/recipe')).rejects.toThrow();
    await expect(assertSafePublicUrl('https://[::ffff:6440:1]/recipe')).rejects.toThrow();

    const mappedPublic = await assertSafePublicUrl('https://[::ffff:198.51.100.1]/recipe');
    expect(mappedPublic.address).toBe('::ffff:c633:6401');
    expect(mappedPublic.family).toBe(6);
    expect(mappedPublic.url.toString()).toBe('https://[::ffff:c633:6401]/recipe');

    expect(isSafeRecipeImageUrl('https://[::ffff:c633:6401]/photo.jpg')).toBe(true);
    expect(isSafeRecipeImageUrl('https://[::ffff:7f00:1]/photo.jpg')).toBe(false);
    expect(isSafeRecipeImageUrl('https://[::ffff:c0a8:101]/photo.jpg')).toBe(false);
    expect(isSafeRecipeImageUrl('https://[::ffff:6440:1]/photo.jpg')).toBe(false);
  });

  it('parses ingredient lines with metric and US units cleanly', () => {
    expect(parseIngredientLine('500g chicken breast, diced')).toEqual({
      quantity: 500,
      unit: 'g',
      name: 'chicken breast',
      prepNote: 'diced',
    });
    expect(parseIngredientLine('1 1/2 tbsp olive oil')).toEqual({
      quantity: 1.5,
      unit: 'tbsp',
      name: 'olive oil',
      prepNote: undefined,
    });
  });

  it('parses schema.org Recipe JSON-LD and auto-derives Cooking for Engineers steps', () => {
    const html = `
      <html><head>
        <script type="application/ld+json">
        {
          "@context": "https://schema.org",
          "@graph": [{
            "@type": "Recipe",
            "name": "Quick Garlic Prawn Pasta",
            "description": "Fast weeknight pasta",
            "recipeYield": "4 servings",
            "prepTime": "PT10M",
            "cookTime": "PT15M",
            "recipeIngredient": ["300g spaghetti", "3 cloves garlic, minced", "2 tbsp olive oil"],
            "recipeInstructions": [
              {"@type": "HowToStep", "text": "Boil spaghetti in salted water for 10 minutes."},
              {"@type": "HowToStep", "text": "Sauté garlic in olive oil and toss with spaghetti."}
            ]
          }]
        }
        </script>
      </head><body></body></html>
    `;
    const { recipe } = parseRecipeFromHtml(html, 'https://example.com/pasta', SEED_INGREDIENTS);
    expect(recipe.title).toBe('Quick Garlic Prawn Pasta');
    expect(recipe.servings).toBe(4);
    expect(recipe.ingredients).toHaveLength(3);
    expect(recipe.steps).toHaveLength(2);
    expect(recipe.steps.flatMap((s) => s.ingredientIds).length).toBeGreaterThanOrEqual(3);
  });

  it('does not falsely match novel ingredients or single-token lookalikes (F1 & F4 regressions)', () => {
    expect(matchCatalogIngredient('walnuts', SEED_INGREDIENTS)).toBeNull();
    expect(matchCatalogIngredient('ripe bananas', SEED_INGREDIENTS)).toBeNull();
    expect(matchCatalogIngredient('raw sea scallops', SEED_INGREDIENTS)).toBeNull();
    expect(matchCatalogIngredient('caster sugar', SEED_INGREDIENTS)).toBeNull();
    expect(matchCatalogIngredient('lamb stock', SEED_INGREDIENTS)).toBeNull();
    expect(matchCatalogIngredient('buckwheat flour', SEED_INGREDIENTS)).toBeNull();
    expect(matchCatalogIngredient('habanero pepper', SEED_INGREDIENTS)).toBeNull();
    expect(matchCatalogIngredient('tomato chutney', SEED_INGREDIENTS)).toBeNull();
    expect(matchCatalogIngredient('cream cheese', SEED_INGREDIENTS)).toBeNull();

    expect(matchCatalogIngredient('chicken breast', SEED_INGREDIENTS)?.id).toBe('chicken-breast');
    expect(matchCatalogIngredient('raw prawns', SEED_INGREDIENTS)?.id).toBe('prawns');
    expect(matchCatalogIngredient('cayenne pepper', SEED_INGREDIENTS)?.id).toBe('cayenne-pepper');
    expect(matchCatalogIngredient('garlic cloves', SEED_INGREDIENTS)?.id).toBe('garlic');
    expect(matchCatalogIngredient('olive oil', SEED_INGREDIENTS)?.id).toBe('olive-oil');
    expect(matchCatalogIngredient('spaghetti', SEED_INGREDIENTS)?.id).toBe('spaghetti');
    expect(matchCatalogIngredient('baby spinach', SEED_INGREDIENTS)?.id).toBe('baby-spinach');
    expect(matchCatalogIngredient('halloumi', SEED_INGREDIENTS)?.id).toBe('halloumi');
    expect(matchCatalogIngredient('beef stock', SEED_INGREDIENTS)?.id).toBe('beef-stock');
    expect(matchCatalogIngredient('plain flour', SEED_INGREDIENTS)?.id).toBe('plain-flour');
    expect(matchCatalogIngredient('black pepper', SEED_INGREDIENTS)?.id).toBe('black-pepper');
    expect(matchCatalogIngredient('tomato ketchup', SEED_INGREDIENTS)?.id).toBe('ketchup');
  });

  it('matches singular and plural sweet potato without colliding with regular potatoes', () => {
    expect(matchCatalogIngredient('sweet potato', SEED_INGREDIENTS)?.id).toBe('sweet-potato');
    expect(matchCatalogIngredient('sweet potatoes', SEED_INGREDIENTS)?.id).toBe('sweet-potato');
    expect(matchCatalogIngredient('diced sweet potato', SEED_INGREDIENTS)?.id).toBe('sweet-potato');
    expect(matchCatalogIngredient('potato', SEED_INGREDIENTS)?.id).toBe('potatoes');
    expect(matchCatalogIngredient('potatoes', SEED_INGREDIENTS)?.id).toBe('potatoes');
    expect(matchCatalogIngredient('rooster potatoes', SEED_INGREDIENTS)?.id).toBe('potatoes');
  });

  it('preserves stop-word-prefixed and sweet-prefixed catalog matches', () => {
    expect(matchCatalogIngredient('orange', SEED_INGREDIENTS)?.id).toBe('orange');
    expect(matchCatalogIngredient('sweet orange', SEED_INGREDIENTS)?.id).toBe('orange');
    expect(matchCatalogIngredient('sweet oranges', SEED_INGREDIENTS)?.id).toBe('orange');
    expect(matchCatalogIngredient('basil', SEED_INGREDIENTS)?.id).toBe('basil');
    expect(matchCatalogIngredient('fresh basil', SEED_INGREDIENTS)?.id).toBe('basil');
    expect(matchCatalogIngredient('fresh sweet basil', SEED_INGREDIENTS)?.id).toBe('basil');
    expect(matchCatalogIngredient('sweet onion', SEED_INGREDIENTS)?.id).toBe('onion');
    expect(matchCatalogIngredient('sweet bell pepper', SEED_INGREDIENTS)?.id).toBe('bell-pepper');
  });

  it('imports sweet potato and regular potatoes distinctly without dropping or duplicating', () => {
    const html = `
      <html><head>
        <script type="application/ld+json">
        {
          "@type": "Recipe",
          "name": "Roasted Potatoes & Sweet Potato",
          "recipeYield": "4 servings",
          "recipeIngredient": ["1 sweet potato, cubed", "500g potatoes, halved"],
          "recipeInstructions": ["Roast sweet potato and potatoes for 30 minutes."]
        }
        </script>
      </head></html>
    `;
    const { recipe, newCatalogItems } = parseRecipeFromHtml(
      html,
      'https://example.com/roast',
      SEED_INGREDIENTS
    );
    expect(newCatalogItems).toHaveLength(0);
    expect(recipe.ingredients.map((i) => i.ingredientId)).toEqual(['sweet-potato', 'potatoes']);
  });

  it('infers common allergens for novel imported ingredients (F3 regression)', () => {
    expect(inferAllergensFromName('raw king prawns')).toContain('shellfish');
    expect(inferAllergensFromName('chopped walnuts')).toContain('nuts');
    expect(inferAllergensFromName('basil pesto')).toContain('nuts');
    expect(inferAllergensFromName('basil pesto')).toContain('dairy');
    expect(isHttpUrl('https://example.com/recipe')).toBe(true);
    expect(isHttpUrl('javascript:alert(1)')).toBe(false);
  });

  it('extracts and sanitizes recipe imageUrl from JSON-LD image shapes', () => {
    expect(
      extractRecipeImageUrl('https://cdn.example.com/pasta.jpg', 'https://example.com/r')
    ).toBe('https://cdn.example.com/pasta.jpg');
    expect(
      extractRecipeImageUrl(['/images/dish.webp', 'https://cdn.example.com/b.jpg'], 'https://example.com/r')
    ).toBe('https://example.com/images/dish.webp');
    expect(
      extractRecipeImageUrl({ '@type': 'ImageObject', url: 'https://cdn.example.com/obj.jpg' }, 'https://example.com/r')
    ).toBe('https://cdn.example.com/obj.jpg');
    expect(
      extractRecipeImageUrl('javascript:alert(1)', 'https://example.com/r')
    ).toBeUndefined();
    expect(
      extractRecipeImageUrl('http://127.0.0.1:8080/secret.png', 'https://example.com/r')
    ).toBeUndefined();
    expect(
      extractRecipeImageUrl('http://192.168.0.1/action', 'https://example.com/r')
    ).toBeUndefined();
    expect(
      extractRecipeImageUrl('https://node.example.ts.net/img.jpg', 'https://example.com/r')
    ).toBeUndefined();
    expect(
      extractRecipeImageUrl('http://localhost:3847/api/health', 'https://example.com/r')
    ).toBeUndefined();
    expect(
      extractRecipeImageUrl('https://[::ffff:c633:6401]/dish.jpg', 'https://example.com/r')
    ).toBe('https://[::ffff:c633:6401]/dish.jpg');
    expect(
      extractRecipeImageUrl('https://[::ffff:7f00:1]/dish.jpg', 'https://example.com/r')
    ).toBeUndefined();
    expect(
      extractRecipeImageUrl('https://chef:secret@cdn.example.com/pasta.jpg', 'https://example.com/r')
    ).toBe('https://cdn.example.com/pasta.jpg');

    const html = `
      <html><head>
        <script type="application/ld+json">
        {
          "@type": "Recipe",
          "name": "Photo Pasta",
          "image": [{"@type": "ImageObject", "contentUrl": "https://cdn.example.com/photo.jpg"}],
          "recipeYield": "2 servings",
          "recipeIngredient": ["200g spaghetti"],
          "recipeInstructions": ["Boil spaghetti."]
        }
        </script>
      </head></html>
    `;
    const { recipe } = parseRecipeFromHtml(html, 'https://example.com/pasta', SEED_INGREDIENTS);
    expect(recipe.imageUrl).toBe('https://cdn.example.com/photo.jpg');
  });

  it.each([
    {
      label: 'IPv4 loopback via wildcard DNS',
      url: 'https://127.0.0.1.nip.io/evil.jpg',
      records: [{ address: '127.0.0.1', family: 4 }],
    },
    {
      label: 'IPv6 loopback via DNS',
      url: 'https://v6-loopback.example.com/evil.jpg',
      records: [{ address: '::1', family: 6 }],
    },
    {
      label: 'IPv4-mapped loopback IPv6 via DNS',
      url: 'https://mapped-loopback.example.com/evil.jpg',
      records: [{ address: '::ffff:127.0.0.1', family: 6 }],
    },
    {
      label: 'RFC 1918 10/8 via DNS',
      url: 'https://internal-10.example.com/evil.jpg',
      records: [{ address: '10.0.0.5', family: 4 }],
    },
    {
      label: 'RFC 1918 172.16/12 via DNS',
      url: 'https://internal-172.example.com/evil.jpg',
      records: [{ address: '172.16.0.9', family: 4 }],
    },
    {
      label: 'RFC 1918 192.168/16 via DNS',
      url: 'https://internal-192.example.com/evil.jpg',
      records: [{ address: '192.168.0.10', family: 4 }],
    },
    {
      label: 'link-local metadata via DNS',
      url: 'https://metadata.example.com/evil.jpg',
      records: [{ address: '169.254.169.254', family: 4 }],
    },
    {
      label: 'IPv6 link-local via DNS',
      url: 'https://v6-linklocal.example.com/evil.jpg',
      records: [{ address: 'fe80::1', family: 6 }],
    },
    {
      label: 'IPv6 ULA via DNS',
      url: 'https://v6-ula.example.com/evil.jpg',
      records: [{ address: 'fd00::1', family: 6 }],
    },
    {
      label: 'CGNAT / Tailscale space via DNS',
      url: 'https://100.64.0.1.nip.io/evil.jpg',
      records: [{ address: '100.64.0.1', family: 4 }],
    },
    {
      label: 'multicast IPv4 via DNS',
      url: 'https://multicast.example.com/evil.jpg',
      records: [{ address: '224.0.0.1', family: 4 }],
    },
    {
      label: 'mixed public and private records via DNS',
      url: 'https://dual-homed.example.com/evil.jpg',
      records: [
        { address: '198.51.100.10', family: 4 },
        { address: '100.64.0.2', family: 4 },
      ],
    },
    {
      label: 'empty DNS records',
      url: 'https://empty.example.com/evil.jpg',
      records: [],
    },
  ])('resolveSafeRecipeImageUrl rejects $label', async ({ url, records }) => {
    const lookedUp: string[] = [];
    const lookupDns: PublicDnsLookup = async (hostname) => {
      lookedUp.push(hostname);
      return records;
    };

    const result = await resolveSafeRecipeImageUrl(url, { lookupDns });
    expect(result).toBeUndefined();
    expect(lookedUp).toHaveLength(1);
  });

  it('resolveSafeRecipeImageUrl rejects DNS lookup errors and lexically blocked hosts without extra lookups', async () => {
    const failingLookup: PublicDnsLookup = async () => {
      throw new Error('ENOTFOUND');
    };
    expect(
      await resolveSafeRecipeImageUrl('https://missing.example.com/dish.jpg', {
        lookupDns: failingLookup,
      })
    ).toBeUndefined();

    const lookedUp: string[] = [];
    const spyLookup: PublicDnsLookup = async (hostname) => {
      lookedUp.push(hostname);
      return [{ address: '198.51.100.10', family: 4 }];
    };

    for (const blockedUrl of [
      'http://localhost./img.jpg',
      'http://sub.localhost/img.jpg',
      'https://node.example.ts.net./img.jpg',
      'http://nas.lan/img.jpg',
      'http://router.home.arpa/img.jpg',
      'http://intranet/img.jpg',
      '/api/recipe-images/../secret.txt',
      '/api/recipe-images/x.svg',
      'javascript:alert(1)',
    ]) {
      expect(await resolveSafeRecipeImageUrl(blockedUrl, { lookupDns: spyLookup })).toBeUndefined();
    }
    expect(lookedUp).toEqual([]);
  });

  it('resolveSafeRecipeImageUrl allows valid public hosts and local recipe image paths without DNS lookup', async () => {
    const lookedUp: string[] = [];
    const lookupDns: PublicDnsLookup = async (hostname) => {
      lookedUp.push(hostname);
      if (hostname === 'cdn.example.com') {
        return [{ address: '198.51.100.10', family: 4 }];
      }
      if (hostname === 'v6.example.com') {
        return [{ address: '2001:db8::1', family: 6 }];
      }
      throw new Error(`Unexpected hostname: ${hostname}`);
    };

    expect(
      await resolveSafeRecipeImageUrl('/api/recipe-images/tuscan-chicken-pasta.jpg', { lookupDns })
    ).toBe('/api/recipe-images/tuscan-chicken-pasta.jpg');
    expect(
      await resolveSafeRecipeImageUrl('/api/recipe-images/dish-1.webp', { lookupDns })
    ).toBe('/api/recipe-images/dish-1.webp');
    expect(
      await resolveSafeRecipeImageUrl('/api/recipe-images/tuscan-chicken-pasta.jpg', {
        allowLocalAsset: false,
        lookupDns,
      })
    ).toBeUndefined();
    expect(lookedUp).toEqual([]);

    expect(
      await resolveSafeRecipeImageUrl('https://cdn.example.com/dish.jpg', { lookupDns })
    ).toBe('https://cdn.example.com/dish.jpg');
    expect(
      await resolveSafeRecipeImageUrl('https://v6.example.com/dish.png', { lookupDns })
    ).toBe('https://v6.example.com/dish.png');
    expect(lookedUp).toEqual(['cdn.example.com', 'v6.example.com']);
  });

  it('extractSafeRecipeImageUrl skips DNS-rebinding candidates and picks the first valid public image', async () => {
    const lookupDns: PublicDnsLookup = async (hostname) => {
      if (hostname === '127.0.0.1.nip.io') {
        return [{ address: '127.0.0.1', family: 4 }];
      }
      if (hostname === 'cdn.example.com') {
        return [{ address: '203.0.113.5', family: 4 }];
      }
      return [{ address: '100.64.0.1', family: 4 }];
    };

    expect(
      await extractSafeRecipeImageUrl(
        ['https://127.0.0.1.nip.io/evil.jpg', 'https://cdn.example.com/good.jpg'],
        'https://example.com/recipe',
        lookupDns
      )
    ).toBe('https://cdn.example.com/good.jpg');

    expect(
      await extractSafeRecipeImageUrl(
        ['https://127.0.0.1.nip.io/evil.jpg', 'https://cgnat.example.com/bad.jpg'],
        'https://example.com/recipe',
        lookupDns
      )
    ).toBeUndefined();
  });

  it('bounds defaultDnsLookup timeout and fails closed without unhandled rejections', async () => {
    expect(DEFAULT_DNS_LOOKUP_TIMEOUT_MS).toBeGreaterThan(0);

    const lookupSpy = vi.spyOn(dns, 'lookup');
    try {
      lookupSpy.mockImplementationOnce(
        (() => new Promise(() => undefined)) as unknown as typeof dns.lookup
      );
      const startedAt = Date.now();
      await expect(defaultDnsLookup('hung.example.com', 40)).rejects.toThrow('DNS lookup timed out.');
      expect(Date.now() - startedAt).toBeLessThan(1_000);

      lookupSpy.mockImplementationOnce(
        (() => new Promise(() => undefined)) as unknown as typeof dns.lookup
      );
      await expect(
        assertSafePublicUrl('https://hung.example.com/recipe', defaultDnsLookup, {
          dnsTimeoutMs: 40,
        })
      ).rejects.toThrow('DNS lookup timed out.');

      lookupSpy.mockImplementationOnce(
        (() => new Promise(() => undefined)) as unknown as typeof dns.lookup
      );
      await expect(
        resolveSafeRecipeImageUrl('https://hung.example.com/photo.jpg', {
          dnsTimeoutMs: 40,
        })
      ).resolves.toBeUndefined();

      lookupSpy.mockImplementationOnce(
        (async () => [{ address: '198.51.100.15', family: 4 }]) as unknown as typeof dns.lookup
      );
      await expect(defaultDnsLookup('fast.example.com', 500)).resolves.toEqual([
        { address: '198.51.100.15', family: 4 },
      ]);

      lookupSpy.mockImplementationOnce(
        (async () => {
          throw new Error('ENOTFOUND');
        }) as unknown as typeof dns.lookup
      );
      await expect(defaultDnsLookup('missing.example.com', 500)).rejects.toThrow('ENOTFOUND');

      lookupSpy.mockImplementationOnce(
        (async () => {
          await delay(80);
          throw new Error('EAI_AGAIN');
        }) as unknown as typeof dns.lookup
      );
      await expect(defaultDnsLookup('late-fail.example.com', 25)).rejects.toThrow(
        'DNS lookup timed out.'
      );
      await delay(100);
    } finally {
      lookupSpy.mockRestore();
    }
  });

  it('deduplicates concurrent and repeated hostnames per request scope without weakening private IP or timeout blocking', async () => {
    const calls: string[] = [];
    const baseLookup: PublicDnsLookup = async (hostname) => {
      calls.push(hostname);
      await delay(15);
      if (hostname === 'cdn.example.com') {
        return [{ address: '198.51.100.10', family: 4 }];
      }
      if (hostname === 'other-cdn.example.com') {
        return [{ address: '203.0.113.20', family: 4 }];
      }
      if (hostname === '127.0.0.1.nip.io') {
        return [{ address: '127.0.0.1', family: 4 }];
      }
      if (hostname === 'hung.example.com') {
        return new Promise(() => undefined);
      }
      throw new Error(`Unexpected hostname: ${hostname}`);
    };

    const scopedLookup = createRequestDnsLookup(createBoundedDnsLookup(baseLookup, 40));

    const results = await Promise.all([
      resolveSafeRecipeImageUrl('https://cdn.example.com/a.jpg', { lookupDns: scopedLookup }),
      resolveSafeRecipeImageUrl('https://CDN.EXAMPLE.COM./b.jpg', { lookupDns: scopedLookup }),
      resolveSafeRecipeImageUrl('https://cdn.example.com/c.jpg', { lookupDns: scopedLookup }),
      resolveSafeRecipeImageUrl('https://other-cdn.example.com/d.jpg', { lookupDns: scopedLookup }),
      resolveSafeRecipeImageUrl('https://127.0.0.1.nip.io/e.jpg', { lookupDns: scopedLookup }),
      resolveSafeRecipeImageUrl('https://127.0.0.1.nip.io/f.jpg', { lookupDns: scopedLookup }),
      resolveSafeRecipeImageUrl('https://hung.example.com/g.jpg', { lookupDns: scopedLookup }),
      resolveSafeRecipeImageUrl('https://hung.example.com/h.jpg', { lookupDns: scopedLookup }),
    ]);

    expect(results).toEqual([
      'https://cdn.example.com/a.jpg',
      'https://cdn.example.com./b.jpg',
      'https://cdn.example.com/c.jpg',
      'https://other-cdn.example.com/d.jpg',
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    expect(calls).toEqual([
      'cdn.example.com',
      'other-cdn.example.com',
      '127.0.0.1.nip.io',
      'hung.example.com',
    ]);

    const secondScope = createRequestDnsLookup(baseLookup);
    const secondResult = await resolveSafeRecipeImageUrl('https://cdn.example.com/fresh.jpg', {
      lookupDns: secondScope,
    });
    expect(secondResult).toBe('https://cdn.example.com/fresh.jpg');
    expect(calls.filter((h) => h === 'cdn.example.com')).toHaveLength(2);
  });

  it('extractSafeRecipeImageUrl deduplicates repeated failing candidate hostnames within one call', async () => {
    const calls: string[] = [];
    const lookupDns: PublicDnsLookup = async (hostname) => {
      calls.push(hostname);
      if (hostname === 'rebind.example.com') {
        return [{ address: '10.0.0.9', family: 4 }];
      }
      if (hostname === 'cdn.example.com') {
        return [{ address: '198.51.100.30', family: 4 }];
      }
      throw new Error(`Unexpected hostname: ${hostname}`);
    };

    const resolved = await extractSafeRecipeImageUrl(
      [
        'https://rebind.example.com/1.jpg',
        'https://REBIND.EXAMPLE.COM./2.jpg',
        'https://cdn.example.com/good.jpg',
      ],
      'https://example.com/recipe',
      lookupDns
    );

    expect(resolved).toBe('https://cdn.example.com/good.jpg');
    expect(calls).toEqual(['rebind.example.com', 'cdn.example.com']);
  });
});

describe('storeFetcher price extraction', () => {
  it('extracts EUR price from Product JSON-LD', () => {
    const html = `<script type="application/ld+json">{"@type":"Product","offers":{"price":"4.99","priceCurrency":"EUR"}}</script>`;
    expect(extractEurPriceFromHtml(html)).toBe(4.99);
  });

  it('extracts EUR price from HTML text fallback', () => {
    expect(extractEurPriceFromHtml('<span class="price">€2.79</span>')).toBe(2.79);
  });
});

interface ObservedLookup {
  hostname: string;
  pinnedAll: Array<{ address: string; family: number }>;
  pinnedSingle: { address: string; family: number };
}

function createLoopbackMockTransport(serverPort: number): {
  observedLookups: ObservedLookup[];
  requestedUrls: string[];
  requests: http.ClientRequest[];
  requestHttp: PinnedHttpRequest;
} {
  const observedLookups: ObservedLookup[] = [];
  const requestedUrls: string[] = [];
  const requests: http.ClientRequest[] = [];

  const requestHttp: PinnedHttpRequest = (options, callback) => {
    const hostname = String(options.hostname ?? '');
    const path = String(options.path ?? '/');
    requestedUrls.push(`${hostname}${path}`);

    if (options.lookup) {
      let pinnedAll: Array<{ address: string; family: number }> = [];
      let pinnedSingle = { address: '', family: 0 };

      options.lookup(hostname, { all: true }, (_err, addresses) => {
        if (Array.isArray(addresses)) {
          pinnedAll = addresses.map((entry) => ({
            address: entry.address,
            family: entry.family,
          }));
        }
      });

      options.lookup(hostname, { all: false }, (_err, address, family) => {
        if (typeof address === 'string') {
          pinnedSingle = { address, family: family ?? 0 };
        }
      });

      observedLookups.push({ hostname, pinnedAll, pinnedSingle });
    }

    const req = http.request(
      {
        ...options,
        port: serverPort,
        lookup: (_host, opts, cb) => {
          if (opts?.all) {
            cb(null, [{ address: '127.0.0.1', family: 4 }]);
            return;
          }
          cb(null, '127.0.0.1', 4);
        },
      },
      callback
    );
    requests.push(req);
    return req;
  };

  return { observedLookups, requestedUrls, requests, requestHttp };
}

describe('fetchPublicHtml HTTP, redirect, SSRF, 2 MB cap, and timeout handling', () => {
  const TWO_MEGABYTES = 2 * 1024 * 1024;
  let server: http.Server;
  let serverPort: number;
  let activeHandler: (req: http.IncomingMessage, res: http.ServerResponse) => void = (_req, res) => {
    res.writeHead(404);
    res.end('Not found');
  };
  const openResponses = new Set<http.ServerResponse>();

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      openResponses.add(res);
      res.on('close', () => {
        openResponses.delete(res);
      });
      activeHandler(req, res);
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        serverPort = (server.address() as AddressInfo).port;
        resolve();
      });
    });
  });

  afterEach(() => {
    for (const res of openResponses) {
      res.destroy();
    }
    openResponses.clear();
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('follows valid public redirects and pins the validated IP against DNS rebinding', async () => {
    activeHandler = (req, res) => {
      if (req.url === '/start') {
        res.writeHead(302, { Location: '/step-2' });
        res.end();
        return;
      }
      if (req.url === '/step-2') {
        res.writeHead(301, { Location: `http://cdn.example:${serverPort}/final` });
        res.end();
        return;
      }
      if (req.url === '/final') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end('<html><body>Pinned Recipe</body></html>');
        return;
      }
      res.writeHead(404);
      res.end();
    };

    const transport = createLoopbackMockTransport(serverPort);
    let recipesLookupCount = 0;
    let dnsReboundAttempted = false;
    const lookupDns: PublicDnsLookup = async (hostname) => {
      if (hostname === 'recipes.example') {
        recipesLookupCount += 1;
        if (recipesLookupCount === 1) {
          return [{ address: '198.51.100.10', family: 4 }];
        }
        if (recipesLookupCount === 2) {
          return [{ address: '192.0.2.25', family: 4 }];
        }
        dnsReboundAttempted = true;
        return [{ address: '127.0.0.1', family: 4 }];
      }
      if (hostname === 'cdn.example') {
        return [{ address: '203.0.113.20', family: 4 }];
      }
      throw new Error(`Unexpected hostname lookup: ${hostname}`);
    };

    const result = await fetchPublicHtml(
      `http://recipes.example:${serverPort}/start`,
      undefined,
      undefined,
      { lookupDns, requestHttp: transport.requestHttp }
    );

    expect(result).toEqual({
      html: '<html><body>Pinned Recipe</body></html>',
      finalUrl: `http://cdn.example:${serverPort}/final`,
    });
    expect(dnsReboundAttempted).toBe(false);
    expect(recipesLookupCount).toBe(2);
    expect(transport.observedLookups).toEqual([
      {
        hostname: 'recipes.example',
        pinnedAll: [{ address: '198.51.100.10', family: 4 }],
        pinnedSingle: { address: '198.51.100.10', family: 4 },
      },
      {
        hostname: 'recipes.example',
        pinnedAll: [{ address: '192.0.2.25', family: 4 }],
        pinnedSingle: { address: '192.0.2.25', family: 4 },
      },
      {
        hostname: 'cdn.example',
        pinnedAll: [{ address: '203.0.113.20', family: 4 }],
        pinnedSingle: { address: '203.0.113.20', family: 4 },
      },
    ]);
  });

  it.each([
    { label: 'IPv4 loopback', target: 'http://127.0.0.1:8080/admin' },
    { label: 'IPv6 loopback', target: 'http://[::1]:8080/admin' },
    { label: 'localhost hostname', target: 'http://localhost:8080/admin' },
    { label: 'RFC 1918 10/8', target: 'http://10.0.0.1/internal' },
    { label: 'RFC 1918 172.16/12', target: 'http://172.16.0.1/internal' },
    { label: 'RFC 1918 192.168/16', target: 'http://192.168.0.1/internal' },
    { label: 'link-local metadata', target: 'http://169.254.169.254/latest/meta-data/' },
    { label: 'CGNAT / Tailscale IP', target: 'http://100.64.0.1/service' },
    { label: 'Tailscale .ts.net domain', target: 'https://node.example.ts.net/recipe' },
    { label: 'non-HTTP scheme', target: 'file:///etc/passwd' },
  ])('rejects redirects from a public target to $label', async ({ target }) => {
    activeHandler = (_req, res) => {
      res.writeHead(302, { Location: target });
      res.end();
    };

    const transport = createLoopbackMockTransport(serverPort);
    const lookupDns: PublicDnsLookup = async (hostname) => {
      if (hostname === 'recipes.example') {
        return [{ address: '198.51.100.10', family: 4 }];
      }
      throw new Error(`Unexpected hostname lookup: ${hostname}`);
    };

    await expect(
      fetchPublicHtml(`http://recipes.example:${serverPort}/entry`, undefined, undefined, {
        lookupDns,
        requestHttp: transport.requestHttp,
      })
    ).rejects.toThrow(/not allowed|Only http:\/\/ and https:\/\//);

    expect(transport.requestedUrls).toEqual(['recipes.example/entry']);
  });

  it.each([
    {
      label: 'loopback IP via DNS',
      records: [{ address: '127.0.0.1', family: 4 }],
    },
    {
      label: 'RFC 1918 IP via DNS',
      records: [{ address: '10.0.0.5', family: 4 }],
    },
    {
      label: 'link-local IP via DNS',
      records: [{ address: '169.254.169.254', family: 4 }],
    },
    {
      label: 'CGNAT / Tailscale IP via DNS',
      records: [{ address: '100.64.0.2', family: 4 }],
    },
    {
      label: 'IPv4-mapped loopback IPv6 via DNS',
      records: [{ address: '::ffff:127.0.0.1', family: 6 }],
    },
    {
      label: 'mixed public and private records via DNS',
      records: [
        { address: '203.0.113.5', family: 4 },
        { address: '172.16.0.9', family: 4 },
      ],
    },
  ])('rejects redirects to a hostname resolving to $label', async ({ records }) => {
    activeHandler = (_req, res) => {
      res.writeHead(302, { Location: `http://rebind.example:${serverPort}/secret` });
      res.end();
    };

    const transport = createLoopbackMockTransport(serverPort);
    const lookupDns: PublicDnsLookup = async (hostname) => {
      if (hostname === 'recipes.example') {
        return [{ address: '198.51.100.10', family: 4 }];
      }
      if (hostname === 'rebind.example') {
        return records;
      }
      throw new Error(`Unexpected hostname lookup: ${hostname}`);
    };

    await expect(
      fetchPublicHtml(`http://recipes.example:${serverPort}/start`, undefined, undefined, {
        lookupDns,
        requestHttp: transport.requestHttp,
      })
    ).rejects.toThrow('URL resolves to a private or loopback IP address.');

    expect(transport.requestedUrls).toEqual(['recipes.example/start']);
  });

  it('allows up to MAX_REDIRECTS (5) hops and rejects chains exceeding MAX_REDIRECTS or looping', async () => {
    activeHandler = (req, res) => {
      const hopMatch = req.url?.match(/^\/hop\/(\d+)$/);
      if (hopMatch) {
        const current = Number(hopMatch[1]);
        if (current < 5) {
          res.writeHead(302, { Location: `/hop/${current + 1}` });
          res.end();
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end('<html><body>Hop 5 OK</body></html>');
        return;
      }

      const chainMatch = req.url?.match(/^\/chain\/(\d+)$/);
      if (chainMatch) {
        const current = Number(chainMatch[1]);
        res.writeHead(302, { Location: `/chain/${current + 1}` });
        res.end();
        return;
      }

      if (req.url === '/loop') {
        res.writeHead(302, { Location: '/loop' });
        res.end();
        return;
      }

      res.writeHead(404);
      res.end();
    };

    const lookupDns: PublicDnsLookup = async () => [{ address: '198.51.100.10', family: 4 }];

    const okTransport = createLoopbackMockTransport(serverPort);
    const okResult = await fetchPublicHtml(
      `http://recipes.example:${serverPort}/hop/0`,
      undefined,
      undefined,
      { lookupDns, requestHttp: okTransport.requestHttp }
    );
    expect(okResult).toEqual({
      html: '<html><body>Hop 5 OK</body></html>',
      finalUrl: `http://recipes.example:${serverPort}/hop/5`,
    });
    expect(okTransport.requestedUrls).toHaveLength(6);

    const tooManyTransport = createLoopbackMockTransport(serverPort);
    await expect(
      fetchPublicHtml(`http://recipes.example:${serverPort}/chain/0`, undefined, undefined, {
        lookupDns,
        requestHttp: tooManyTransport.requestHttp,
      })
    ).rejects.toThrow('Recipe URL exceeded maximum redirect limit.');
    expect(tooManyTransport.requestedUrls).toHaveLength(6);

    const loopTransport = createLoopbackMockTransport(serverPort);
    await expect(
      fetchPublicHtml(`http://recipes.example:${serverPort}/loop`, undefined, undefined, {
        lookupDns,
        requestHttp: loopTransport.requestHttp,
      })
    ).rejects.toThrow('Recipe URL exceeded maximum redirect limit.');
    expect(loopTransport.requestedUrls).toHaveLength(6);
  });

  it('rejects responses whose Content-Length header exceeds the 2 MB cap', async () => {
    let resolveServerClosed!: () => void;
    const serverClosed = new Promise<void>((resolve) => {
      resolveServerClosed = resolve;
    });

    activeHandler = (_req, res) => {
      res.on('close', () => {
        resolveServerClosed();
      });
      res.writeHead(200, {
        'Content-Type': 'text/html',
        'Content-Length': String(TWO_MEGABYTES + 1),
      });
      res.write('<html><body>partial');
    };

    const transport = createLoopbackMockTransport(serverPort);
    const lookupDns: PublicDnsLookup = async () => [{ address: '198.51.100.10', family: 4 }];

    await expect(
      fetchPublicHtml(`http://recipes.example:${serverPort}/too-large-header`, undefined, undefined, {
        lookupDns,
        requestHttp: transport.requestHttp,
      })
    ).rejects.toThrow('Recipe page exceeded the 2 MB size limit.');

    expect(transport.requests[0]?.destroyed).toBe(true);
    await serverClosed;
  });

  it('aborts and rejects chunked responses exceeding the 2 MB streaming cap without Content-Length', async () => {
    const chunk = Buffer.alloc(64 * 1024, 'a');
    const totalChunks = 64;
    let chunksAttempted = 0;
    let resolveServerClosed!: () => void;
    const serverClosed = new Promise<void>((resolve) => {
      resolveServerClosed = resolve;
    });

    activeHandler = (_req, res) => {
      res.writeHead(200, {
        'Content-Type': 'text/html',
        'Transfer-Encoding': 'chunked',
      });
      const writeNext = () => {
        if (res.destroyed || res.writableEnded) {
          return;
        }
        if (chunksAttempted >= totalChunks) {
          res.end();
          return;
        }
        chunksAttempted += 1;
        res.write(chunk, () => {
          setImmediate(writeNext);
        });
      };
      res.on('close', () => {
        resolveServerClosed();
      });
      writeNext();
    };

    const transport = createLoopbackMockTransport(serverPort);
    const lookupDns: PublicDnsLookup = async () => [{ address: '198.51.100.10', family: 4 }];

    await expect(
      fetchPublicHtml(`http://recipes.example:${serverPort}/too-large-chunked`, undefined, undefined, {
        lookupDns,
        requestHttp: transport.requestHttp,
      })
    ).rejects.toThrow('Recipe page exceeded the 2 MB size limit.');

    expect(transport.requests[0]?.destroyed).toBe(true);
    await serverClosed;
    expect(chunksAttempted).toBeLessThan(totalChunks);
  });

  it('accepts chunked responses within the 2 MB cap and rejects non-2xx HTTP status codes', async () => {
    activeHandler = (req, res) => {
      if (req.url === '/ok-chunked') {
        res.writeHead(200, {
          'Content-Type': 'text/html',
          'Transfer-Encoding': 'chunked',
        });
        res.write('<html><body>');
        res.write('Chunked Recipe');
        res.end('</body></html>');
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Missing');
    };

    const transport = createLoopbackMockTransport(serverPort);
    const lookupDns: PublicDnsLookup = async () => [{ address: '198.51.100.10', family: 4 }];

    const ok = await fetchPublicHtml(
      `http://recipes.example:${serverPort}/ok-chunked`,
      undefined,
      undefined,
      { lookupDns, requestHttp: transport.requestHttp }
    );
    expect(ok.html).toBe('<html><body>Chunked Recipe</body></html>');

    await expect(
      fetchPublicHtml(`http://recipes.example:${serverPort}/missing`, undefined, undefined, {
        lookupDns,
        requestHttp: transport.requestHttp,
      })
    ).rejects.toThrow('Recipe URL returned HTTP 404.');
  });

  it('rejects stalled requests when the request timeout elapses', async () => {
    activeHandler = (_req, _res) => {
      return;
    };

    const transport = createLoopbackMockTransport(serverPort);
    const lookupDns: PublicDnsLookup = async () => [{ address: '198.51.100.10', family: 4 }];

    await expect(
      fetchPublicHtml(`http://recipes.example:${serverPort}/slow`, undefined, undefined, {
        timeoutMs: 80,
        lookupDns,
        requestHttp: transport.requestHttp,
      })
    ).rejects.toThrow('Recipe URL request timed out.');
  });

  it('importRecipeFromUrl strips DNS-rebinding imageUrl and keeps valid public imageUrl', async () => {
    activeHandler = (req, res) => {
      if (req.url === '/rebind-img') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(`
          <html><head><script type="application/ld+json">
          {
            "@type": "Recipe",
            "name": "Rebinding Image Pasta",
            "image": "https://127.0.0.1.nip.io/evil.jpg",
            "recipeYield": "2 servings",
            "recipeIngredient": ["200g spaghetti"],
            "recipeInstructions": ["Boil spaghetti."]
          }
          </script></head></html>
        `);
        return;
      }
      if (req.url === '/fallback-img') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(`
          <html><head><script type="application/ld+json">
          {
            "@type": "Recipe",
            "name": "Fallback Image Pasta",
            "image": ["https://100.64.0.1.nip.io/bad.jpg", "https://cdn.example/good.jpg"],
            "recipeYield": "2 servings",
            "recipeIngredient": ["200g spaghetti"],
            "recipeInstructions": ["Boil spaghetti."]
          }
          </script></head></html>
        `);
        return;
      }
      res.writeHead(404);
      res.end();
    };

    const transport = createLoopbackMockTransport(serverPort);
    const lookupDns: PublicDnsLookup = async (hostname) => {
      if (hostname === 'recipes.example') {
        return [{ address: '198.51.100.10', family: 4 }];
      }
      if (hostname === 'cdn.example') {
        return [{ address: '203.0.113.20', family: 4 }];
      }
      if (hostname === '127.0.0.1.nip.io') {
        return [{ address: '127.0.0.1', family: 4 }];
      }
      if (hostname === '100.64.0.1.nip.io') {
        return [{ address: '100.64.0.1', family: 4 }];
      }
      throw new Error(`Unexpected hostname lookup: ${hostname}`);
    };

    const stripped = await importRecipeFromUrl(
      `http://recipes.example:${serverPort}/rebind-img`,
      SEED_INGREDIENTS,
      { lookupDns, requestHttp: transport.requestHttp }
    );
    expect(stripped.recipe.title).toBe('Rebinding Image Pasta');
    expect(stripped.recipe.imageUrl).toBeUndefined();

    const fallback = await importRecipeFromUrl(
      `http://recipes.example:${serverPort}/fallback-img`,
      SEED_INGREDIENTS,
      { lookupDns, requestHttp: transport.requestHttp }
    );
    expect(fallback.recipe.title).toBe('Fallback Image Pasta');
    expect(fallback.recipe.imageUrl).toBe('https://cdn.example/good.jpg');
  });

  it('marks auto-created fallback catalog items as nutritionEstimated across recipe-page and YouTube imports', () => {
    const direct = createFallbackCatalogItem('custom-yuzu-kosho-1a2b', 'Yuzu Kosho', 'tsp');
    expect(direct.nutritionEstimated).toBe(true);
    expect(direct.nutritionPer100).toEqual(FALLBACK_PLACEHOLDER_NUTRITION);
    expect(direct.baseUnit).toBe('ml');

    const recipePageHtml = `
      <html><head><script type="application/ld+json">
      {
        "@type": "Recipe",
        "name": "Yuzu Noodle Bowl",
        "recipeYield": "2 servings",
        "recipeIngredient": ["200g spaghetti", "1 tbsp fermented yuzu kosho"],
        "recipeInstructions": ["Boil spaghetti and toss with fermented yuzu kosho."]
      }
      </script></head></html>
    `;
    const parsedPage = parseRecipeFromHtml(
      recipePageHtml,
      'https://recipes.example/yuzu-noodles',
      SEED_INGREDIENTS
    );
    expect(parsedPage.newCatalogItems).toHaveLength(1);
    expect(parsedPage.newCatalogItems[0]?.nutritionEstimated).toBe(true);
    expect(parsedPage.newCatalogItems[0]?.nutritionPer100).toEqual(FALLBACK_PLACEHOLDER_NUTRITION);

    const ytPayload = JSON.stringify({
      videoDetails: {
        videoId: 'dQw4w9WgXcQ',
        title: 'Yuzu Ramen',
        author: 'Test Chef',
        shortDescription:
          'Ingredients:\n- 200g spaghetti\n- 2 tbsp fermented black garlic oil\n\n0:00 Cook\n0:30 Serve',
      },
    });
    const ytHtml = `<html><body><script>var ytInitialPlayerResponse = ${ytPayload};</script></body></html>`;
    const parsedYt = parseRecipeFromHtml(
      ytHtml,
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      SEED_INGREDIENTS
    );
    expect(parsedYt.newCatalogItems).toHaveLength(1);
    expect(parsedYt.newCatalogItems[0]?.nutritionEstimated).toBe(true);
    expect(parsedYt.newCatalogItems[0]?.nutritionPer100).toEqual(FALLBACK_PLACEHOLDER_NUTRITION);
  });
});
