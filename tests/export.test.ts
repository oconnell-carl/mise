import { describe, expect, it } from 'vitest';
import { aggregateShoppingList, priceKey } from '../src/shared/calculations.js';
import {
  escapeMdCell,
  formatCfeTableHtml,
  formatCfeTableMarkdown,
  formatShoppingListCsv,
  formatShoppingListHtml,
  formatShoppingListMarkdown,
  slugifyFilename,
} from '../src/shared/export.js';
import type { Recipe } from '../src/shared/types.js';
import { buildSeedRecipes, buildSeedStorePrices, SEED_INGREDIENTS } from '../src/server/seedData.js';

const nowIso = '2026-12-07T00:00:00.000Z';
const recipes = buildSeedRecipes(nowIso);
const prices = buildSeedStorePrices(nowIso);
const catalogMap = new Map(SEED_INGREDIENTS.map((i) => [i.id, i]));
const priceMap = new Map(prices.map((p) => [priceKey(p.storeId, p.ingredientId), p]));
const recipesMap = new Map(recipes.map((r) => [r.id, r]));

describe('export formatters', () => {
  const sampleDays = [
    { dayIndex: 0, recipeId: 'babish-aglio-e-olio', servings: 4, locked: false },
    { dayIndex: 1, recipeId: 'tuscan-chicken-pasta', servings: 4, locked: false },
  ];
  const summary = aggregateShoppingList(
    '2026-12-07',
    sampleDays,
    recipesMap,
    'dunnes',
    catalogMap,
    priceMap,
    new Set(['spaghetti::g'])
  );

  it('slugifies filenames cleanly', () => {
    expect(slugifyFilename('One-Pot Greek Lemon Chicken & Orzo')).toBe(
      'one-pot-greek-lemon-chicken-orzo'
    );
    expect(slugifyFilename('Crème Brûlée')).toBe('creme-brulee');
  });

  it('exports shopping list as Markdown, CSV, and printable HTML', () => {
    const md = formatShoppingListMarkdown(summary, 'Dunnes Stores', true);
    expect(md).toContain('# Grocery List — Dunnes Stores');
    expect(md).toContain('## Pantry & Tins');
    expect(md).toContain('- [x] **Spaghetti**');

    const csv = formatShoppingListCsv(summary, 'Dunnes Stores', true);
    const lines = csv.trim().split('\n');
    expect(lines[0]).toBe(
      'Store,Week,Aisle,Item,Brand,Quantity,Meal Need,Cost (EUR),Price Source,Recipes,Checked'
    );
    expect(lines.length).toBe(summary.items.length + 1);
    expect(csv).toContain('Dunnes Stores');

    const html = formatShoppingListHtml(summary, 'Dunnes Stores', true);
    expect(html).toContain('<!doctype html>');
    expect(html).toContain('Grocery List — Dunnes Stores');
    expect(html).toContain('Spaghetti');
    expect(html).not.toContain('Unpriced');
  });

  it('marks unpriced and legacy €0 items explicitly across Markdown, CSV, and printable HTML exports', () => {
    const partialPriceMap = new Map(priceMap);
    const chickenKey = priceKey('dunnes', 'chicken-breast');
    partialPriceMap.set(chickenKey, { ...partialPriceMap.get(chickenKey)!, priceEur: 0 });

    const partialSummary = aggregateShoppingList(
      '2026-12-07',
      sampleDays,
      recipesMap,
      'dunnes',
      catalogMap,
      partialPriceMap
    );

    const md = formatShoppingListMarkdown(partialSummary, 'Dunnes Stores', true);
    expect(md).toContain('excludes 1 unpriced');
    expect(md).toContain('1 item has no Dunnes Stores price yet and is excluded from the total');
    expect(md).toContain('· Unpriced');
    expect(md).not.toContain('· €0.00');

    const csv = formatShoppingListCsv(partialSummary, 'Dunnes Stores', true);
    const chickenRow = csv.split('\n').find((line) => line.includes('Chicken breast')) ?? '';
    expect(chickenRow).toContain(',,unpriced,');
    expect(chickenRow).not.toContain(',0.00,');

    const html = formatShoppingListHtml(partialSummary, 'Dunnes Stores', true);
    expect(html).toContain('excludes 1 unpriced');
    expect(html).toContain('1 item has no Dunnes Stores price yet.');
    expect(html).toContain('class="price unpriced">Unpriced</td>');
    expect(html).not.toContain('>€0.00</td>');
  });

  it('exports recipe engineer table as Markdown and Cookalong-style standalone HTML', () => {
    const aglio = recipesMap.get('babish-aglio-e-olio')!;
    const md = formatCfeTableMarkdown(aglio, 2);
    expect(md).toContain('# Pasta Aglio e Olio');
    expect(md).toContain('**Serves:** 2');
    expect(md).toContain('**200 g** Spaghetti');
    expect(md).not.toContain('7.1 oz');

    const mdWithConv = formatCfeTableMarkdown(aglio, 2, { showConversions: true });
    expect(mdWithConv).toContain('**200 g** (7.1 oz) Spaghetti');

    const html = formatCfeTableHtml(aglio, 4);
    expect(html).toContain('<!doctype html>');
    expect(html).toContain('table class="recipe-table"');
    expect(html).toContain('rowspan="6"');
    expect(html).toContain('colspan="3"');
    expect(html).toContain('<strong>400 g</strong>');
    expect(html).toContain('<span class="ing-name">Spaghetti</span>');
    expect(html).toContain('class="step-title"');
    expect(html).toContain('step-cell is-final');
    expect(html).not.toContain('<span class="qty-conv">');
    expect(html).not.toContain('data-ink-saver="true"');

    const htmlOptions = formatCfeTableHtml(aglio, 4, {
      showConversions: true,
      inkSaver: true,
      storeSummary: 'Dunnes Stores · €1.25/serving',
      safeSourceUrl: 'https://example.com/aglio',
    });
    expect(htmlOptions).toContain('data-ink-saver="true"');
    expect(htmlOptions).toContain('<span class="qty-conv">14.1 oz</span>');
    expect(htmlOptions).toContain('Dunnes Stores · €1.25/serving');
    expect(htmlOptions).toContain('href="https://example.com/aglio"');
    expect(htmlOptions).toContain('rel="noopener noreferrer"');

    const htmlUnsafe = formatCfeTableHtml(aglio, 4, {
      safeSourceUrl: 'javascript:alert(1)',
    });
    expect(htmlUnsafe).not.toContain('javascript:');

    const htmlUserinfo = formatCfeTableHtml(aglio, 4, {
      safeSourceUrl: 'https://chef:secret@example.com/aglio',
    });
    expect(htmlUserinfo).toContain('href="https://example.com/aglio"');
    expect(htmlUserinfo).not.toContain('chef:secret');

    for (const blockedSource of [
      'http://127.0.0.1:8080/aglio',
      'http://localhost:3847/aglio',
      'https://node.example.ts.net/aglio',
      'http://[::ffff:7f00:1]/aglio',
      '/api/recipe-images/aglio.jpg',
    ]) {
      const htmlBlocked = formatCfeTableHtml(aglio, 4, {
        safeSourceUrl: blockedSource,
      });
      expect(htmlBlocked, `expected ${blockedSource} to be omitted`).not.toContain('Source: <a ');
    }

    const htmlPublicMappedV6 = formatCfeTableHtml(aglio, 4, {
      safeSourceUrl: 'https://[::ffff:198.51.100.1]/aglio',
    });
    expect(htmlPublicMappedV6).toContain('href="https://[::ffff:c633:6401]/aglio"');
  });

  it('escapes Markdown link, image, autolink, backslash, pipe, and newline syntax in escapeMdCell', () => {
    expect(escapeMdCell('[Click me](https://evil.example)')).toBe(
      '\\[Click me\\](https://evil.example)'
    );
    expect(escapeMdCell('![Track](https://evil.example/px.png)')).toBe(
      '\\!\\[Track\\](https://evil.example/px.png)'
    );
    expect(escapeMdCell('\\[Bypass](https://evil.example)')).toBe(
      '\\\\\\[Bypass\\](https://evil.example)'
    );
    expect(escapeMdCell('\\![Bypass](https://evil.example/px.png)')).toBe(
      '\\\\\\!\\[Bypass\\](https://evil.example/px.png)'
    );
    expect(escapeMdCell('Col A | Col B\r\nNext\nLine')).toBe('Col A \\| Col B Next Line');
    expect(escapeMdCell('<https://evil.example> <img src="x">')).toBe(
      '\\<https://evil.example\\> \\<img src="x"\\>'
    );
    expect(escapeMdCell('Serve hot! (about 10 min)')).toBe('Serve hot! (about 10 min)');
  });

  it('neutralizes untrusted Markdown links/images in CFE export while preserving table structure and YouTube timestamps', () => {
    const untrustedRecipe: Recipe = {
      id: 'imported-untrusted-md',
      title: 'Pasta [Click](https://evil.example) & ![Logo](https://evil.example/a.png)\n# Fake',
      description: 'Desc ![Pixel](https://evil.example/px.gif)\n[Phish](https://evil.example)',
      servings: 2,
      prepMin: 5,
      cookMin: 15,
      cuisine: 'Italian [Promo](https://evil.example)',
      sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      isFavorite: false,
      dietaryTags: [],
      appliances: ['hob'],
      ingredients: [
        {
          id: 'ing-1',
          ingredientId: 'spaghetti',
          name: 'Spaghetti [Brand](https://evil.example) | Fresh',
          quantity: 200,
          unit: 'g',
          prepNote: '![Badge](https://evil.example/b.png) broken',
          orderIndex: 0,
        },
        {
          id: 'ing-2',
          ingredientId: 'garlic',
          name: 'Garlic',
          quantity: 2,
          unit: 'clove',
          orderIndex: 1,
        },
      ],
      steps: [
        {
          id: 'step-prep',
          stageIndex: 0,
          stageLabel: 'Prep',
          instruction: 'Preheat ![Ad](https://evil.example/ad.png) and read [guide](https://evil.example)',
          ingredientIds: [],
          videoTimestampSec: 15,
        },
        {
          id: 'step-cook',
          stageIndex: 1,
          stageLabel: 'Cook | [Stage](https://evil.example)',
          instruction:
            'Boil \\[link](https://evil.example) and ![img](https://evil.example/i.png) | stir\nwell',
          ingredientIds: ['ing-1', 'ing-2'],
          durationMin: 10,
          videoTimestampSec: 65,
        },
        {
          id: 'step-extra',
          stageIndex: 2,
          stageLabel: 'Serve [Note](https://evil.example)',
          instruction: 'Garnish ![Pic](https://evil.example/p.png) immediately!',
          ingredientIds: ['ing-missing'],
        },
      ],
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const md = formatCfeTableMarkdown(untrustedRecipe, 2);

    expect(md).toContain(
      '# Pasta \\[Click\\](https://evil.example) & \\!\\[Logo\\](https://evil.example/a.png) # Fake'
    );
    expect(md).toContain(
      '> Desc \\!\\[Pixel\\](https://evil.example/px.gif) \\[Phish\\](https://evil.example)'
    );
    expect(md).toContain('**Cuisine:** Italian \\[Promo\\](https://evil.example)');
    expect(md).toContain(
      '- Preheat \\!\\[Ad\\](https://evil.example/ad.png) and read \\[guide\\](https://evil.example) ([0:15](https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=15s))'
    );
    expect(md).toContain('[1:05](https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=65s)');
    expect(md).toContain(
      '- **Serve \\[Note\\](https://evil.example):** Garnish \\!\\[Pic\\](https://evil.example/p.png) immediately!'
    );

    const withoutTrustedTimestamps = md.replace(
      /\(\[\d+:\d{2}\]\(https:\/\/www\.youtube\.com\/watch\?v=dQw4w9WgXcQ&t=\d+s\)\)/g,
      ''
    );
    expect(withoutTrustedTimestamps).not.toMatch(/(?<!\\)!?\[[^\]]*\]\([^)]*\)/);
    expect(withoutTrustedTimestamps).not.toMatch(/\n# Fake/);

    const tableLines = md.split('\n').filter((line) => line.startsWith('|'));
    expect(tableLines).toHaveLength(4);
    for (const line of tableLines) {
      const unescapedPipes = line.match(/(?<!\\)\|/g) ?? [];
      expect(unescapedPipes).toHaveLength(5);
    }
    expect(tableLines[0]).toContain('Cook \\| \\[Stage\\](https://evil.example)');
    expect(tableLines[2]).toContain('Spaghetti \\[Brand\\](https://evil.example) \\| Fresh');
    expect(tableLines[2]).toContain('Boil \\\\\\[link\\](https://evil.example)');
    expect(tableLines[3]).toContain('| ↑ |');
  });

  it('escapes untrusted Markdown links/images in shopping list Markdown exports', () => {
    const customSummary = {
      ...summary,
      byAisle: {
        ...summary.byAisle,
        Other: [
          {
            key: 'custom-oil::ml',
            ingredientId: 'custom-oil',
            name: 'Truffle [Buy](https://evil.example) ![Pic](https://evil.example/x.png)',
            aisle: 'Other' as const,
            totalBaseQty: 50,
            baseUnit: 'ml' as const,
            displayQty: '50 ml',
            packsNeeded: 1,
            packSize: 50,
            packUnit: 'ml' as const,
            packPriceEur: 0,
            estimatedCostEur: 0,
            proportionalCostEur: 0,
            priceSource: 'local' as const,
            priceMissing: true,
            checked: false,
            sourceRecipes: ['Imported [Dish](https://evil.example)'],
          },
        ],
      },
    };

    const md = formatShoppingListMarkdown(customSummary, 'Dunnes Stores', true);
    expect(md).toContain(
      '**Truffle \\[Buy\\](https://evil.example) \\!\\[Pic\\](https://evil.example/x.png)**'
    );
    expect(md).toContain('_Imported \\[Dish\\](https://evil.example)_');
    expect(md).not.toMatch(/(?<!\\)!?\[[^\]]*\]\([^)]*\)/);
  });
});
