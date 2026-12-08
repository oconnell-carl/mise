import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MiseDb } from '../src/server/db.js';
import { createApp } from '../src/server/app.js';

function collectTsxFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsxFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.tsx')) {
      results.push(full);
    }
  }
  return results;
}

describe('Client image safety invariants', () => {
  it('sanitizes every <img> tag with safeExternalUrl and sets referrerPolicy="no-referrer"', () => {
    const clientRoot = path.resolve(import.meta.dirname, '../src/client');
    const files = collectTsxFiles(clientRoot);
    const violations: string[] = [];

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      const imgTags = content.match(/<img\b[\s\S]*?\/>/g);
      if (!imgTags) continue;

      const rel = path.relative(path.resolve(import.meta.dirname, '..'), file);
      if (!content.includes('safeExternalUrl')) {
        violations.push(
          `${rel}: renders <img> without importing/using safeExternalUrl (validate image URLs before rendering)`
        );
      }

      for (const tag of imgTags) {
        if (!/referrerPolicy\s*=\s*["']no-referrer["']/.test(tag)) {
          violations.push(
            `${rel}: <img> is missing referrerPolicy="no-referrer" (required on all external/recipe images)`
          );
        }
        if (/src\s*=\s*\{\s*[a-zA-Z0-9_?]+\.imageUrl\s*\}/.test(tag)) {
          violations.push(
            `${rel}: <img> passes raw *.imageUrl directly to src={...}; wrap with safeExternalUrl(...) first`
          );
        }
      }
    }

    expect(violations).toEqual([]);
  });
});

describe('Plan mutation shopping-list freshness invariants', () => {
  let tmpDir: string;
  let db: MiseDb;
  let server: ReturnType<ReturnType<typeof createApp>['listen']>;
  let baseUrl: string;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-invariants-'));
    db = new MiseDb(path.join(tmpDir, 'mise.db'));
    const app = createApp(db);
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('PUT /api/plans/:weekStart and POST /api/plans/:weekStart/swap return updated shoppingList and prune stale checked keys', async () => {
    const bootRes = await fetch(`${baseUrl}/api/bootstrap`);
    const boot = (await bootRes.json()) as {
      currentWeek: string;
      recipes: Array<{ id: string }>;
      metricsByRecipeId: Record<string, { totalCostEur: number }>;
    };

    const cheapest = [...boot.recipes].sort(
      (a, b) =>
        (boot.metricsByRecipeId[a.id]?.totalCostEur ?? 999) -
        (boot.metricsByRecipeId[b.id]?.totalCostEur ?? 999)
    );
    expect(cheapest.length).toBeGreaterThanOrEqual(15);

    const weekA = cheapest.slice(0, 7).map((r, dayIndex) => ({
      dayIndex,
      recipeId: r.id,
      servings: 4,
      locked: false,
    }));

    const putARes = await fetch(`${baseUrl}/api/plans/${boot.currentWeek}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ days: weekA }),
    });
    expect(putARes.status).toBe(200);
    const putA = (await putARes.json()) as {
      shoppingList: { items: Array<{ key: string }>; checkedCount: number };
    };
    expect(putA.shoppingList.items.length).toBeGreaterThan(0);

    for (const item of putA.shoppingList.items) {
      await fetch(`${baseUrl}/api/shopping-list/${boot.currentWeek}/check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemKey: item.key, checked: true }),
      });
    }
    await fetch(`${baseUrl}/api/shopping-list/${boot.currentWeek}/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ itemKey: 'stale-nonexistent-item', checked: true }),
    });

    const weekB = cheapest.slice(7, 14).map((r, dayIndex) => ({
      dayIndex,
      recipeId: r.id,
      servings: 4,
      locked: false,
    }));
    const putBRes = await fetch(`${baseUrl}/api/plans/${boot.currentWeek}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ days: weekB }),
    });
    expect(putBRes.status).toBe(200);
    const putB = (await putBRes.json()) as {
      shoppingList: { items: Array<{ key: string; checked: boolean }>; checkedCount: number };
    };
    const bKeys = new Set(putB.shoppingList.items.map((i) => i.key));
    expect(bKeys.has('stale-nonexistent-item')).toBe(false);
    expect(putB.shoppingList.checkedCount).toBe(
      putB.shoppingList.items.filter((i) => i.checked).length
    );

    const swapRes = await fetch(`${baseUrl}/api/plans/${boot.currentWeek}/swap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dayIndex: 0, recipeId: cheapest[14]!.id }),
    });
    expect(swapRes.status).toBe(200);
    const swapData = (await swapRes.json()) as {
      shoppingList: { items: Array<{ key: string }> };
    };
    const getShopRes = await fetch(`${baseUrl}/api/shopping-list/${boot.currentWeek}`);
    const getShop = (await getShopRes.json()) as { items: Array<{ key: string }> };
    expect(swapData.shoppingList.items.map((i) => i.key)).toEqual(getShop.items.map((i) => i.key));
  });
});

function collectSourceFiles(dirs: string[]): string[] {
  const results: string[] = [];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        results.push(...collectSourceFiles([full]));
      } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
        results.push(full);
      }
    }
  }
  return results;
}

describe('Lint and type suppression ban invariants', () => {
  it('forbids ESLint and TypeScript suppression directives across src/, tests/, and scripts/', () => {
    const repoRoot = path.resolve(import.meta.dirname, '..');
    const files = collectSourceFiles([
      path.join(repoRoot, 'src'),
      path.join(repoRoot, 'tests'),
      path.join(repoRoot, 'scripts'),
    ]);
    const bannedPatterns = [
      new RegExp(['eslint', 'disable'].join('-')),
      new RegExp(['@ts', 'ignore'].join('-')),
      new RegExp(['@ts', 'expect', 'error'].join('-')),
      new RegExp(['@ts', 'nocheck'].join('-')),
    ];
    const violations: string[] = [];

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      const rel = path.relative(repoRoot, file);
      for (const pattern of bannedPatterns) {
        if (pattern.test(content)) {
          violations.push(`${rel}: contains banned suppression matching ${pattern.source}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
