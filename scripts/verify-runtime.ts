import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/server/app.js';
import { MiseDb } from '../src/server/db.js';
import { buildCfeTable } from '../src/shared/cfe.js';
import type { MealPlan, Recipe, ShoppingListSummary } from '../src/shared/types.js';

async function reserveEphemeralPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.unref();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const addr = probe.address() as AddressInfo;
      const freePort = addr.port;
      probe.close((err) => (err ? reject(err) : resolve(freePort)));
    });
  });
}

async function verifyScrubbedEnvBoot(tmpDir: string): Promise<string> {
  const projectRoot = path.resolve(import.meta.dirname, '..');
  const tsxCli = path.resolve(projectRoot, 'node_modules/tsx/dist/cli.mjs');
  const serverEntry = path.resolve(projectRoot, 'src/server/index.ts');
  const childPort = await reserveEphemeralPort();
  const childDbPath = path.join(tmpDir, 'scrubbed-env.db');
  const scrubbedEnv: Record<string, string> = {
    PATH: process.env.PATH ?? '',
    HOME: tmpDir,
    NODE_ENV: 'production',
    HOST: '127.0.0.1',
    PORT: String(childPort),
    MISE_DB_PATH: childDbPath,
  };
  const child = spawn(process.execPath, [tsxCli, serverEntry], {
    cwd: projectRoot,
    env: scrubbedEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf8');
  });

  try {
    const targetUrl = `http://127.0.0.1:${childPort}/api/bootstrap`;
    const deadline = Date.now() + 10000;
    let payload: { stores: Array<{ id: string }>; recipes: Recipe[] } | null = null;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) {
        throw new Error(`Child server exited early (${child.exitCode}): ${stderr.trim()}`);
      }
      try {
        const res = await fetch(targetUrl, { signal: AbortSignal.timeout(1000) });
        if (res.status === 200) {
          payload = (await res.json()) as { stores: Array<{ id: string }>; recipes: Recipe[] };
          break;
        }
      } catch {
        await delay(100);
      }
    }
    assert.ok(payload, `Scrubbed-env server did not respond 200 within 10s. ${stderr.trim()}`);
    assert.ok(payload.stores.length >= 5, 'Expected >= 5 seeded stores on zero-key boot');
    assert.ok(payload.recipes.length >= 20, 'Expected >= 20 seeded recipes on zero-key boot');
    return `zero-key boot on :${childPort} (${payload.recipes.length} recipes, ${payload.stores.length} stores)`;
  } finally {
    if (child.exitCode === null) {
      const exitPromise = new Promise<void>((resolve) => {
        child.once('exit', () => resolve());
      });
      child.kill('SIGTERM');
      const ac = new AbortController();
      await Promise.race([
        exitPromise.then(() => ac.abort()),
        delay(3000, undefined, { signal: ac.signal })
          .then(() => {
            if (child.exitCode === null) child.kill('SIGKILL');
          })
          .catch(() => undefined),
      ]);
    }
  }
}

interface CheckResult {
  name: string;
  ok: boolean;
  detail: string;
}

async function runCheck(
  results: CheckResult[],
  name: string,
  fn: () => Promise<string>
): Promise<void> {
  try {
    const detail = await fn();
    results.push({ name, ok: true, detail });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    results.push({ name, ok: false, detail });
  }
}

