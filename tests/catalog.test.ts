import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { calculateRecipeMetrics, priceKey } from '../src/shared/calculations.js';
import { buildCfeTable } from '../src/shared/cfe.js';
import { IRISH_STORES, type Recipe } from '../src/shared/types.js';
import { CURRENT_SCHEMA_VERSION, MiseDb } from '../src/server/db.js';
import {
  buildSeedRecipeImageUrl,
  buildSeedRecipes,
  buildSeedStorePrices,
  buildV5SeedRecipes,
  SEED_INGREDIENTS,
  SEED_RECIPE_IMAGES,
} from '../src/server/seedData.js';

const ASSETS_DIR = path.resolve(import.meta.dirname, '../src/server/assets/recipes');

function readJpegDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 9 < buf.length) {
    if (buf[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buf[offset + 1]!;
    offset += 2;
    if (marker === 0xd9 || marker === 0xda) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    const segmentLength = buf.readUInt16BE(offset);
    if (segmentLength < 2 || offset + segmentLength > buf.length) break;
    if (
      marker === 0xc0 ||
      marker === 0xc1 ||
      marker === 0xc2 ||
      marker === 0xc3
    ) {
      const height = buf.readUInt16BE(offset + 3);
      const width = buf.readUInt16BE(offset + 5);
      return { width, height };
    }
    offset += segmentLength;
  }
  return null;
}

describe('expanded recipe catalog', () => {
  const nowIso = '2026-12-07T00:00:00.000Z';
  const recipes = buildSeedRecipes(nowIso);
  const prices = buildSeedStorePrices(nowIso);
  const catalogMap = new Map(SEED_INGREDIENTS.map((i) => [i.id, i]));
  const priceMap = new Map(prices.map((p) => [priceKey(p.storeId, p.ingredientId), p]));

  it('contains at least 160 unique seeded recipes spanning top TV/social chefs, recipe sites, and Mise Classics', () => {
    expect(recipes.length).toBeGreaterThanOrEqual(160);

    const uniqueIds = new Set(recipes.map((r) => r.id));
    expect(uniqueIds.size).toBe(recipes.length);

    const bySource = new Map<string, number>();
    for (const r of recipes) {
      expect(r.cuisine, `recipe ${r.id} missing cuisine`).toBeTruthy();
      expect(r.inspiredBy, `recipe ${r.id} missing inspiredBy`).toBeTruthy();
      bySource.set(r.inspiredBy!, (bySource.get(r.inspiredBy!) ?? 0) + 1);
    }

    const expectedMinimums: ReadonlyArray<readonly [string, number]> = [
      ['Binging with Babish', 14],
      ['Joshua Weissman', 14],
      ['Bon Appétit', 14],
      ['Mise Classics', 18],
      ['Gordon Ramsay', 8],
      ['Jamie Oliver', 8],
      ['J. Kenji López-Alt', 8],
      ['Ethan Chlebowski', 7],
      ['Andy Cooks', 7],
      ['Mob', 7],
      ['Yotam Ottolenghi', 7],
      ['Serious Eats', 8],
      ['NYT Cooking', 8],
      ['RecipeTin Eats', 8],
      ['BBC Good Food', 8],
      ['Budget Bytes', 8],
    ];
    for (const [source, minCount] of expectedMinimums) {
      expect(bySource.get(source) ?? 0, `source ${source} count`).toBeGreaterThanOrEqual(minCount);
    }
  });

  it('has every ingredient in SEED_INGREDIENTS and zero missing prices across all 5 Irish supermarkets', () => {
    for (const ing of SEED_INGREDIENTS) {
      for (const store of IRISH_STORES) {
        const price = priceMap.get(priceKey(store.id, ing.id));
        expect(price, `missing store price for ${store.id}:${ing.id}`).toBeDefined();
        expect(price!.priceEur).toBeGreaterThan(0);
        expect(price!.packSize).toBeGreaterThan(0);
      }
    }

    for (const recipe of recipes) {
      expect(recipe.ingredients.length, `recipe ${recipe.id} has no ingredients`).toBeGreaterThan(0);
      for (const ri of recipe.ingredients) {
        expect(
          catalogMap.has(ri.ingredientId),
          `recipe ${recipe.id} references unknown ingredientId ${ri.ingredientId}`
        ).toBe(true);
      }

      for (const store of IRISH_STORES) {
        const metrics = calculateRecipeMetrics(recipe, recipe.servings, store.id, catalogMap, priceMap);
        expect(
          metrics.missingPriceIngredientIds,
          `recipe ${recipe.id} missing prices at ${store.id}`
        ).toEqual([]);
        expect(metrics.costPerServingEur).toBeGreaterThan(0.3);
        expect(metrics.nutritionPerServing.kcal).toBeGreaterThan(100);
      }
    }
  });

  it('maintains dietaryTag and allergen consistency on every seeded recipe', () => {
    for (const recipe of recipes) {
      const metrics = calculateRecipeMetrics(recipe, recipe.servings, 'tesco-ie', catalogMap, priceMap);
      if (recipe.dietaryTags.includes('gluten-free')) {
        expect(metrics.allergens, `${recipe.id} tagged gluten-free but has gluten`).not.toContain('gluten');
      }
      if (recipe.dietaryTags.includes('dairy-free')) {
        expect(metrics.allergens, `${recipe.id} tagged dairy-free but has dairy`).not.toContain('dairy');
      }
      if (recipe.dietaryTags.includes('vegan')) {
        expect(metrics.allergens, `${recipe.id} tagged vegan but has dairy`).not.toContain('dairy');
        expect(metrics.allergens, `${recipe.id} tagged vegan but has eggs`).not.toContain('eggs');
      }
    }
  });

  it('builds a valid Cooking for Engineers table with zero dropped ingredients or unlinked steps for every recipe', () => {
    for (const recipe of recipes) {
      const table = buildCfeTable(recipe);
      expect(table.rows.length, `${recipe.id} CFE row count mismatch`).toBe(recipe.ingredients.length);
      expect(table.unlinkedSteps, `${recipe.id} has unlinked CFE steps`).toEqual([]);
      expect(table.stages.length, `${recipe.id} has no CFE stages`).toBeGreaterThan(0);

      const usedInSteps = new Set(recipe.steps.flatMap((s) => s.ingredientIds));
      for (const ing of recipe.ingredients) {
        expect(usedInSteps.has(ing.id), `${recipe.id} ingredient ${ing.id} (${ing.ingredientId}) never referenced in steps`).toBe(true);
      }
    }
  });

  it('bundles a crisp landscape JPEG hero photo (>= 800px wide) on disk for every seeded recipe', () => {
    const expectedFiles = new Set<string>();
    for (const recipe of recipes) {
      expect(recipe.imageUrl, `${recipe.id} missing imageUrl`).toBe(buildSeedRecipeImageUrl(recipe.id));
      expect(SEED_RECIPE_IMAGES[recipe.id]).toBe(recipe.imageUrl);

      const fileName = `${recipe.id}.jpg`;
      expectedFiles.add(fileName);
      const filePath = path.join(ASSETS_DIR, fileName);
      expect(fs.existsSync(filePath), `missing bundled image file ${filePath}`).toBe(true);

      const buf = fs.readFileSync(filePath);
      expect(buf.length, `bundled image too small: ${filePath}`).toBeGreaterThan(15_000);
      expect(buf[0]).toBe(0xff);
      expect(buf[1]).toBe(0xd8);
      expect(buf[2]).toBe(0xff);

      const dims = readJpegDimensions(buf);
      expect(dims, `failed to parse JPEG dimensions for ${filePath}`).not.toBeNull();
      expect(dims!.width, `image width < 800px for ${filePath}`).toBeGreaterThanOrEqual(800);
      expect(dims!.width, `image not landscape for ${filePath}`).toBeGreaterThan(dims!.height);
    }

    const diskFiles = fs.readdirSync(ASSETS_DIR).filter((f) => f.endsWith('.jpg'));
    expect(diskFiles.length).toBe(expectedFiles.size);
  });
});

const V3_ADDED_RECIPE_IDS = new Set([
  'irish-beef-and-stout-pie',
  'air-fryer-honey-garlic-chicken-thighs',
  'slow-cooker-pulled-pork-burrito-bowls',
  'mediterranean-halloumi-couscous-traybake',
  'babish-beef-stroganoff',
  'babish-lemon-garlic-butter-chicken',
  'babish-loaded-chorizo-potato-hash',
  'babish-roasted-tomato-basil-soup-cheddar-toasties',
  'weissman-chicken-tikka-masala',
  'weissman-spicy-pork-dan-dan-noodles',
  'weissman-crispy-tofu-katsu-curry',
  'weissman-steak-fajita-rice-bowls',
  'ba-creamy-white-bean-chorizo-skillet',
  'ba-ginger-garlic-chicken-rice-soup',
  'ba-harissa-roasted-sweet-potato-feta-bowls',
  'ba-creamy-mushroom-orzo-parmesan',
]);

function createCatalogTables(raw: DatabaseSync): void {
  raw.exec(`
    CREATE TABLE ingredients (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      aisle TEXT NOT NULL,
      base_unit TEXT NOT NULL,
      grams_per_piece REAL NOT NULL,
      nutrition_json TEXT NOT NULL,
      allergens_json TEXT NOT NULL
    );
    CREATE TABLE store_prices (
      store_id TEXT NOT NULL,
      ingredient_id TEXT NOT NULL,
      pack_size REAL NOT NULL,
      pack_unit TEXT NOT NULL,
      price_eur REAL NOT NULL,
      product_name TEXT NOT NULL,
      brand TEXT,
      sku TEXT,
      image_url TEXT,
      price_per_unit TEXT,
      nutrition_json TEXT,
      product_url TEXT,
      source TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (store_id, ingredient_id)
    );
    CREATE TABLE recipes (
      id TEXT PRIMARY KEY,
      data_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      data_json TEXT NOT NULL
    );
    CREATE TABLE meal_plans (
      week_start TEXT PRIMARY KEY,
      data_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE shopping_checks (
      week_start TEXT NOT NULL,
      item_key TEXT NOT NULL,
      checked INTEGER NOT NULL,
      PRIMARY KEY (week_start, item_key)
    );
  `);
}

describe('MiseDb idempotent catalog migrations', () => {
  it('upgrades an existing v1 database without overwriting live prices or user edits', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-migration-'));
    const dbPath = path.join(tmpDir, 'mise.db');

    try {
      const raw = new DatabaseSync(dbPath);
      createCatalogTables(raw);

      const chicken = SEED_INGREDIENTS.find((i) => i.id === 'chicken-breast')!;
      raw
        .prepare(
          'INSERT INTO ingredients (id, name, aisle, base_unit, grams_per_piece, nutrition_json, allergens_json) VALUES (?, ?, ?, ?, ?, ?, ?)'
        )
        .run(
          chicken.id,
          'Custom Organic Chicken Breast',
          chicken.aisle,
          chicken.baseUnit,
          chicken.gramsPerPiece,
          JSON.stringify(chicken.nutritionPer100),
          JSON.stringify(chicken.allergens)
        );

      raw
        .prepare(
          `INSERT INTO store_prices (store_id, ingredient_id, pack_size, pack_unit, price_eur, product_name, brand, sku, source, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          'dunnes',
          'chicken-breast',
          500,
          'g',
          6.25,
          'Dunnes Stores Irish Chicken Fillets 500g',
          'Dunnes Stores',
          'DS-12345',
          'live',
          '2026-12-01T10:00:00.000Z'
        );

      raw
        .prepare(
          `INSERT INTO store_prices (store_id, ingredient_id, pack_size, pack_unit, price_eur, product_name, source, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          'aldi-ie',
          'chicken-breast',
          500,
          'g',
          4.15,
          'Aldi Butcher Selection Chicken 500g',
          'local',
          '2026-12-01T10:00:00.000Z'
        );

      const editedClassic: Recipe = {
        id: 'tuscan-chicken-pasta',
        title: 'Carl’s Extra-Garlic Tuscan Chicken Pasta',
        description: 'Edited by Carl',
        servings: 4,
        prepMin: 10,
        cookMin: 20,
        imageUrl: '/api/recipe-images/tuscan-chicken-pasta.jpg',
        isFavorite: true,
        dietaryTags: ['high-protein'],
        appliances: ['hob'],
        ingredients: [],
        steps: [],
        createdAt: '2026-11-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      };
      raw
        .prepare('INSERT INTO recipes (id, data_json, updated_at) VALUES (?, ?, ?)')
        .run(editedClassic.id, JSON.stringify(editedClassic), editedClassic.updatedAt);

      const customRecipe: Recipe = {
        id: 'custom-family-stew',
        title: 'Grandma’s Irish Stew',
        description: 'Family heirloom recipe',
        servings: 6,
        prepMin: 20,
        cookMin: 120,
        isFavorite: true,
        dietaryTags: [],
        appliances: ['hob'],
        ingredients: [],
        steps: [],
        createdAt: '2026-11-15T00:00:00.000Z',
        updatedAt: '2026-11-15T00:00:00.000Z',
      };
      raw
        .prepare('INSERT INTO recipes (id, data_json, updated_at) VALUES (?, ?, ?)')
        .run(customRecipe.id, JSON.stringify(customRecipe), customRecipe.updatedAt);

      raw.exec('PRAGMA user_version = 1');
      raw.close();

      const migrated = new MiseDb(dbPath);
      const ver = migrated.db.prepare('PRAGMA user_version').get() as { user_version: number };
      expect(ver.user_version).toBe(CURRENT_SCHEMA_VERSION);

      const ingredients = migrated.getIngredients();
      expect(ingredients.length).toBe(SEED_INGREDIENTS.length);
      expect(ingredients.find((i) => i.id === 'chicken-breast')?.name).toBe('Custom Organic Chicken Breast');
      expect(ingredients.find((i) => i.id === 'gochujang')).toBeDefined();

      const dunnesPrices = migrated.getStorePrices('dunnes');
      const dunnesChicken = dunnesPrices.find((p) => p.ingredientId === 'chicken-breast')!;
      expect(dunnesChicken.priceEur).toBe(6.25);
      expect(dunnesChicken.source).toBe('live');
      expect(dunnesChicken.sku).toBe('DS-12345');
      expect(dunnesPrices.find((p) => p.ingredientId === 'gochujang')).toBeDefined();

      const aldiChicken = migrated.getStorePrices('aldi-ie').find((p) => p.ingredientId === 'chicken-breast')!;
      expect(aldiChicken.priceEur).toBe(4.15);

      const tuscan = migrated.getRecipe('tuscan-chicken-pasta')!;
      expect(tuscan.title).toBe('Carl’s Extra-Garlic Tuscan Chicken Pasta');
      expect(tuscan.description).toBe('Edited by Carl');
      expect(tuscan.cuisine).toBe('Italian');
      expect(tuscan.inspiredBy).toBe('Mise Classics');

      expect(migrated.getRecipe('custom-family-stew')?.title).toBe('Grandma’s Irish Stew');
      expect(migrated.getRecipe('babish-spaghetti-carbonara')).toBeDefined();
      expect(migrated.getRecipe('weissman-crispy-orange-chicken')).toBeDefined();
      expect(migrated.getRecipe('ba-miso-butter-mushroom-pasta')).toBeDefined();
      expect(migrated.getRecipes().length).toBe(buildSeedRecipes('2026-12-07T00:00:00.000Z').length + 1);

      expect(migrated.deleteRecipe('babish-cacio-e-pepe')).toBe(true);
      migrated.close();

      const reopened = new MiseDb(dbPath);
      expect(reopened.getRecipe('babish-cacio-e-pepe')).toBeNull();
      reopened.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('upgrades an existing v2 database to v3, inserting the 16 new recipes without overwriting user edits, custom recipes, or live prices', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-v2-to-v3-'));
    const dbPath = path.join(tmpDir, 'mise.db');
    const v2Timestamp = '2026-12-06T12:00:00.000Z';
    const allSeedRecipes = buildSeedRecipes(v2Timestamp);
    const allSeedIds = new Set(allSeedRecipes.map((r) => r.id));
    const v2SeedRecipes = allSeedRecipes.filter((r) => !V3_ADDED_RECIPE_IDS.has(r.id));

    expect(V3_ADDED_RECIPE_IDS.size).toBe(16);
    for (const v3Id of V3_ADDED_RECIPE_IDS) {
      expect(allSeedIds.has(v3Id), `seed catalog missing v3 recipe ${v3Id}`).toBe(true);
    }
    expect(v2SeedRecipes.length).toBe(allSeedRecipes.length - V3_ADDED_RECIPE_IDS.size);
    expect(v2SeedRecipes.length).toBeGreaterThan(0);

    let raw: DatabaseSync | undefined;
    let migrated: MiseDb | undefined;
    let reopened: MiseDb | undefined;
    let reopenedAfterDelete: MiseDb | undefined;

    try {
      raw = new DatabaseSync(dbPath);
      createCatalogTables(raw);

      const livePrice = {
        storeId: 'dunnes' as const,
        ingredientId: 'chicken-breast',
        packSize: 500,
        packUnit: 'g' as const,
        priceEur: 6.49,
        productName: 'Dunnes Stores Free Range Irish Chicken Fillets 500g',
        brand: 'Dunnes Stores',
        sku: 'DS-98765',
        imageUrl: 'https://example.com/images/chicken.jpg',
        pricePerUnit: '€12.98/kg',
        productUrl: 'https://example.com/products/ds-98765',
        source: 'live' as const,
        updatedAt: '2026-12-06T09:30:00.000Z',
      };

      const originalCarbonara = v2SeedRecipes.find((r) => r.id === 'babish-spaghetti-carbonara')!;
      const editedSeededRecipe: Recipe = {
        ...originalCarbonara,
        title: 'House Guanciale Spaghetti Carbonara',
        description: 'Customised family version with extra cracked black pepper',
        servings: 6,
        isFavorite: false,
        updatedAt: '2026-12-06T18:15:00.000Z',
      };

      const customRecipe: Recipe = {
        id: 'custom-sunday-roast-chicken',
        title: 'Sunday Lemon & Thyme Roast Chicken',
        description: 'User-authored weekend roast',
        servings: 6,
        prepMin: 20,
        cookMin: 75,
        cuisine: 'Irish',
        isFavorite: true,
        dietaryTags: ['gluten-free', 'high-protein'],
        appliances: ['oven'],
        ingredients: [
          {
            id: 'ing-1',
            ingredientId: 'chicken-breast',
            name: 'Chicken breast fillets',
            quantity: 800,
            unit: 'g',
            orderIndex: 0,
          },
        ],
        steps: [
          {
            id: 's1',
            stageIndex: 0,
            stageLabel: 'Roast',
            instruction: 'Roast seasoned chicken at 190°C until golden and cooked through.',
            ingredientIds: ['ing-1'],
            durationMin: 75,
          },
        ],
        createdAt: '2026-11-20T14:00:00.000Z',
        updatedAt: '2026-12-02T16:45:00.000Z',
      };

      raw.exec('BEGIN');
      try {
        const insertIng = raw.prepare(
          'INSERT INTO ingredients (id, name, aisle, base_unit, grams_per_piece, nutrition_json, allergens_json) VALUES (?, ?, ?, ?, ?, ?, ?)'
        );
        for (const ing of SEED_INGREDIENTS) {
          insertIng.run(
            ing.id,
            ing.name,
            ing.aisle,
            ing.baseUnit,
            ing.gramsPerPiece,
            JSON.stringify(ing.nutritionPer100),
            JSON.stringify(ing.allergens)
          );
        }

        raw
          .prepare(
            `INSERT INTO store_prices (
               store_id, ingredient_id, pack_size, pack_unit, price_eur, product_name,
               brand, sku, image_url, price_per_unit, product_url, source, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            livePrice.storeId,
            livePrice.ingredientId,
            livePrice.packSize,
            livePrice.packUnit,
            livePrice.priceEur,
            livePrice.productName,
            livePrice.brand,
            livePrice.sku,
            livePrice.imageUrl,
            livePrice.pricePerUnit,
            livePrice.productUrl,
            livePrice.source,
            livePrice.updatedAt
          );

        const insertRecipe = raw.prepare('INSERT INTO recipes (id, data_json, updated_at) VALUES (?, ?, ?)');
        for (const seedRecipe of v2SeedRecipes) {
          const toStore = seedRecipe.id === editedSeededRecipe.id ? editedSeededRecipe : seedRecipe;
          insertRecipe.run(toStore.id, JSON.stringify(toStore), toStore.updatedAt);
        }
        insertRecipe.run(customRecipe.id, JSON.stringify(customRecipe), customRecipe.updatedAt);

        raw.exec('PRAGMA user_version = 2');
        raw.exec('COMMIT');
      } catch (err) {
        raw.exec('ROLLBACK');
        throw err;
      }

      const preVersion = raw.prepare('PRAGMA user_version').get() as { user_version: number };
      const preRecipeIds = new Set(
        (raw.prepare('SELECT id FROM recipes').all() as Array<{ id: string }>).map((row) => row.id)
      );
      expect(preVersion.user_version).toBe(2);
      expect(preRecipeIds.size).toBe(v2SeedRecipes.length + 1);
      for (const v3Id of V3_ADDED_RECIPE_IDS) {
        expect(preRecipeIds.has(v3Id), `v2 fixture unexpectedly contained v3 recipe ${v3Id}`).toBe(false);
      }
      raw.close();
      raw = undefined;

      migrated = new MiseDb(dbPath);
      const postVersion = migrated.db.prepare('PRAGMA user_version').get() as { user_version: number };
      expect(postVersion.user_version).toBe(CURRENT_SCHEMA_VERSION);

      const migratedRecipes = migrated.getRecipes();
      const migratedRecipeIds = new Set(migratedRecipes.map((r) => r.id));
      expect(migratedRecipes.length).toBe(allSeedRecipes.length + 1);
      expect(migratedRecipes.length - preRecipeIds.size).toBe(V3_ADDED_RECIPE_IDS.size);
      for (const preId of preRecipeIds) {
        expect(migratedRecipeIds.has(preId), `pre-existing v2 recipe ${preId} lost during migration`).toBe(true);
      }
      const addedRecipeIds = new Set(
        migratedRecipes.map((r) => r.id).filter((id) => !preRecipeIds.has(id))
      );
      expect(addedRecipeIds).toEqual(V3_ADDED_RECIPE_IDS);
      for (const seedRecipe of allSeedRecipes) {
        const stored = migrated.getRecipe(seedRecipe.id);
        expect(stored, `missing seeded recipe ${seedRecipe.id} after v2 -> v3 migration`).not.toBeNull();
      }
      for (const v3Id of V3_ADDED_RECIPE_IDS) {
        const expected = allSeedRecipes.find((r) => r.id === v3Id)!;
        const stored = migrated.getRecipe(v3Id)!;
        expect(stored.title).toBe(expected.title);
        expect(stored.cuisine).toBe(expected.cuisine);
        expect(stored.inspiredBy).toBe(expected.inspiredBy);
        expect(stored.imageUrl).toBe(expected.imageUrl);
      }

      expect(migrated.getRecipe(editedSeededRecipe.id)).toEqual(editedSeededRecipe);
      expect(migrated.getRecipe(customRecipe.id)).toEqual(customRecipe);
      expect(migrated.getRecipe('tuscan-chicken-pasta')?.updatedAt).toBe(v2Timestamp);

      const migratedLivePrice = migrated
        .getStorePrices('dunnes')
        .find((p) => p.ingredientId === 'chicken-breast');
      expect(migratedLivePrice).toEqual(livePrice);

      const firstOpenSnapshot = [...migratedRecipes].sort((a, b) => a.id.localeCompare(b.id));
      migrated.close();
      migrated = undefined;

      reopened = new MiseDb(dbPath);
      const reopenedVersion = reopened.db.prepare('PRAGMA user_version').get() as { user_version: number };
      expect(reopenedVersion.user_version).toBe(CURRENT_SCHEMA_VERSION);

      const secondOpenSnapshot = reopened.getRecipes().sort((a, b) => a.id.localeCompare(b.id));
      expect(secondOpenSnapshot).toEqual(firstOpenSnapshot);
      expect(
        reopened.getStorePrices('dunnes').find((p) => p.ingredientId === 'chicken-breast')
      ).toEqual(livePrice);

      expect(reopened.deleteRecipe('irish-beef-and-stout-pie')).toBe(true);
      reopened.close();
      reopened = undefined;

      reopenedAfterDelete = new MiseDb(dbPath);
      const thirdVersion = reopenedAfterDelete.db.prepare('PRAGMA user_version').get() as {
        user_version: number;
      };
      expect(thirdVersion.user_version).toBe(CURRENT_SCHEMA_VERSION);
      expect(reopenedAfterDelete.getRecipe('irish-beef-and-stout-pie')).toBeNull();
      expect(reopenedAfterDelete.getRecipes().length).toBe(allSeedRecipes.length);
      reopenedAfterDelete.close();
      reopenedAfterDelete = undefined;
    } finally {
      raw?.close();
      migrated?.close();
      reopened?.close();
      reopenedAfterDelete?.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('upgrades an existing v4 database to v5 non-destructively, syncing only v5 additions, refreshing legacy image cache keys, and never resurrecting deleted pre-v5 recipes', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-v4-to-v5-'));
    const dbPath = path.join(tmpDir, 'mise.db');
    const allSeedRecipes = buildSeedRecipes('2026-12-16T00:00:00.000Z');
    const newV5Ids = buildV5SeedRecipes('2026-12-16T00:00:00.000Z').map((r) => r.id);

    let initial: MiseDb | undefined;
    let upgraded: MiseDb | undefined;
    let reopened: MiseDb | undefined;
    try {
      initial = new MiseDb(dbPath);
      const member = initial.createUser({
        email: 'chef@example.com',
        displayName: 'Chef Member',
        passwordHash: 'scrypt-hash-demo',
      });
      const customRecipe: Recipe = {
        ...allSeedRecipes[0]!,
        id: 'member-family-curry',
        title: 'Member Family Curry',
        imageUrl: 'https://example.com/custom-curry.jpg',
        isFavorite: false,
      };
      initial.saveRecipe(customRecipe, member.id);
      initial.toggleRecipeFavorite('tuscan-chicken-pasta', member.id);

      const editedSeed: Recipe = {
        ...allSeedRecipes[0]!,
        title: 'Customised Tuscan Chicken Pasta',
        imageUrl: '/api/recipe-images/tuscan-chicken-pasta.jpg',
        isFavorite: false,
      };
      initial.db
        .prepare('UPDATE recipes SET data_json = ? WHERE id = ?')
        .run(JSON.stringify(editedSeed), editedSeed.id);

      const customImageSeed: Recipe = {
        ...allSeedRecipes[1]!,
        imageUrl: 'https://example.com/my-custom-dahl.jpg',
        isFavorite: false,
      };
      initial.db
        .prepare('UPDATE recipes SET data_json = ? WHERE id = ?')
        .run(JSON.stringify(customImageSeed), customImageSeed.id);

      initial.db.prepare('DELETE FROM recipes WHERE id = ?').run('irish-beef-and-stout-pie');

      const deleteRecipe = initial.db.prepare('DELETE FROM recipes WHERE id = ?');
      for (const id of newV5Ids) {
        deleteRecipe.run(id);
      }
      initial.db.prepare('DELETE FROM store_prices WHERE ingredient_id = ?').run('prawns');
      initial.db.prepare('DELETE FROM ingredients WHERE id = ?').run('prawns');
      initial.db.exec('PRAGMA user_version = 4');
      initial.close();
      initial = undefined;

      upgraded = new MiseDb(dbPath);
      const ver = upgraded.db.prepare('PRAGMA user_version').get() as { user_version: number };
      expect(ver.user_version).toBe(CURRENT_SCHEMA_VERSION);
      expect(upgraded.getIngredients().some((i) => i.id === 'prawns')).toBe(true);
      expect(upgraded.getStorePrices('tesco-ie').some((p) => p.ingredientId === 'prawns')).toBe(true);
      expect(upgraded.getRecipes(member.id).length).toBe(allSeedRecipes.length);
      expect(upgraded.getRecipe('irish-beef-and-stout-pie', member.id)).toBeNull();
      expect(upgraded.getRecipe('ramsay-crispy-skin-salmon-crushed-potatoes', member.id)).not.toBeNull();
      expect(upgraded.getRecipeOwnerId('ramsay-crispy-skin-salmon-crushed-potatoes')).toBeNull();
      expect(upgraded.getRecipe('member-family-curry', member.id)?.title).toBe('Member Family Curry');
      expect(upgraded.getRecipe('member-family-curry', member.id)?.imageUrl).toBe(
        'https://example.com/custom-curry.jpg'
      );
      expect(upgraded.getRecipeOwnerId('member-family-curry')).toBe(member.id);
      expect(upgraded.getRecipe('tuscan-chicken-pasta', member.id)?.title).toBe(
        'Customised Tuscan Chicken Pasta'
      );
      expect(upgraded.getRecipe('tuscan-chicken-pasta', member.id)?.imageUrl).toBe(
        buildSeedRecipeImageUrl('tuscan-chicken-pasta')
      );
      expect(upgraded.getRecipe('tuscan-chicken-pasta', member.id)?.isFavorite).toBe(true);
      expect(upgraded.getRecipe(customImageSeed.id, member.id)?.imageUrl).toBe(
        'https://example.com/my-custom-dahl.jpg'
      );
      upgraded.close();
      upgraded = undefined;

      reopened = new MiseDb(dbPath);
      expect(reopened.getRecipes().length).toBe(allSeedRecipes.length);
      expect(reopened.getRecipe('irish-beef-and-stout-pie')).toBeNull();
      reopened.close();
      reopened = undefined;
    } finally {
      initial?.close();
      upgraded?.close();
      reopened?.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
