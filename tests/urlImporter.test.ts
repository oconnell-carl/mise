import { describe, it, expect } from 'vitest';
import {
  assertSafePublicUrl,
  extractRecipeImageUrl,
  inferAllergensFromName,
  isBlockedIp,
  isHttpUrl,
  matchCatalogIngredient,
  parseIngredientLine,
  parseRecipeFromHtml,
} from '../src/server/urlImporter.js';
import { extractEurPriceFromHtml } from '../src/server/storeFetcher.js';
import { SEED_INGREDIENTS } from '../src/server/seedData.js';

describe('urlImporter SSRF & parsing', () => {
  it('blocks private, loopback, link-local, and Tailscale CGNAT IPs', () => {
    expect(isBlockedIp('127.0.0.1')).toBe(true);
    expect(isBlockedIp('10.0.0.5')).toBe(true);
    expect(isBlockedIp('192.168.1.20')).toBe(true);
    expect(isBlockedIp('172.16.0.1')).toBe(true);
    expect(isBlockedIp('169.254.169.254')).toBe(true);
    expect(isBlockedIp('100.115.141.96')).toBe(true);
    expect(isBlockedIp('::1')).toBe(true);
    expect(isBlockedIp('93.184.216.34')).toBe(false);
  });

  it('rejects non-http schemes and localhost URLs', async () => {
    await expect(assertSafePublicUrl('file:///etc/passwd')).rejects.toThrow();
    await expect(assertSafePublicUrl('http://localhost:3847/api/bootstrap')).rejects.toThrow();
    await expect(assertSafePublicUrl('http://192.168.1.23:8123')).rejects.toThrow();
    await expect(assertSafePublicUrl('https://home-server.tailf370b4.ts.net')).rejects.toThrow();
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
    // Novel ingredients must return null (never cross-match on partial/generic tokens)
    expect(matchCatalogIngredient('walnuts', SEED_INGREDIENTS)).toBeNull();
    expect(matchCatalogIngredient('ripe bananas', SEED_INGREDIENTS)).toBeNull();
    expect(matchCatalogIngredient('raw prawns', SEED_INGREDIENTS)).toBeNull();
    expect(matchCatalogIngredient('caster sugar', SEED_INGREDIENTS)).toBeNull();
    expect(matchCatalogIngredient('lamb stock', SEED_INGREDIENTS)).toBeNull();
    expect(matchCatalogIngredient('buckwheat flour', SEED_INGREDIENTS)).toBeNull();
    expect(matchCatalogIngredient('cayenne pepper', SEED_INGREDIENTS)).toBeNull();
    expect(matchCatalogIngredient('tomato chutney', SEED_INGREDIENTS)).toBeNull();
    expect(matchCatalogIngredient('cream cheese', SEED_INGREDIENTS)).toBeNull();

    // Legitimate phrasings must still match accurately (including newly seeded staples)
    expect(matchCatalogIngredient('chicken breast', SEED_INGREDIENTS)?.id).toBe('chicken-breast');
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

    // Stop-word-prefixed and "sweet"-named catalog entries still resolve accurately
    expect(matchCatalogIngredient('orange', SEED_INGREDIENTS)?.id).toBe('orange');
    expect(matchCatalogIngredient('sweet orange', SEED_INGREDIENTS)?.id).toBe('orange');
    expect(matchCatalogIngredient('sweet oranges', SEED_INGREDIENTS)?.id).toBe('orange');
    expect(matchCatalogIngredient('basil', SEED_INGREDIENTS)?.id).toBe('basil');
    expect(matchCatalogIngredient('fresh basil', SEED_INGREDIENTS)?.id).toBe('basil');
    expect(matchCatalogIngredient('fresh sweet basil', SEED_INGREDIENTS)?.id).toBe('basil');

    // Without sweet-potato in the catalog, "sweet potato" must not fall back to regular potatoes
    const onlyRegularPotatoes = SEED_INGREDIENTS.filter((item) => item.id !== 'sweet-potato');
    expect(matchCatalogIngredient('sweet potato', onlyRegularPotatoes)).toBeNull();

    // End-to-end URL import preserves both sweet potato and regular potato without dropping or duplicating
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
      extractRecipeImageUrl('http://127.0.0.1:8123/secret.png', 'https://example.com/r')
    ).toBeUndefined();
    expect(
      extractRecipeImageUrl('http://192.168.1.1/action', 'https://example.com/r')
    ).toBeUndefined();
    expect(
      extractRecipeImageUrl('https://home-server.tailf370b4.ts.net/img.jpg', 'https://example.com/r')
    ).toBeUndefined();
    expect(
      extractRecipeImageUrl('http://localhost:3847/api/health', 'https://example.com/r')
    ).toBeUndefined();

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