export async function verifyMealSwap(baseUrl: string, weekStart: string): Promise<string> {
  assert.ok(weekStart, 'Missing weekStart for meal-swap check');
  const encodedWeekStart = encodeURIComponent(weekStart);

  const candidatesRes = await fetch(
    `${baseUrl}/api/plans/${encodedWeekStart}/swap-candidates/0`
  );
  assert.equal(candidatesRes.status, 200);
  const candidatesPayload = (await candidatesRes.json()) as {
    candidates?: Array<{ recipe?: { id?: string } }>;
  };
  const candidates = Array.isArray(candidatesPayload.candidates)
    ? candidatesPayload.candidates
    : [];
  assert.ok(
    candidates.length > 0,
    `No eligible swap candidates returned for week ${weekStart} day 0`
  );
  const candidateId = candidates[0]?.recipe?.id ?? '';
  assert.ok(
    candidateId,
    `First eligible swap candidate for week ${weekStart} day 0 is missing recipe.id`
  );

  const res = await fetch(`${baseUrl}/api/plans/${encodedWeekStart}/swap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dayIndex: 0, recipeId: candidateId }),
  });
  assert.equal(res.status, 200);
  const swapped = (await res.json()) as {
    plan: MealPlan;
    shoppingList: ShoppingListSummary;
  };
  const swappedDay0 = swapped.plan.days.find((d) => d.dayIndex === 0);
  assert.equal(
    swappedDay0?.recipeId,
    candidateId,
    `Swap response day 0 recipeId mismatch (expected ${candidateId}, got ${swappedDay0?.recipeId ?? 'missing'})`
  );

  const bootstrapRes = await fetch(`${baseUrl}/api/bootstrap`);
  assert.equal(bootstrapRes.status, 200);
  const bootstrapData = (await bootstrapRes.json()) as { plans: MealPlan[] };
  const persistedPlan = bootstrapData.plans.find((p) => p.weekStart === weekStart);
  const persistedDay0 = persistedPlan?.days.find((d) => d.dayIndex === 0);
  assert.equal(
    persistedDay0?.recipeId,
    candidateId,
    `Persisted plan day 0 recipeId mismatch (expected ${candidateId}, got ${persistedDay0?.recipeId ?? 'missing'})`
  );

  const freshRes = await fetch(`${baseUrl}/api/shopping-list/${encodedWeekStart}`);
  assert.equal(freshRes.status, 200);
  const fresh = (await freshRes.json()) as ShoppingListSummary;
  assert.ok(fresh.totalCount > 0, 'Expected non-empty shopping list after meal swap');
  assert.deepEqual(
    swapped.shoppingList.items.map((i) => i.key),
    fresh.items.map((i) => i.key)
  );
  return `day 0 swapped to ${candidateId}, ${fresh.totalCount} items in sync`;
}

async function main(): Promise<void> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-runtime-verify-'));
  const dbPath = path.join(tmpDir, 'mise.db');
  const db = new MiseDb(dbPath);
  const app = createApp(db);
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const results: CheckResult[] = [];

  try {
    let currentWeek = '';
    let firstRecipe: Recipe | null = null;

    await runCheck(results, 'Scrubbed-env zero-key child boot', async () =>
      verifyScrubbedEnvBoot(tmpDir)
    );

    await runCheck(results, 'Bootstrap API & seeded data', async () => {
      const res = await fetch(`${baseUrl}/api/bootstrap`);
      assert.equal(res.status, 200);
      const data = (await res.json()) as {
        stores: Array<{ id: string }>;
        recipes: Recipe[];
        currentWeek: string;
      };
      assert.ok(data.stores.length >= 5, 'Expected >= 5 Irish stores');
      assert.ok(data.recipes.length >= 20, 'Expected >= 20 seeded recipes');
      assert.match(data.currentWeek, /^\d{4}-\d{2}-\d{2}$/);
      currentWeek = data.currentWeek;
      firstRecipe = data.recipes[0] ?? null;
      return `${data.recipes.length} recipes, ${data.stores.length} stores, week ${currentWeek}`;
    });

    await runCheck(results, 'Settings update with budget & allergen guardrails', async () => {
      const res = await fetch(`${baseUrl}/api/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          weeklyBudgetEur: 85,
          blockedAllergens: ['peanuts'],
          selectedStoreId: 'dunnes',
        }),
      });
      assert.equal(res.status, 200);
      const data = (await res.json()) as {
        weeklyBudgetEur: number;
        blockedAllergens: string[];
      };
      assert.equal(data.weeklyBudgetEur, 85);
      assert.deepEqual(data.blockedAllergens, ['peanuts']);
      return 'budget=€85, blockedAllergens=[peanuts]';
    });

    await runCheck(results, '7-day meal plan generation & allergen/budget check', async () => {
      const res = await fetch(`${baseUrl}/api/plans/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ weekStart: currentWeek }),
      });
      assert.equal(res.status, 200);
      const data = (await res.json()) as {
        plan: { days: Array<{ dayIndex: number; recipeId: string }> };
        totalCostEur: number;
        shoppingList: ShoppingListSummary;
      };
      assert.equal(data.plan.days.length, 7);
      assert.ok(data.totalCostEur <= 85.01, `Exceeded budget cap: €${data.totalCostEur}`);
      assert.ok(data.shoppingList.totalCount > 0, 'Expected non-empty shopping list');
      return `7 days, €${data.totalCostEur.toFixed(2)}/€85.00, ${data.shoppingList.totalCount} grocery items`;
    });

    await runCheck(results, 'Meal swap refreshes shopping list atomically', async () =>
      verifyMealSwap(baseUrl, currentWeek)
    );

    await runCheck(results, 'Cooking for Engineers table preserves recipe fidelity', async () => {
      assert.ok(firstRecipe, 'Missing recipe');
      const table = buildCfeTable(firstRecipe, 4);
      assert.equal(table.rows.length, firstRecipe.ingredients.length);
      assert.ok(table.stages.length > 0);
      return `${table.rows.length} ingredients across ${table.stages.length} stages`;
    });

    await runCheck(results, 'URL importer blocks private/loopback SSRF target', async () => {
      const res = await fetch(`${baseUrl}/api/recipes/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'http://127.0.0.1:3847/api/bootstrap' }),
      });
      assert.equal(res.status, 400);
      return 'HTTP 400 rejected loopback URL';
    });

    await runCheck(results, 'Built client bundle check', async () => {
      const indexPath = path.resolve(import.meta.dirname, '../dist/client/index.html');
      if (!fs.existsSync(indexPath)) {
        return 'dist/client not built yet (run npm run build to verify static bundle)';
      }
      const html = fs.readFileSync(indexPath, 'utf8');
      assert.ok(html.includes('<div id="root">'), 'Missing #root mount in dist/client/index.html');
      return 'dist/client/index.html verified';
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  for (const row of results) {
    const badge = row.ok ? 'PASS' : 'FAIL';
    console.log(`[${badge}] ${row.name} — ${row.detail}`);
  }

  const failed = results.filter((r) => !r.ok);
  if (failed.length > 0) {
    console.error(`\nRuntime verification failed (${failed.length}/${results.length} checks).`);
    process.exit(1);
  }
  console.log(`\nRuntime verification passed (${results.length}/${results.length} checks).`);
}

function isDirectEntrypoint(): boolean {
  const entry = process.argv[1];
  if (!entry || !fs.existsSync(entry)) return false;
  return fs.realpathSync(entry) === fs.realpathSync(fileURLToPath(import.meta.url));
}

if (isDirectEntrypoint()) {
  void main();
}
